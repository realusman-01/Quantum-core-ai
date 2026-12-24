# Studio source sections

Edit the JavaScript sections here and run `npm run studio:sync`. Commit both the sources and updated entry points. The synchronizer replaces only matching marker blocks. Run `npm run studio:check` to check for drift without writing files.

These sections share the surrounding entry point scope. They are assembled at development time so existing static hosting, browser tests and serverless handlers need no extra loader. Code outside the markers remains in the entry points.

- studio.html uses storage, versions, preview, context and validation.
- api/chat.js uses failures, routing, routeway, xkiro, inferaft and openrouter.

Run `npm test` for backend and context tests. The Studio regression workflow also runs every browser script. Browser tests use local fixtures and simulated providers. They do not verify production quotas or deployments.

History uses a full newest checkpoint and older file deltas. Always read via versionRows before displaying or restoring. Older full snapshots are supported. Keep the recovery copy independent of GitHub state.
