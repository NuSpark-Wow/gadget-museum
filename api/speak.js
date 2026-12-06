// The Gadget Museum - voices (ElevenLabs text-to-speech)
// The museum guide plus the 8 guestbook visitors, each with their own voice.
// Uses voices you already have (from The Time Machine and The Ranking Debate) for testing.
// Swap any voice later in Vercel with VOICE_GUIDE, VOICE_PARENT, VOICE_DOTTIE, VOICE_WALT, VOICE_LINDA, VOICE_MIKE,
//   VOICE_TINA, VOICE_JASON, VOICE_KAYLA, VOICE_ZOE (paste the ElevenLabs voice ID).
// Needs ELEVENLABS_API_KEY. Without it, the page falls back to the browser's built-in voice.
// Optional: ELEVENLABS_MODEL (defaults to eleven_flash_v2_5)
// Health check you can open in a browser: /api/speak  (never shows the key)

const env = k => process.env[k];
const VOICES = {
  guide: env("VOICE_GUIDE") || "Gfpl8Yo74Is0W6cPUWWT",   // Max - friendly documentary (museum guide)
  parent: env("VOICE_PARENT") || "EXAVITQu4vr4xnSDxMaL", // Sarah - warm parent voice for the Parent to Kid Summary
  dottie: env("VOICE_DOTTIE") || "ayiIksXRlEDJgUD8qqCv", // Patti - mature, warm
  walt: env("VOICE_WALT") || "9vM4b3wwAqkNGbidD7Mi",     // Justin - deep, warm storyteller
  linda: env("VOICE_LINDA") || "EXAVITQu4vr4xnSDxMaL",   // Sarah - mature, reassuring
  mike: env("VOICE_MIKE") || "CwhRBWXzGAHq8TQ4Fs17",     // Roger - laid-back, casual
  tina: env("VOICE_TINA") || "FGY2WhTYpPnrIDTdsKH5",     // Laura - quirky, sassy
  jason: env("VOICE_JASON") || "xB7ZTAdAjd7cI20IXiAL",   // Chris - big personality
  kayla: env("VOICE_KAYLA") || "XrExE9yKIg1WjnnlVkGX",   // Matilda - upbeat
  zoe: env("VOICE_ZOE") || "cgSgspJ2msm6clMCkdW9"        // Jessica - playful, bright
};
// Visitors sound a little more expressive than the guide.
const STYLE = { guide: { stability: 0.6, style: 0.15 } };
const cache = new Map(); // the same words in the same voice don't cost twice (resets when the server sleeps)

module.exports = async (req, res) => {
  if (!(await require("./_lwgate")(req, res, "gadget-museum"))) return;
  if (!allowedRequest(req)) return res.status(403).json({ error: "not_allowed", message: "This tool only works on Learn...Wow! sites." });
  const key = process.env.ELEVENLABS_API_KEY;
  const model = process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5";

  if (req.method === "GET") {
    const out = { api_key_set: !!key, model };
    if (key) {
      await Promise.all(Object.entries(VOICES).map(async ([name, id]) => {
        try {
          const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_22050_32`, {
            method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" },
            body: JSON.stringify({ text: "Hi.", model_id: model })
          });
          out[name] = r.ok ? "working" : `error ${r.status}: ${(await r.text()).slice(0, 160)}`;
        } catch (e) { out[name] = "error: " + e.message; }
      }));
    }
    return res.status(200).json(out);
  }
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!key) return res.status(501).json({ error: "voice_off" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const who = VOICES[body.voice] ? body.voice : "guide";
  const text = String(body.text || "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim().slice(0, 1400);
  if (!text) return res.status(400).json({ error: "empty" });
  const st = STYLE[who] || { stability: 0.45, style: 0.4 };
  const ck = who + "|" + text;
  if (cache.has(ck)) return res.status(200).json(cache.get(ck));

  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICES[who]}?output_format=mp3_44100_64`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model, voice_settings: { stability: st.stability, similarity_boost: 0.8, style: st.style, speed: 0.97 } })
    });
    if (!r.ok) {
      console.error("Voice error", r.status, (await r.text()).slice(0, 200));
      return res.status(502).json({ error: "voice_failed" });
    }
    const out = { audio: Buffer.from(await r.arrayBuffer()).toString("base64") };
    if (cache.size > 150) cache.clear();
    cache.set(ck, out);
    return res.status(200).json(out);
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: "voice_failed" });
  }
};

// ---------- website lock ----------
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
  return req.method === "GET";
}
