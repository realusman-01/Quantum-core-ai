# Studio account integrations (read-only)

These connectors are separate from the app's own database and existing GitHub/Vercel integrations. No connected ChatGPT integration credentials are reused. Each Studio user signs into Quantum Core AI, chooses an external account/resource, then consents on the provider website. Only owner-registered OAuth apps with read-only grants are supported; unavailable connections are shown as setup pending, never as connected. Metadata is not automatically sent to any model. A user can explicitly add the reviewed overview to a read-only Ask draft; only existing Gemini core routes are used for that marked request. No external provider writes or raw data exports are supported.

Register each exact production callback with the corresponding service:

- Supabase: `https://quantum-core-ai.vercel.app/api/github?provider=supabase`
- Sentry: `https://quantum-core-ai.vercel.app/api/github?provider=sentry`
- Figma: `https://quantum-core-ai.vercel.app/api/github?provider=figma`
- Cloudflare: `https://quantum-core-ai.vercel.app/api/github?provider=cloudflare`

Provider docs and required scope/owner setup are in the four adjacent documents. The app uses a distinct, domain-separated AES-256-GCM session key derived from `STUDIO_INTEGRATIONS_SESSION_SECRET` (random server-only 32+ chars) or the existing `GITHUB_SESSION_SECRET` if configured. Set the provider OAuth client IDs/secrets as **server-side sensitive production** variables only. Never paste them into prompts, project files, or browser storage. Each external access token expires after the lesser of its provider expiry and a one-hour browser session. No refresh tokens are retained, no database migration or new paid product is needed. Reconnect when expired. The browser Disconnect button clears Studio's cookie; revoke the provider grant separately in the provider settings if needed.

Status, list and selected overview use the existing authenticated API function; signed selection references are bound to the same account, provider, session and selected resource and expire after 15 minutes. OAuth state uses PKCE, a ten-minute encrypted HttpOnly cookie and exact callback. All external data is untrusted; adapter reads are bounded, allowlisted, redacted and explicitly triggered. This is an overview, not raw records, automatic deployment/change permission, or unrestricted MCP access. Real OAuth activation requires provider app registration, any required provider review/domain verification, and live consent tests with disposable resources.
