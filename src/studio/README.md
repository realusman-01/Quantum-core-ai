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

## Phase 10 cloud project backup

Cloud backup uses the existing signed-in Supabase user and the additive
`supabase/migrations/20261224142845_studio_project_backups.sql` migration.
Apply this migration to the existing Quantum Core AI project before deploying
the corresponding Studio client. It creates a dedicated RLS-protected table.
Run `supabase/tests/studio_project_backups.sql` as the database owner to check
isolated synthetic role access, conditional revision updates and limits in a
rolled-back transaction.

The user opens Cloud backup in the project explorer, reviews selected files
and optionally the last three sanitized build notes, then explicitly creates
or updates a backup. Local edits, history, pending Build drafts and GitHub
connection metadata are never automatically sent. Known credential paths and
credential-like content are excluded, but filtering cannot identify every
secret; inspect files before uploading. Browser-local copies remain on the
device even after sign-out, as before. A project linked to one cloud account
cannot be uploaded to another account through the Cloud backup dialog.

A signed-in non-anonymous user has five numbered backup slots. Each snapshot
has a 700 KB UTF-8 client limit and a 750,000-byte database payload cap. The
table has an owner/slot primary key and row-level policies, with ownership and
slot immutable for ordinary users. New backups use inserts; updates and
deletions match the owner, slot and previous random revision. Concurrent
changes cause a visible conflict without modifying local files. Restore
creates a separately named local copy (including explicitly saved memory)
without GitHub state or auto-running downloaded code. Uploads are manual,
not a continuous background mirror. No additional server endpoints, paid
services, model calls or changes to existing request quotas are required.

## Local syntax checks

Choose Check code in Project Explorer, then Run check. The browser passes
eligible JS/JSX/TS/TSX sources to a temporary worker as message data. The
worker parses syntax only. It reports the first error per file with one-based
line and column numbers. It skips protected paths. No project code runs.
Type checking, package installation and Node/Python/backend execution are
outside this tool. Existing Preview is a separate feature.

Limits are 40 source files, 200,000 UTF-16 code units each, 600,000 UTF-8
bytes total and a five-second timeout. The browser manages worker memory.
Stop, dialog close, project switch and page exit release the worker and
object URL. When updating the vendored parser, verify its SHA-256 digest
and update the pinned value in diagnostics.js before syncing Studio.

## Isolated terminal (bounded free pilot)

The Terminal button runs a selected JS or Python entry file in a fresh Vercel
Sandbox microVM, using the pinned universal image verified with Node 24 and
Python 3.14. Commands are restricted to `node file.js` or `python file.py`,
with optional standard input and explicitly reviewed eligible local text files.
Files and outputs are not synced back. It is not a persistent interactive shell,
package installer or backend deployment tool. The VM has no exposed ports,
network egress, project credentials, attached drives or persistent disk.
The server verifies a non-anonymous signed-in user and consumes existing
durable quota slots before provisioning. Limits are 3 requests per user and
12 shared per UTC day, 30 files / 180 KB, 4 KB stdin, 8 seconds execution,
16 KB combined output and a hard 30-second VM expiry. Stop requests abort
the response and attempt remote cleanup; hard expiry is the fallback.
Sandbox creation is disabled unless the deployment has
`STUDIO_TERMINAL_ENABLED=1`. Enable only on the verified Hobby team, disable
before any plan change and keep the provider's own hard free-usage cutoff.
The local preview and syntax checker remain usable when remote quota is
exhausted. No paid capacity is provisioned by the application.

## Build self-checks

Build checks staged JSX and TypeScript changes in the same bounded parser
worker as Check code. A single eligible syntax failure can use the existing
one-shot repair and three-request Build budget. The full proposal must pass
staging again. Unsupported or oversized checks stop before applying edits.

After a local save, Studio watches the existing preview for 650 ms. Load
and error events are advisory. A reported error or unconfirmed load pauses
automatic GitHub sync for review. Inspect Console and the change list, then
use Undo all changes to restore the last Build if needed. Later failures
and interaction paths can fall outside this window. Build sends no preview
logs to the model and uses no isolated Terminal runs.

## Visual Builder

Open a static HTML file and choose Visual Builder in the project explorer.
The simplified canvas shows up to 150 plain text candidates from the open
HTML file or the index page (300,000 character limit). Select one block,
review its before/after HTML and apply locally. Use Run for the actual
sandboxed preview. Existing project scripts and event attributes are never
copied into the canvas. Complex styles may restrict edits to text.
Nested markup, framework components and generated content are outside this
editor. Each apply creates a local history checkpoint and supports Undo.
GitHub sync and cloud upload remain separate user actions.

## Repository & Deployment overview

A linked project can refresh a read-only overview in the GitHub dialog:
remote branch drift, up to 20 branch names, 10 commits anchored to the
signed linked revision, and 5 matching pull requests. Branch selection
prepares a separate local import; no import or remote write happens until
the user takes the existing explicit action. Missing permissions or API
limits are shown as unavailable rather than fabricated results.

New repository creation, branch administration, pull request review and
merge, CI logs, deployment administration, production rollback and domains
remain explicit GitHub/Vercel dashboard actions. The existing deployment
check reports the exact linked commit's available GitHub deployment status;
the Studio does not request Vercel credentials, new GitHub scopes, paid
capacity, or silently write to production.

## Smart routing

Auto and Thorough are routing preferences, not provider/model selectors.
Auto prioritizes a lighter model from the already eligible core fallback
chain only for short general read-only questions without project code or
images. Thorough, code analysis, images and Build keep the existing full
provider order, output budget and eligibility checks. No preference can
enable an unapproved, paid or personal-pilot model for public users.

Confirmed personal-pilot capacity/quota failures can trigger a short
in-process cooldown (10–120 seconds), while eligible backups continue
with unchanged context. It is an advisory local cooldown, not a shared
provider health dashboard or remaining token balance; durable quota
checks still apply. Activity reports real generation-attempt count and
elapsed time without exposing model names. Stop cancels in-flight
generation and prevents new fallback calls when stream cancellation
reaches the server. At most one server-side patch repair is permitted;
a subsequent fresh valid patch is not mislabeled as a repair.

## Explicit publication to main

The regular AI/work-branch commit path is unchanged. In GitHub, **Review
main publication** prepares an exact signed plan for a linked writable main
snapshot or its dedicated Studio work branch. Review the final changed
files and confirm **Publish reviewed changes to main**. The server
rechecks the source and main refs, refuses protected/omitted changes or
divergent work, and performs only a non-force fast-forward. GitHub branch
protection is never bypassed. Interrupted publication retains the local
files and the original operation ID; resume it or explicitly discard the
pending local operation and review the remote before trying again.

GitHub-connected Vercel projects may auto-deploy when main changes. Studio
checks the exact linked SHA with GitHub-reported Vercel commit statuses and
checks. No deployment record or unavailable permissions are not READY.

## Direct Vercel connection (owner registration required)

Studio uses the official [Vercel external integration flow](https://vercel.com/docs/integrations/create-integration/upgrade-integration#use-external-flow),
with the [short-lived installation token grant](https://vercel.com/docs/integrations/create-integration/short-lived-access-tokens).
The app owner must register a Connectable Account / External integration
in the Vercel Integrations Console and enable only **Project: Read** and
**Deployment: Read** (other scopes None), select Issue Only Short-Lived
Access Tokens, and configure this exact redirect:
`https://quantum-core-ai.vercel.app/api/github?provider=vercel`.
Complete required registration fields, provider terms and review through
the owner's Vercel account.

Set these server-only production environment variables, with a distinct
random session encryption key of at least 32 characters:

- `VERCEL_STUDIO_INTEGRATION_ID` (integration client ID)
- `VERCEL_STUDIO_INTEGRATION_SECRET` (integration client secret)
- `VERCEL_STUDIO_INTEGRATION_SLUG` (external integration slug)
- `VERCEL_STUDIO_SESSION_SECRET` (server-only encryption key)

Without valid registration/configuration, Connect Vercel is explicitly
unavailable; the GitHub-reported status fallback still works. The secure
per-user flow binds the authorized installation to the signed-in Studio
account. It stores no long-lived Vercel API token. A short-lived installation
token is obtained server-side for each read, with team and project scope.
Users select from the authorized projects. Linked GitHub repo and exact SHA
must match before claiming a corresponding production deployment; unrelated
projects are clearly labeled. Build logs are bounded, redacted for common
credentials, and read only on explicit click, never automatically sent to AI.
Disconnect this browser clears the local authorization session; uninstall/
revocation is managed by the user on Vercel. No deployment, billing,
environment variable, domain or other write API is called by this connection.
