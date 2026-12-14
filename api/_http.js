function json(res, status, body, headers = {}) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.status(status).send(JSON.stringify(body));
}

function getClientIp(req) {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.trim()) return xf.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

const buckets = globalThis.__bookdexRateBuckets || new Map();
globalThis.__bookdexRateBuckets = buckets;

function rateLimit(req, { key, limit, windowMs }) {
  const ip = getClientIp(req);
  const now = Date.now();
  const id = `${key}:${ip}`;
  const entry = buckets.get(id);
  if (!entry || entry.resetAt <= now) {
    buckets.set(id, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, resetAt: now + windowMs };
  }
  if (entry.count >= limit) {
    return { ok: false, remaining: 0, resetAt: entry.resetAt };
  }
  entry.count += 1;
  return { ok: true, remaining: limit - entry.count, resetAt: entry.resetAt };
}

function asString(value) {
  return typeof value === "string" ? value : (value == null ? "" : String(value));
}

function cleanText(value, maxLen) {
  let text = asString(value).replace(/\s+/g, " ").trim();
  if (maxLen && text.length > maxLen) text = text.slice(0, maxLen);
  return text;
}

function isValidDateString(value) {
  if (!value) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function safeHttpUrl(value) {
  const s = asString(value).trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    // normalize http to https for covers
    if (u.protocol === "http:") u.protocol = "https:";
    return u.toString();
  } catch {
    return null;
  }
}

function parseBody(req) {
  // Vercel may already parse JSON body; also handle string/empty.
  const body = req.body;
  if (body == null) return {};
  if (typeof body === "string") {
    if (!body.trim()) return {};
    try { return JSON.parse(body); } catch { return null; }
  }
  if (typeof body === "object") return body;
  return null;
}

module.exports = { json, rateLimit, cleanText, asString, isValidDateString, safeHttpUrl, parseBody, getClientIp };
