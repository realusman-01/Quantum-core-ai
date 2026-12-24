# Studio source sections

Edit the JavaScript sections here and run `npm run studio:sync`. Commit both the sources and updated entry points. The synchronizer replaces only matching marker blocks. Run `npm run studio:check` to check for drift without writing files.

These sections share the surrounding entry point scope. They are assembled at development time so existing static hosting, browser tests and serverless handlers need no extra loader. Code outside the markers remains in the entry points.

- studio.html uses storage, versions, preview, context and validation.
- api/chat.js uses failures, routing, routeway, xkiro, inferaft and openrouter.

Run `npm test` for backend and context tests. The Studio regression workflow also runs every browser script. Browser tests use local fixtures and simulated providers. They do not verify production quotas or deployments.

History uses a full newest checkpoint and older file deltas. Always read via versionRows before displaying or restoring. Older full snapshots are supported. Keep the recovery copy independent of GitHub state.

## Context V2

The editor uses @babel/parser 7.28.5 for static imports and declaration locations. Build the allowlisted browser asset from a temporary directory with @babel/parser@7.28.5 and esbuild@0.25.12 installed. Run `node_modules/.bin/esbuild node_modules/@babel/parser/lib/index.js --bundle --platform=browser --minify --global-name=StudioParser --outfile=studio-parser.js`. Copy the result and the parser LICENSE to vendor under their allowlisted names. Never publish the source tree.

Build ranks all eligible files and indexes up to 24 reachable files, two dependency hops and 1.5 million source characters. Invalid buffers fall back to best-effort tokenization. The serialized text limit is 80,000 UTF-8 bytes. The token count shown excludes instructions and images and is approximate. A Build may request one more model turn with up to four omitted paths under normal quota checks. Only the final context authorizes edits. Excerpt operations allow seven additional non-overlapping original-text matches. Invalid grouped edits fail together without automatic syntax repair.
