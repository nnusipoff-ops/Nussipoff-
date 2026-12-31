# Authentication

This module provides reusable authentication helpers for the HeyGen API.

## Requirements

- Node.js 20 or newer.
- For API-key authentication: a HeyGen API key.
- For OAuth: an OAuth client ID registered for this application, plus an HTTPS or loopback redirect URI registered with the provider.

Do not copy HyperFrames' OAuth client ID or redirect URI. OAuth client IDs and redirect URIs must be configured for the application that owns this integration.

## API key

Set `HEYGEN_API_KEY` in the environment, or call `loginWithApiKey(key)`. The helper verifies the key against `/v3/users/me` before storing it.

```js
import { loginWithApiKey, heygenFetch } from "./src/auth.js";

const user = await loginWithApiKey(process.env.HEYGEN_API_KEY);
console.log(user);

const response = await heygenFetch("/v2/voices");
if (!response.ok) throw new Error(`API request failed: ${response.status}`);
const data = await response.json();
```

## OAuth authorization-code + PKCE

The module provides the cryptographic and HTTP primitives. The host application must implement the browser/redirect callback and validate the returned `state` against the state created for that login attempt. Never accept a callback with a missing or mismatched state.

```js
import {
  createPkcePair,
  createOAuthState,
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  saveOAuthSession
} from "./src/auth.js";

const pkce = createPkcePair();
const state = createOAuthState();
const redirectUri = "http://127.0.0.1:PORT/callback"; // Register this URI with your OAuth client.

const authorizationUrl = buildAuthorizationUrl({
  redirectUri,
  state,
  codeChallenge: pkce.challenge
});

// Open authorizationUrl in a browser. In the callback handler:
// 1. Compare callback state with the original state using a constant-time comparison.
// 2. Reject errors, missing codes, and mismatched state.
// 3. Exchange the code, then verify the resulting account before saving.
const tokens = await exchangeAuthorizationCode({
  code: callbackCode,
  redirectUri,
  verifier: pkce.verifier
});
await saveOAuthSession(tokens, verifiedUser);
```

Required environment variable: `HEYGEN_OAUTH_CLIENT_ID`. Optional endpoint overrides:
- `HEYGEN_OAUTH_AUTHORIZE_URL`
- `HEYGEN_OAUTH_TOKEN_URL`
- `HEYGEN_OAUTH_REVOKE_URL`
- `HEYGEN_API_BASE_URL`

## Credential storage

By default, credentials are stored at `~/.nussipoff/credentials.json`. The directory is created with mode `0700` and the file with mode `0600` where supported. Set `NUSSIPOFF_CREDENTIALS_PATH` to override the location.

The file contains secrets in plaintext protected by operating-system file permissions; it is not encrypted. Do not commit it, upload it, or share its contents. Environment variable `HEYGEN_API_KEY` takes precedence over the saved file.

## Current scope and limitations

- Includes API-key verification, PKCE generation, OAuth code exchange, refresh, local storage, request helper, and logout.
- Does not yet include a ready-made CLI command or local callback server.
- The host application is responsible for validating OAuth `state` and verifying the account identity before calling `saveOAuthSession`.
- OAuth cannot be used until a client ID is registered for this application.
- No automated integration tests are included yet.

Run `npm run check` to check JavaScript syntax.
