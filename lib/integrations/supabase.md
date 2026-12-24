# Quantum Studio / Supabase (read-only Management OAuth)

App-owner setup is intentionally separate from individual user consent. Create and publish a Management OAuth app in your own Supabase organization (not the Supabase Auth OAuth server for end users). Register the exact redirect URI supplied by the Quantum Studio server and set server-only `STUDIO_SUPABASE_CLIENT_ID` and `STUDIO_SUPABASE_CLIENT_SECRET`. In the OAuth app settings grant precisely Projects: Read and Database: Read; disable all other scopes and writes. Enable user-selected specific projects (the app refuses organization-wide grants), and prefer member permissions. If project selection is unavailable, consult the official scoped-access setup; do not substitute a personal token, anon key, database password, service role, or existing Quantum app service secret.

Each Quantum Studio user must independently consent in Supabase. The exchange validates the granted scope and selected project refs before accepting the access token. It does not retain or use refresh tokens; reconnect after expiry. Studio stores the selection in a server-verified encrypted session, lists projects using the currently authorized OAuth token, intersects results with the grant's project refs, and rechecks that membership before inspecting a project. Revocation or removed access causes a reconnect or selection error.

The only data endpoints used by the adapter are `GET /v1/projects` and `GET /v1/projects/{ref}/database/openapi?schema=public`. The latter is a PostgREST OpenAPI metadata view; the output is bounded to relation and column names and simple types from readable public-schema relation definitions. It omits data rows, RPC methods, defaults, examples, descriptions, enum values, vendor extensions, internal host/organization details, database credentials, and all secrets endpoints. The preview is not proof of an entire database schema, RLS behavior, or app permissions and does not run any database SQL. Nonstandard names and large results may be omitted; no background reads or model-triggered calls occur in the adapter. Users should review metadata before sharing with AI.

Official setup and API references (checked 24 Dec 2026):
- https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration
- https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes
- https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/scoped-access
- https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/update-for-scoped-access
- https://supabase.com/docs/reference/api/v1-exchange-oauth-token
- https://supabase.com/docs/reference/api/v1-list-all-projects
- https://supabase.com/docs/reference/api/v1-get-database-openapi

Synthetic integration test: `node tests/integration-supabase.mjs`. Real account authorization cannot be considered live until owner registration and a specific-project user consent are completed and verified separately.
