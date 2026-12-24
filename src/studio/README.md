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
or updates a backup. Without automatic sync opt-in, local edits are never automatically sent. Pending
Build drafts, local versions, GitHub connection metadata, and auth tokens are
never included in cloud snapshots. Known credential paths and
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
without GitHub state or auto-running downloaded code. Manual backups remain available. No additional server endpoints, paid
services, model calls or changes to existing request quotas are required.

### Account-based automatic cloud sync

Open Cloud backup & sync, review eligible files (and optional sanitized build
notes), choose one currently empty slot or the project's verified linked slot,
and explicitly authorize recurring uploads for this local project/account/slot.
Existing projects do not opt in automatically. The existing RLS-protected table,
owner/slot primary key and revision CAS are unchanged; no migration is needed.

The workspace observer runs only after a successful localStorage commit or real
IndexedDB snapshot commit plus pointer swap. Automatic sync waits for durable
local saves, debounces changes for three seconds, allows one write at a time
with an eight-second write gap, and never reads unsaved editor buffers. It
persists a unique pending revision/hash/eligible-path receipt locally before a
write, then uses a conditional update with the known old revision or a plain
insert into an expected empty slot. A missing response does not trigger an
unconditional overwrite: on retry/reload the current server revision is checked;
a matching pending revision is acknowledged without writing it twice. Natural
provider errors are retried with bounded exponential backoff; after repeated
failures, use Sync now to retry. Offline editing is still fully local. The page
resumes queued work when connectivity returns or when reopened. No browser or
server background sync is claimed while Studio is closed.

The user can turn off automatic sync without deleting the cloud snapshot or
changing local files. A stale/missing remote revision or a conflicting slot
pauses auto-sync rather than merging or overwriting. Missing previously uploaded
file paths also pause sync for explicit removal review. Manual backup update and
cloud-only delete are guarded while a local project has opted into that slot;
turn off auto-sync first. To recover on another device, use the same Quantum
account, Refresh backups and Restore local copy; review that separate local
project and link it explicitly if desired. Restoring never silently enables
sync or replaces original local files. Sync is not instant two-way co-editing.

The existing secret filters also omit unsupported binary extensions/control
bytes. Future eligible changes are uploaded without an individual review only
after the initial explicit consent; recognized credential detection is best
effort, so opt in only for suitable projects. Account changes prevent automatic
uploads to another account. No auth token is stored in project metadata.
The real-entry synthetic regression is `tests/studio-cloud-auto-ui.cjs`.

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

## Private project sharing and revision-based collaboration (Phase 16)

Collaboration uses the app's existing verified Quantum Core account and the
existing backend; it does not create another Supabase project, require an
external provider OAuth scope, or automatically upload local workspaces.

- Open **Collaboration** from the project explorer or command palette. Review
  eligible files and individual contents before explicitly creating a private
  shared project. Only explicitly reviewed files enter shared storage;
  credential-like files and common token patterns are excluded again on the
  server. No GitHub state, AI memory, pending prompts or local version history
  is sent. Detection is not a substitute for the user's file review.
- Exchange the recipient's exact account ID directly with them (the recipient
  copies it from their own signed-in Collaboration dialog). The owner invites
  that UUID as a Viewer or Editor; no email lookup or public link exists.
  The recipient must accept explicitly before reading project files. Viewers
  may open copies but cannot publish; Editors and the Owner can publish.
- Opening a shared revision always creates a separate browser-local project.
  Local editing works without the network. Publishing replaces **only** the
  current shared snapshot after comparing the exact expected revision; a
  concurrent update rejects the stale writer. Open the newest snapshot as a
  separate copy and manually reconcile your local draft; nothing silently
  overwrites it. Publishing from a linked local copy retains the shared title.
- The current metadata list (and selected owner member list) refreshes every
  30 seconds only while the dialog is visible and open, for at most 20
  automatic checks. Files are only fetched on explicit open. This is
  asynchronous revision-based collaboration, not Google-Docs-style live
  keystrokes, cursors, or automatic conflict merges.
- The Owner can revoke pending or accepted members, including all members.
  Revocation stops future server reads and writes, but cannot erase copies
  already downloaded. Local workspaces remain in the browser profile across
  account sign-out; the linked shared reference is bound to the matching
  account. No auto-GitHub publication.
- Limits: five owned shared projects (current revision only), 300 eligible
  files and 700 KB per reviewed snapshot, eight invited/active members per
  project, forty incoming memberships per recipient, 160 read requests/hour
  and 50 mutations/day per authorized account. A shared project currently
  remains as a private stored snapshot after all collaborator access is
  revoked; there is intentionally no irreversible shared-data delete action.

### Activation and security

The additive migration
`supabase/migrations/20261224193518_studio_collaboration.sql`
must be reviewed and applied to the existing authorized app database before
live activation. Do not execute it on the other connected Supabase account.
It creates only the two new private tables and a service-role-only SECURITY
INVOKER RPC. RLS is enabled, and all anonymous/browser table and RPC grants
are explicitly revoked. The authenticated backend verifies account identity,
ban status and durable quotas, and supplies the actor to the RPC itself.
No new client secret or public table access is required. Locks serialize
membership changes, revocations and compare-and-swap writes on each shared
project. If the migration is absent, the endpoint fails closed and the
browser displays an unavailable state; local projects remain unchanged.

Before production deployment, run the additive migration against a disposable
local Supabase database and
`supabase/tests/studio_collaboration.sql` (all synthetic rows roll back),
review database advisors, and use explicit approval to apply the migration to
the existing production project. Then deploy the feature from the verified
commit and check production readiness; perform a two-account synthetic owner/
recipient test with explicitly authorized QA accounts. The registered provider
OAuth permissions are unrelated and must not be expanded for this feature.

Local tests: `node tests/studio-collaboration.mjs`,
`STUDIO_CHROMIUM_PATH=... node tests/studio-collaboration-ui.cjs`, and
the standard `npm test` / browser regression suites. The SQL fixture can also
run on a disposable PGlite PostgreSQL engine with synthetic `auth.users` and
roles; that does not substitute for hosted Supabase production verification.
