// The Gadget Museum - AI helper (Vercel serverless function)
// Writes each exhibit (Before It, How It Worked, Impact on Society and Culture, After It, timeline,
// guestbook memories, related exhibits), answers visitor questions, and builds custom doors.
// Needs ANTHROPIC_API_KEY in the Vercel project's Environment Variables.
// Optional: ANTHROPIC_MODEL (richer model, used for Double the Detail and Ask Mr. Paul),
//           PAGE_MODEL (faster model, used for exhibits, memories and custom doors)

const DEFAULT_MODEL = "claude-sonnet-5-5";
const FAST_MODEL = "claude-haiku-5-5";
const pageModel = () => process.env.PAGE_MODEL || FAST_MODEL;

// The 8 museum guestbook visitors (made-up characters). Born decade decides what they can remember.
const VISITORS = [
  { key: "dottie", name: "Dottie", born: "1940s", vibe: "warm, a little sassy grandma; grew up with party lines and the first TV on the block" },
  { key: "walt", name: "Walt", born: "1950s", vibe: "easygoing storyteller; transistor radio at the ballgame, tinkered with everything" },
  { key: "linda", name: "Linda", born: "1960s", vibe: "practical and funny mom; stretched the kitchen phone cord into the closet" },
  { key: "mike", name: "Mike", born: "1970s", vibe: "laid-back arcade kid; quarters, Atari and mixtapes" },
  { key: "tina", name: "Tina", born: "1980s", vibe: "quirky and sassy; Walkman, pager, Oregon Trail in the school computer lab" },
  { key: "jason", name: "Jason", born: "1990s", vibe: "big personality; dial-up, Game Boy on car trips, BlackBerry at his first job" },
  { key: "kayla", name: "Kayla", born: "2000s", vibe: "upbeat; iPod, flip phone T9 texting, Wii bowling with grandma" },
  { key: "zoe", name: "Zoe", born: "2010s", vibe: "playful Gen Z skeptic who grew up with a smartphone; reacts with disbelief at old tech" }
];
const VKEYS = VISITORS.map(v => v.key);
const SIMS = ["phone", "computer", "internet", "game", "music", "tv", "camera", "watch", "talk", "kitchen", "pet", "typewriter"];
const SIM_NOTE = `"sim": pick the ONE hands-on demo that fits best: "phone" (dial a rotary phone), "computer" (green-screen computer), "internet" (dial-up connection), "game" (retro arcade-style game), "music" (make a mixtape), "tv" (tune a rabbit-ear antenna TV), "camera" (shoot a roll of film), "watch" (digital calculator watch), "talk" (talking spelling toy), "kitchen" (microwave keypad), "pet" (virtual pet), "typewriter" (manual typewriter)`;

const RULES = `You are the curator of "The Gadget Museum", a Learn...Wow! learning experience for everyone from kids to grandparents.
Visitors explore the evolution of technology and gadgets: how they worked, what people did before them, how they changed society and culture, and what replaced them. The focus is memories and impact, never prices.
Rules:
- Plain English. Short sentences. Warm, vivid and a little fun. Engaging and informative, never childish.
- Accuracy first. Only include facts you are confident are true. Years, inventors and companies must be right. If a date is approximate, say "about". Never invent quotes from real people, statistics or sales numbers. If you are unsure, leave it out.
- Never mention prices or costs.
- Wrap 2 or 3 key words per paragraph in **double asterisks** so they show in bold.
- Family-friendly.
- The guestbook visitors are made-up characters, not real people. Each speaks in first person, in their own voice, with one short, specific, true-to-the-era memory (2 or 3 sentences). A visitor may only remember using a gadget if it was common when they were growing up or as an adult. A visitor too young for it reacts instead ("Wait, you had to...?" or "My grandma still has one"). Their memories add feeling, never new facts that are not true.
The visitors: ${VISITORS.map(v => `${v.name} (born ${v.born}): ${v.vibe}`).join("; ")}.`;

function extractJSON(text) {
  let t = String(text || "").replace(/```json|```/g, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON in reply");
  t = t.slice(start, end + 1);
  try { return JSON.parse(t); }
  catch (e) {
    let fixed = t.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, "$1").replace(/\r?\n/g, " ");
    try { return JSON.parse(fixed); } catch (e2) {}
    let out = "", inStr = false;
    for (let i = 0; i < fixed.length; i++) {
      const c = fixed[i];
      if (c === "\\" && inStr) { out += c + (fixed[i + 1] || ""); i++; continue; }
      if (c === '"') {
        if (!inStr) { inStr = true; out += c; continue; }
        const rest = fixed.slice(i + 1).trimStart();
        if (rest === "" || /^[,}\]:]/.test(rest)) { inStr = false; out += c; } else { out += '\\"'; }
        continue;
      }
      out += c;
    }
    return JSON.parse(out);
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function callClaudeOnce(system, prompt, maxTokens, model) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Missing ANTHROPIC_API_KEY");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: model || process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
      max_tokens: maxTokens,
      thinking: { type: "disabled" },
      system,
      messages: [{ role: "user", content: prompt + "\n\nFormatting rule: inside text values never use double quote marks; use single quotes instead." }]
    })
  });
  if (!r.ok) {
    const t = await r.text();
    const err = new Error("AI error " + r.status + ": " + t.slice(0, 200));
    err.retry = [408, 409, 429, 500, 502, 503, 504, 529].includes(r.status);
    throw err;
  }
  const data = await r.json();
  const text = (data.content || []).map(c => c.text || "").join("");
  try { return extractJSON(text); }
  catch (e) {
    console.error("Reply that could not be read (stop: " + data.stop_reason + "):", text.slice(0, 300));
    const err = new Error("Bad JSON"); err.retry = true; err.badJSON = true; throw err;
  }
}

async function callClaude(system, prompt, maxTokens, model) {
  let last, p = prompt;
  for (let i = 0; i < 2; i++) {
    try { return await callClaudeOnce(system, p, Math.round(maxTokens * (1 + i * 0.5)), model); }
    catch (e) {
      last = e; console.error("Attempt " + (i + 1) + " failed:", e.message);
      if (!e.retry) break;
      if (e.badJSON) p = prompt + "\n\nIMPORTANT: Your reply must be ONLY the JSON object, starting with { and ending with }.";
      await sleep(700 * (i + 1));
    }
  }
  throw last;
}

const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const BAD = /\b(nude|naked|nsfw|porn|sex toy|erotic|gore|bomb making|explosive|weapon build)\b/i;

function memoryRule(exclude) {
  const left = VISITORS.filter(v => !exclude.includes(v.key));
  return `Choose visitors only from: ${left.map(v => v.key).join(", ")}. Use each visitor at most once. Pair an older visitor with a younger one when it makes sense, so one remembers it and one reacts.`;
}

function fixMemories(list, exclude) {
  const seen = new Set(exclude);
  return (Array.isArray(list) ? list : []).map(m => ({ visitor: String(m && m.visitor || "").toLowerCase().trim(), memory: clean(m && m.memory, 500) }))
    .filter(m => VKEYS.includes(m.visitor) && m.memory && !seen.has(m.visitor) && seen.add(m.visitor));
}

module.exports = async (req, res) => {
  if (!(await require("./_lwgate")(req, res, "gadget-museum"))) return;
  if (!allowedRequest(req)) return res.status(403).json({ error: "not_allowed", message: "This tool only works on Learn...Wow! sites." });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const action = body.action;
    const gadget = clean(body.gadget, 80);
    const door = clean(body.door, 60);
    const sub = clean(body.sub, 60);
    if ([gadget, door, sub, body.question].some(x => BAD.test(String(x || "")))) return res.status(400).json({ error: "That isn't something the museum can show. Try another gadget." });
    const where = [door && "Door: " + door, sub && "Wing: " + sub].filter(Boolean).join(". ");

    if (action === "report") {
      if (!gadget) return res.status(400).json({ error: "Pick a gadget first." });
      const long = !!body.long;
      const len = long ? "3 or 4 paragraphs (about 220 to 300 words)" : "1 paragraph (about 80 to 110 words)";
      const prompt = `Write the museum exhibit for: "${gadget}". ${where}
If this is not a real gadget, technology, device, game, website or tech fad (or it is inappropriate), reply only {"notGadget": true, "message": "one friendly sentence suggesting what to try instead"}.
Otherwise reply with ONLY a JSON object:
{"name": "the gadget's common name",
 "arrived": "when it arrived or became popular, e.g. 1979 or the 1950s",
 "tagline": "one fun sentence about why it mattered",
 "before": "${len}: how people did this job BEFORE this gadget existed",
 "how": "${len}: how it worked, in plain English a 12-year-old could follow",
 "terms": [2 to 4 objects {"term": "a tech word used above", "plain": "what it means in plain English, one sentence"}],
 "society": "${len}: how it changed work, family, school, and how people connected",
 "culture": "${len}: its impact on culture: music, movies, TV, slang, fads, what people talked about",
 "after": "${len}: what came AFTER it, what replaced or improved it, and why",
 "kidSummary": "a short summary of this gadget written so a parent can read it aloud to a young child (about age 6 to 9): 3 to 5 very simple, warm sentences, kid words only, a fun comparison to something a kid knows, no bold",
 "didja": [up to 5 surprising, kid-friendly 'Didja know?' facts about this gadget, each one sentence. Only facts you are SURE are true; give fewer than 5 rather than guess],
 "timeline": [exactly ${long ? 8 : 6} objects {"year": "a year or decade", "event": "one short sentence"}, from the earliest version to today, in order],
 "photo": "a 2 to 5 word photo-archive search that matches photo TITLES literally, aimed at the ORIGINAL or classic version from when it arrived: use the famous model name when there is one, e.g. 'Sony Walkman TPS-L2', 'Motorola DynaTAC 8000X', 'Original Game Boy', 'Apple II', or the plain thing for general items, e.g. 'rotary dial telephone', 'pager'",
 "aiImage": "a description for an AI illustration of the gadget in its era, with NO brand names, logos or text: describe its shape, color, materials and setting generically, e.g. 'a chunky gray handheld game console with a small greenish screen and a cross-shaped button, held in a living room around 1990'",
 "guestbook": [exactly 2 objects {"visitor": "a visitor key", "memory": "their memory or reaction"}],
 "related": [exactly 4 objects {"name": "a related gadget to visit next", "why": "a few words on the link"}],
 ${SIM_NOTE}}
${memoryRule([])}`;
      const out = await callClaude(RULES, prompt, long ? 4200 : 2200, long ? undefined : pageModel());
      if (out.notGadget) return res.status(200).json({ notGadget: true, message: clean(out.message, 200) });
      out.guestbook = fixMemories(out.guestbook, []);
      if (!SIMS.includes(out.sim)) out.sim = "computer";
      return res.status(200).json(out);
    }

    if (action === "memories") {
      const exclude = (Array.isArray(body.exclude) ? body.exclude : []).map(x => String(x).toLowerCase()).filter(k => VKEYS.includes(k));
      if (!gadget) return res.status(400).json({ error: "Pick a gadget first." });
      if (exclude.length >= VKEYS.length - 1) return res.status(200).json({ guestbook: [] });
      const prev = (Array.isArray(body.previous) ? body.previous : []).map(x => clean(x, 300)).filter(Boolean).slice(0, 6);
      const prompt = `Two more museum visitors sign the guestbook at the exhibit: "${gadget}". ${where}
${prev.length ? "Already in the guestbook (do NOT repeat these points or reactions; bring new, different details): " + prev.join(" | ") : ""}
${memoryRule(exclude)}
Reply with ONLY: {"guestbook": [exactly 2 objects {"visitor": "a visitor key", "memory": "their memory or reaction"}]}`;
      const out = await callClaude(RULES, prompt, 700, pageModel());
      return res.status(200).json({ guestbook: fixMemories(out.guestbook, exclude) });
    }

    if (action === "ask") {
      const question = clean(body.question, 500);
      const context = clean(body.context, 6000);
      if (!question) return res.status(400).json({ error: "Type a question first." });
      const prompt = `A visitor at the exhibit "${gadget}" asks Mr. Paul, the friendly museum host:
"${question}"
Exhibit so far (for context): ${context}
If the question is unclear or could mean two different things, ask ONE short clarifying question instead of guessing. If it is off-topic or inappropriate, kindly steer back to the gadget.
Reply with ONLY: {"answer": "2 to 4 short paragraphs separated by a blank line, or empty if clarifying", "clarify": "a clarifying question, or empty", "followups": [2 short follow-up questions the visitor might ask next]}`;
      const out = await callClaude(RULES, prompt, 1500);
      return res.status(200).json(out);
    }

    if (action === "door") {
      if (!door) return res.status(400).json({ error: "Type a kind of tech first." });
      const prompt = `A visitor wants a brand-new museum door (a whole family of technology): "${door}".
If it is not a technology or gadget family (or is inappropriate), reply only {"notGadget": true, "message": "one friendly sentence suggesting what to try instead"}.
Otherwise build the door: 4 wings (subcategories) in a sensible order, each with exactly 6 real gadgets from oldest to newest.
Reply with ONLY: {"title": "the door's name, 1 to 3 words", "emoji": "one emoji", "blurb": "one short sentence", "wings": [exactly 4 objects {"name": "wing name, 1 to 3 words", "items": [exactly 6 gadget names]}], ${SIM_NOTE}}`;
      const out = await callClaude(RULES, prompt, 1200, pageModel());
      if (out.notGadget) return res.status(200).json({ notGadget: true, message: clean(out.message, 200) });
      if (!SIMS.includes(out.sim)) out.sim = "computer";
      return res.status(200).json(out);
    }

    if (action === "wing") {
      if (!sub) return res.status(400).json({ error: "Type a wing first." });
      const prompt = `A visitor in the museum door "${door || "Technology"}" wants a new wing: "${sub}".
If it is not a technology or gadget topic (or is inappropriate), reply only {"notGadget": true, "message": "one friendly sentence suggesting what to try instead"}.
Otherwise list exactly 6 real gadgets for this wing, oldest to newest.
Reply with ONLY: {"name": "wing name, 1 to 3 words", "items": [exactly 6 gadget names]}`;
      const out = await callClaude(RULES, prompt, 500, pageModel());
      if (out.notGadget) return res.status(200).json({ notGadget: true, message: clean(out.message, 200) });
      return res.status(200).json(out);
    }

    return res.status(400).json({ error: "Unknown request" });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "The museum is a little busy right now. Please try again." });
  }
};

// ---------- website lock ----------
// Only answers this tool's own pages and Paul's websites. Add sites with ALLOWED_SITES; LOCK_OFF=1 turns the lock off.
function allowedRequest(req) {
  if (String(process.env.LOCK_OFF || "") === "1") return true;
  const sites = ["nusparkpublishing.com", "nusparkmarketing.com", "nusparklearnwow.com"]
    .concat(String(process.env.ALLOWED_SITES || "").split(",").map(s => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean));
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase().split(":")[0];
  const ok = u => {
    try {
      const h = new URL(u).hostname.toLowerCase();
      return h === host || h === "localhost" || h === "127.0.0.1" || sites.some(d => h === d || h.endsWith("." + d));
    } catch (e) { return false; }
  };
  const origin = req.headers.origin, ref = req.headers.referer || req.headers.referrer;
  if (origin && origin !== "null") return ok(origin);
  if (ref) return ok(ref);
  return false;
}
