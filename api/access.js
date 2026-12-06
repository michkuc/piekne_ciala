const {createHash, timingSafeEqual} = require("node:crypto");
const {COOKIE, TTL, createSession, validSession} = require("../lib/access-session");
const hash = value => createHash("sha256").update(value).digest();

// Best-effort per-instance defence. A distributed firewall rule is still required
// for a production-wide limit across serverless instances and cold starts.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const MAX_KEYS = 10000;
const attempts = new Map();
const clientKey = request => {
  const forwarded = process.env.VERCEL === "1" ? request.headers["x-vercel-forwarded-for"] : null;
  const ip = typeof forwarded === "string" && forwarded.trim() ? forwarded.trim().split(",")[0].trim() : request.socket?.remoteAddress || "unknown";
  return hash(ip).toString("hex");
};
function currentAttempts(key, now) {
  const entry = attempts.get(key);
  if(entry && entry.expires > now) return entry;
  attempts.delete(key);
  return null;
}
function recordFailure(key, now, entry) {
  if(entry) { entry.count++; return; }
  if(attempts.size >= MAX_KEYS) {
    for(const [k,v] of attempts) if(v.expires <= now) attempts.delete(k);
    if(attempts.size >= MAX_KEYS) attempts.delete(attempts.keys().next().value);
  }
  attempts.set(key,{count:1,expires:now+WINDOW_MS});
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Vary", "Cookie");
  if (request.method === "GET") {
    return response.status(200).json({required:true, authenticated:validSession(request.headers.cookie)});
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return response.status(405).json({ok:false});
  }
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || origin !== "https://" + host) return response.status(403).json({ok:false});
  if (!process.env.SITE_PIN || !process.env.SITE_SESSION_SECRET || process.env.SITE_SESSION_SECRET.length < 32) return response.status(503).json({ok:false});
  const now=Date.now(), key=clientKey(request), entry=currentAttempts(key,now);
  if(entry && entry.count >= MAX_FAILURES) {
    response.setHeader("Retry-After", String(Math.max(1,Math.ceil((entry.expires-now)/1000))));
    return response.status(429).json({ok:false});
  }
  const supplied = request.body?.pin;
  const ok = typeof supplied === "string" && supplied.length <= 24 && timingSafeEqual(hash(supplied.trim()), hash(process.env.SITE_PIN));
  if (!ok) {
    recordFailure(key,now,entry);
    return response.status(401).json({ok:false});
  }
  attempts.delete(key);
  const token = createSession();
  response.setHeader("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + TTL);
  return response.status(200).json({ok:true});
};
