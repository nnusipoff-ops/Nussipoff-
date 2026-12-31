import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const API_BASE_URL = process.env.HEYGEN_API_BASE_URL || "https://api.heygen.com";
const AUTHORIZE_URL = process.env.HEYGEN_OAUTH_AUTHORIZE_URL || "https://app.heygen.com/oauth/authorize";
const TOKEN_URL = process.env.HEYGEN_OAUTH_TOKEN_URL || "https://api2.heygen.com/v1/oauth/token";
const REVOKE_URL = process.env.HEYGEN_OAUTH_REVOKE_URL || "https://api2.heygen.com/v1/oauth/revoke";
const CLIENT_ID = process.env.HEYGEN_OAUTH_CLIENT_ID;
const CREDENTIALS_PATH = process.env.NUSSIPOFF_CREDENTIALS_PATH ||
  join(homedir(), ".nussipoff", "credentials.json");

function base64url(value) {
  return Buffer.from(value).toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createPkcePair() {
  const verifier = base64url(randomBytes(64));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge, method: "S256" };
}

export function createOAuthState() {
  return base64url(randomBytes(32));
}

export function buildAuthorizationUrl({ redirectUri, state, codeChallenge, scope = "openid profile email" }) {
  if (!CLIENT_ID) throw new Error("HEYGEN_OAUTH_CLIENT_ID is not configured.");
  if (!redirectUri || !state || !codeChallenge) {
    throw new Error("redirectUri, state, and codeChallenge are required.");
  }
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    scope,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  }).toString();
  return url.toString();
}

async function requestToken(params) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(params)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`OAuth token request failed (HTTP ${response.status}): ${payload.error_description || payload.error || "unknown error"}`);
  }
  if (!payload.access_token) throw new Error("OAuth response did not contain access_token.");
  return {
    access_token: payload.access_token,
    ...(payload.refresh_token ? { refresh_token: payload.refresh_token } : {}),
    ...(payload.token_type ? { token_type: payload.token_type } : {}),
    ...(payload.scope ? { scope: payload.scope } : {}),
    ...(Number.isFinite(Number(payload.expires_in))
      ? { expires_at: Date.now() + Number(payload.expires_in) * 1000 }
      : {})
  };
}

export async function exchangeAuthorizationCode({ code, redirectUri, verifier }) {
  if (!CLIENT_ID) throw new Error("HEYGEN_OAUTH_CLIENT_ID is not configured.");
  if (!code || !redirectUri || !verifier) throw new Error("code, redirectUri, and verifier are required.");
  return requestToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: CLIENT_ID,
    code_verifier: verifier
  });
}

export async function refreshOAuthTokens(refreshToken) {
  if (!CLIENT_ID) throw new Error("HEYGEN_OAUTH_CLIENT_ID is not configured.");
  if (!refreshToken) throw new Error("refreshToken is required.");
  return requestToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID
  });
}

async function readCredentials() {
  try {
    return JSON.parse(await readFile(CREDENTIALS_PATH, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error("Could not read local credentials file.", { cause: error });
  }
}

export async function saveCredentials(credentials) {
  const directory = dirname(CREDENTIALS_PATH);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${CREDENTIALS_PATH}.${process.pid}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(credentials, null, 2) + "\n", { mode: 0o600 });
  await rename(temporaryPath, CREDENTIALS_PATH);
  return CREDENTIALS_PATH;
}

export async function loginWithApiKey(apiKey) {
  if (!apiKey || typeof apiKey !== "string") throw new Error("A non-empty API key is required.");
  const user = await verifyApiKey(apiKey);
  await saveCredentials({ api_key: apiKey, user });
  return user;
}

export async function verifyApiKey(apiKey) {
  const response = await fetch(`${API_BASE_URL}/v3/users/me`, {
    headers: { "X-Api-Key": apiKey, accept: "application/json" }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`API key verification failed (HTTP ${response.status}).`);
  return payload.data ?? payload;
}

export async function saveOAuthSession(tokens, user) {
  if (!tokens?.access_token) throw new Error("A valid access_token is required.");
  await saveCredentials({ oauth: tokens, user: user ?? null });
}

export async function getCredentials() {
  const envKey = process.env.HEYGEN_API_KEY;
  if (envKey) return { type: "api_key", apiKey: envKey };
  const stored = await readCredentials();
  if (stored.api_key) return { type: "api_key", apiKey: stored.api_key, user: stored.user };
  if (stored.oauth?.access_token) return { type: "oauth", tokens: stored.oauth, user: stored.user };
  return null;
}

export async function getAccessToken() {
  const credentials = await getCredentials();
  if (!credentials) throw new Error("Not authenticated. Set HEYGEN_API_KEY or sign in first.");
  if (credentials.type === "api_key") return credentials.apiKey;

  let tokens = credentials.tokens;
  if (tokens.expires_at && tokens.expires_at <= Date.now() + 60_000) {
    if (!tokens.refresh_token) throw new Error("OAuth session expired. Sign in again.");
    tokens = await refreshOAuthTokens(tokens.refresh_token);
    await saveOAuthSession({
      ...tokens,
      refresh_token: tokens.refresh_token || credentials.tokens.refresh_token
    }, credentials.user);
  }
  return tokens.access_token;
}

export async function heygenFetch(path, options = {}) {
  const credentials = await getCredentials();
  if (!credentials) throw new Error("Not authenticated. Set HEYGEN_API_KEY or sign in first.");
  const headers = new Headers(options.headers || {});
  if (credentials.type === "api_key") headers.set("X-Api-Key", credentials.apiKey);
  else headers.set("Authorization", `Bearer ${await getAccessToken()}`);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  return fetch(new URL(path, API_BASE_URL), { ...options, headers });
}

export async function logout() {
  const stored = await readCredentials();
  const refreshToken = stored.oauth?.refresh_token;
  if (refreshToken && CLIENT_ID) {
    try {
      await fetch(REVOKE_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: refreshToken,
          token_type_hint: "refresh_token",
          client_id: CLIENT_ID
        }),
        signal: AbortSignal.timeout(5000)
      });
    } catch {
      // Local logout must still complete if the revoke endpoint is unavailable.
    }
  }
  await rm(CREDENTIALS_PATH, { force: true });
}
