import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = resolve(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const HEYGEN_BASE = "https://api.heygen.com";
const sessions = new Map();
const attempts = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 8 * 1024;
const secureCookie = process.env.NODE_ENV === "production";

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const index = part.indexOf("=");
    return index < 0 ? ["", ""] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function sessionCookie(id, clear = false) {
  const parts = ["nussipoff_session=" + (clear ? "" : encodeURIComponent(id)), "Path=/", "HttpOnly", "SameSite=Strict"];
  if (secureCookie) parts.push("Secure");
  if (clear) parts.push("Max-Age=0");
  else parts.push("Max-Age=" + Math.floor(SESSION_TTL_MS / 1000));
  return parts.join("; ");
}

function getSession(req) {
  const id = parseCookies(req.headers.cookie).nussipoff_session;
  if (!id) return null;
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return { id, ...session };
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  try { return new URL(origin).host === host; } catch { return false; }
}

async function readJson(req) {
  let size = 0;
  let body = "";
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request body is too large."), { status: 413 });
    body += chunk;
  }
  try { return JSON.parse(body || "{}"); }
  catch { throw Object.assign(new Error("Invalid JSON body."), { status: 400 }); }
}

function rateLimited(req) {
  const ip = req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const record = attempts.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (record.resetAt <= now) { record.count = 0; record.resetAt = now + 60_000; }
  record.count += 1;
  attempts.set(ip, record);
  return record.count > 10;
}

async function verifyHeyGenKey(apiKey) {
  const response = await fetch(`${HEYGEN_BASE}/v3/users/me`, {
    headers: { "X-Api-Key": apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(12_000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 401 ? "Неверный или просроченный API-ключ." :
      response.status === 403 ? "У ключа недостаточно разрешений." :
      response.status === 429 ? "HeyGen временно ограничил запросы. Попробуйте позже." :
      "HeyGen не смог проверить ключ. Попробуйте ещё раз.");
    error.status = response.status;
    throw error;
  }
  return payload.data ?? payload;
}

function publicUser(user = {}) {
  return {
    username: user.username ?? null,
    email: user.email ?? null,
    first_name: user.first_name ?? null,
    last_name: user.last_name ?? null,
    billing_type: user.billing_type ?? null,
    wallet: user.wallet ? { currency: user.wallet.currency ?? null, remaining_balance: user.wallet.remaining_balance ?? null } : null,
    subscription: user.subscription ? { plan: user.subscription.plan ?? null, credits: user.subscription.credits ?? null } : null,
    usage_based: user.usage_based ? { remaining_credits: user.usage_based.remaining_credits ?? null } : null
  };
}

async function serveStatic(pathname, res) {
  const requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const file = resolve(PUBLIC_DIR, requested);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + sep)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }
  try { await access(file); }
  catch { sendJson(res, 404, { error: "Not found" }); return; }
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
  res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "no-cache" });
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname.startsWith("/api/") && req.method !== "GET" && !sameOrigin(req)) {
      sendJson(res, 403, { error: "Запрос отклонён: неверный источник." });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/me") {
      const session = getSession(req);
      sendJson(res, 200, session ? { connected: true, user: publicUser(session.user) } : { connected: false });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/connect") {
      if (rateLimited(req)) { sendJson(res, 429, { error: "Слишком много попыток. Подождите минуту." }); return; }
      const body = await readJson(req);
      const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      if (apiKey.length < 12 || apiKey.length > 512 || /\s/.test(apiKey)) {
        sendJson(res, 400, { error: "Проверьте формат API-ключа." });
        return;
      }
      const user = await verifyHeyGenKey(apiKey);
      const id = randomBytes(32).toString("hex");
      sessions.set(id, { apiKey, user, expiresAt: Date.now() + SESSION_TTL_MS });
      sendJson(res, 200, { connected: true, user: publicUser(user) }, { "set-cookie": sessionCookie(id) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/logout") {
      const session = getSession(req);
      if (session) sessions.delete(session.id);
      sendJson(res, 200, { connected: false }, { "set-cookie": sessionCookie("", true) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, service: "nussipoff" });
      return;
    }

    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      await serveStatic(url.pathname, res);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    const status = error.status || 500;
    sendJson(res, status, { error: status === 500 ? "Внутренняя ошибка сервера." : error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Nussipoff is running at http://localhost:${PORT}`);
  if (secureCookie) console.log("Secure cookies enabled; serve this app behind HTTPS.");
});

function cleanup() {
  const now = Date.now();
  for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
  for (const [ip, record] of attempts) if (record.resetAt <= now) attempts.delete(ip);
}
setInterval(cleanup, 10 * 60 * 1000).unref();
