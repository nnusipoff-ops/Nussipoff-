# Nussipoff

Nussipoff is a small web workspace for securely connecting a HeyGen account through an API key.

## Requirements

- Node.js 20 or newer
- A HeyGen API key with the `account:read` scope (or a broader scope)

Create an API key at https://platform.heygen.com/api-keys.

## Run locally

```bash
npm run check
npm start
```

Open http://localhost:3000.

## How connection works

1. The user enters their HeyGen API key in the web interface.
2. The backend verifies it with `GET https://api.heygen.com/v3/users/me` using the `X-Api-Key` header.
3. The backend keeps the key only in the server process memory and associates it with a random, HttpOnly session cookie.
4. The browser receives only a sanitized account profile. The API key is never returned to client-side JavaScript.

The session is intentionally in-memory for this starter version. Restarting the server or redeploying disconnects users. A multi-instance production deployment needs a shared, encrypted session store and operational controls.

## Deployment and security

- Deploy behind HTTPS. Set `NODE_ENV=production` so the session cookie is marked Secure.
- Do not expose the Node server directly to the public internet without HTTPS and appropriate reverse-proxy configuration.
- The current in-memory session store is suitable for local development and a single-process prototype, not a horizontally scaled production deployment.
- Add persistent encrypted session storage, CSRF protection, monitoring, and stricter rate limiting before production use.
- Never commit API keys, session data, or `.env` files.

## Project structure

- `server.js` — backend, HeyGen key verification, and session handling
- `public/index.html` — web interface
- `public/styles.css` — responsive dark UI
- `public/app.js` — browser-side connection flow
- `src/auth.js` — reusable authentication helpers from the initial integration
- `AUTHENTICATION.md` — notes on the earlier OAuth/API-key helpers

## API verification

The connection check uses HeyGen's documented `GET /v3/users/me` endpoint. A key needs the `account:read` permission to pass this check.
