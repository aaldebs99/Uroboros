# CLAUDE.md

Uroboros replaces ytdl-material: a self-hosted web UI, API and downloader, one server process run
as several replicas. It is a TypeScript pnpm monorepo (packages named `@uroboros/*`) with a Hono
API and its job consumers in the same process, on Postgres alone (Kysely; jobs, messages and short-lived state too, docs/jobs.md), and a React/Vite UI. Tools and tasks all come from mise
(`.mise/config.toml`).

## Definition of done

**`mise run ci` passes.** It runs exactly the gates CI runs (`ci:parity` enforces this). Do not
call a change done while any of them is red. Run a single gate with `mise run <task>`. Two of the
gates need Docker (`test` and `docker:build`) and two need the network (`check:audit` and
`lint:renovate`).

## Layout

| Path                         | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`                | `@uroboros/server`: the server, whose one process serves HTTP (`src/api`) and runs the job consumers (`src/worker`) on its Postgres job queue (`src/jobs`) and notification bus (`src/db/notifications.ts`), with downloads (`src/downloads`), the library (`src/library`), storage (`src/storage`), the migration runner (`src/migrate`), the leader lock (`src/shared/leader.ts`), the OpenAPI generator (`src/gen`) and the MCP server (`src/mcp`). `src/server/main.ts` wires one replica together. |
| `apps/server/src/bin`        | The entrypoints, `server.ts`, `migrate.ts` and `gen.ts`, each a two-line wrapper that calls a side-effect-free `main()`; tsdown bundles them to `dist/*.mjs`. `notices.ts` is the image build's notices generator, run unbundled.                                                                                                                                                                                                                                                                       |
| `apps/web`                   | `@uroboros/web`: React, TanStack Router and Query, Tailwind. Talks to the api through `src/api/client.ts`, which validates every response against the contract.                                                                                                                                                                                                                                                                                                                                         |
| `packages/ytdlp`             | `@uroboros/ytdlp`: the typed yt-dlp/ffprobe wrapper (probe, download with progress, cancel, error kinds), used by the job consumers; the HTTP side imports only the pure `@uroboros/ytdlp/flags` allowlist it checks profiles with, and the error kinds. Details in its README.                                                                                                                                                                                                                         |
| `packages/contract`          | `@uroboros/contract`: the zod schemas for everything that crosses HTTP (bodies, errors, enums). The server's OpenAPI routes and the web client both import from here.                                                                                                                                                                                                                                                                                                                                   |
| `tools/ratchet`              | `@uroboros/ratchet`: the ratchets and `ci-parity`, TypeScript run on node's type stripping. Its frozen numbers are in `tools/ratchet/frozen.json`.                                                                                                                                                                                                                                                                                                                                                      |
| `migrations/`                | Forward-only SQL migrations, applied by every replica as it starts (under an advisory lock), or by hand with `mise run migrate`. There is no separate migrate step.                                                                                                                                                                                                                                                                                                                                     |
| `api/openapi.json`           | Generated by `mise run gen` and committed. `check:gen` fails on drift.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `compose.yaml`               | The production-shaped stack, and the only way to run Uroboros for now: Postgres, RustFS, and one `uroboros` (serving and downloading; `--scale uroboros=N` for more) behind Caddy. Settings come from `.env` (`.env.example` lists them all).                                                                                                                                                                                                                                                           |
| `compose.dev.yaml`           | The dev overlay: the server from source with `tsx watch` (the Dockerfile's `dev` stage, so downloads work) and the UI from source on Vite (HMR), both mounted, behind Caddy (`compose/Caddyfile.dev`) on every interface, and loopback ports for Postgres and RustFS.                                                                                                                                                                                                                                   |
| `Dockerfile`                 | One build stage and one image, `uroboros` (Debian slim with yt-dlp's static ffmpeg from the mirror image, the pinned yt-dlp, jellyfin-ffmpeg for transcoding, the bundles, the SPA and the migrations; the default), plus a `dev` stage for the hot-reload stack.                                                                                                                                                                                                                                       |
| `scripts/image`              | The image's install scripts, yt-dlp's hashed `requirements.txt`, and `smoke-test.sh`, which proves the image works.                                                                                                                                                                                                                                                                                                                                                                                     |
| `release-please-config.json` | The release rules (versions, stamped files, changelog sections) for `.github/workflows/release-please.yml`; `.release-please-manifest.json` holds the last released version and only release PRs change it.                                                                                                                                                                                                                                                                                             |
| `.github/workflows`          | `ci.yml` (the gates), `pr-title.yml`, `release-please.yml` (the release PR and the release) and `release.yml` (images).                                                                                                                                                                                                                                                                                                                                                                                 |

The web UI follows the `uroboros-design-system` skill (`.claude/skills/uroboros-design-system/`).

## Tasks

| Task                                                               | Purpose                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `ci`, `ci:parity`                                                  | the full gate; the check that ci.yml runs the same set                         |
| `fmt`, `fmt:check`                                                 | oxfmt over TS, JSON, Markdown, YAML, TOML and CSS                              |
| `lint`, `check:types`                                              | eslint (type-aware, zero warnings); tsc over every package                     |
| `lint:workflows`, `lint:shell`, `lint:renovate`                    | actionlint + zizmor; shellcheck; Renovate's validator                          |
| `check:lock`, `check:audit`, `check:licenses`, `check:gen`         | lockfile drift; `pnpm audit` (high); licence allowlist; OpenAPI drift          |
| `test`, `test:coverage`                                            | every vitest project (Docker for Postgres and RustFS); with a coverage report  |
| `ratchet`, `ratchet:{lines,complexity,suppressions,pixels,pins}`   | forward-only gates (`docs/ratchets.md`); `ratchet:test` tests them             |
| `gen`, `gen:login-sites`                                           | regenerate `api/openapi.json`; the sites yt-dlp logs in to (from the image)    |
| `migrate`, `migration:new <name>`                                  | apply migrations by hand (every replica does on start); create a new migration |
| `dev:deps`, `dev:server`, `dev:ui`                                 | Postgres :15432, RustFS :19000; the server :18081; Vite                        |
| `build:server`, `build:ui`                                         | tsdown bundles into `apps/server/dist`; the SPA into `apps/web/dist`           |
| `docker:build`, `docker:smoke`                                     | the image (`uroboros:local`); build + smoke test                               |
| `docker:up`, `docker:up:dev`, `docker:up:dev:build`, `docker:down` | :18080, prod images (loopback) or server and UI hot reload (every interface)   |
| `icons`                                                            | PWA icons in `apps/web/public` from `assets/logos/uroboros-transparent.svg`    |
| `screenshots`                                                      | README/docs screenshots (`docs/screenshots`) from a seeded throwaway stack     |

Every host port has an override: `UROBOROS_PORT` (Caddy, 18080), `UROBOROS_POSTGRES_PORT`
(15432), `UROBOROS_S3_PORT` and `UROBOROS_S3_CONSOLE_PORT`
(19000, 19001), `UROBOROS_UI_PORT` (18173) and `UROBOROS_BIND` for a host-run server (default
`127.0.0.1:18081`). Inside containers the services keep their own ports.

## Database and tests

The server reads `DATABASE_URL` and the storage settings (`UROBOROS_STORAGE` and
its backend's variables), and the migrate entrypoint only `DATABASE_URL`; `dev:server` and
`migrate` default them to the `dev:deps` containers (RustFS for
storage).

Every replica migrates on start (`src/migrate/onStart.ts`, `src/api/main.ts`):
it listens first, connects on a dedicated `pg.Client` (never the pool) retrying an unreachable
server within `UROBOROS_DB_STARTUP_GRACE_SECS` (0 = forever), sets `statement_timeout` and
`lock_timeout` to 0 on it (it has no client-side query timeout either), runs the migrations, and
only then attaches the database. Until then `GET /api/health` (liveness, no dependency checks)
answers 200 and `GET /api/ready` 503 `starting`; routes that need the database answer 503
`unavailable`. The job consumers start only after the database is attached, on the same pool and
connections (`src/server/main.ts`). A migration error exits 1, never ready. `mise run migrate` is the manual tool and
fails fast. There is no opt-out, and nothing else may run migrations. One replica leads at a time:
`leadAndRun` over `PgLeaderLock` (a session-level `pg_try_advisory_lock` on a dedicated
`<app>:leader` connection, pinged every 10 s). The general leader (`URO_LEAD`) runs the sweeper
(expired sessions and pending sign-ins), the download reconcile and the subscription and stream channel schedules (`next_check_at`); put singleton work there. Every
advisory lock key lives in `src/shared/lockKeys.ts`: a role is 8 ASCII bytes, a per-resource lock
`lockKey(namespace4, resource)`. Shutdown gives up leadership and stops taking jobs, drains HTTP
(`UROBOROS_SHUTDOWN_GRACE_MS`, 20 s) alongside the running jobs (25 s; a download still running 5 s
before that is cut and moved back to the queue, recording nothing and spending no attempt), bounds
the close of cut connections and the cleanup at 15 s each (`CLEANUP_MS`), and exits 1 on its own
2 s past that budget; compose's `stop_grace_period` (60 s) covers it.
Every variable the code reads is in README's Configuration table; process code reads the
environment only through the loaders in `apps/server/src/config.ts` (the test setup is the
exception). Queries go through Kysely. A migration is a new file in
`migrations/`, created with `mise run migration:new <name>`; the runner checks every file's name
and checksum, takes an advisory lock so concurrent runners apply each file once, and refuses a
shipped file that changed. `gen` never touches a database.

`mise run test` needs Docker and no other setup. The server project's global setup
(`apps/server/test/globalSetup.ts`) starts two Postgres servers and one RustFS with testcontainers per
run, migrates a `uroboros_template` database on each Postgres and freezes it as a template. Each test that needs a
database calls `TestDb.create()`, which clones the template into a fresh database, and
`close()`s it at the end, so tests never share rows; `TestDb.createWithVectors()` does on a second
Postgres, the one with the `vector` extension (`compose/smart-search.yaml`'s image). When `UROBOROS_TEST_DATABASE_URL`,
`UROBOROS_TEST_VECTOR_DATABASE_URL` and `UROBOROS_TEST_S3_URL` are set, no containers start and the template is rebuilt on the
servers they name; CI's `node` job does that with containers it starts itself. Two runs must not
share one external Postgres at the same time, because each rebuilds the template.

## Sign-in and accounts

docs/auth.md has the decisions. Every `/api` route outside a
small public list (health, ready, info, openapi, docs, `/api/auth/methods`,
`/api/auth/local/login`, `/api/auth/oidc/*`) needs a session or an API token: `authGuard`
(`apps/server/src/auth/guard.ts`) resolves it and `currentPrincipal(c)` returns `{ userId, role,
via }`; admin routes call `requireAdmin`. Sessions are opaque random tokens in Postgres (only the
SHA-256 is stored) behind the `uroboros_session` cookie, and every cookie write needs the
`X-Uroboros-CSRF` header matching the `uroboros_csrf` cookie; bearer tokens skip CSRF but are
refused on `/api/admin`, `/api/me/tokens`, `/api/me/password`, `/api/me/sessions`,
`/api/me/push`, `/api/me/site-logins` and `/api/me/site-cookies`. A token's scopes say what it reaches (`api` the REST
API, `mcp` the MCP server at `/api/mcp`, which takes tokens only, never the cookie), and a
read-only one gets 403 on every REST write (`checkTokenReach` in `auth/guard.ts`). The MCP server
(`docs/mcp.md`) is on unless `UROBOROS_MCP_ENABLED` is false (read at start); its tools call the REST routes' service functions and act as a member. Local passwords are argon2id on Node's built-in `crypto.argon2`; failed sign-ins
are counted in Postgres (an unlogged table) so the limit holds across replicas. OIDC uses `openid-client` with PKCE S256
and checks ID-token signatures against the provider's JWKS; the claims sync redeems refresh tokens
under the `URO_OSYN` advisory lock, one replica at a time. An account is local or SSO, never both;
admins manage local accounts in the web app (Admin › Users), and an SSO user's role always comes
from the provider's groups. There is no account CLI. Tests sign in with `signedIn()` and
`asUser()` from `apps/server/test/auth.ts`; OIDC tests run `test/oidcIdp.ts`, a loopback HTTPS
provider (needs `openssl` on PATH).

## Downloads and storage

`docs/downloads.md` is the design. A pasted link is a `download_requests` row probed on the
`probe` queue; each video is a `downloads` row waiting on a shared **fetch key** (the
key of its job on the `download` queue, `|`-separated). `dispatchFor`
dispatches at most `UROBOROS_MAX_ACTIVE_DOWNLOADS_PER_USER` per person under a per-user advisory
lock (`lockKey("DOWN", userId)`); the fetch stores the file through `MediaStore` (`s3` or `filesystem`,
one contract suite for both, under the same fixed keys, `media/<id>/…`) and settles every waiting download in one
transaction. Progress and state go over one Postgres LISTEN/NOTIFY channel to `GET /api/downloads/events` (SSE) on
every replica; every replica also consumes the queues. The library (`docs/library.md`)
searches by substring through `pg_trgm` trigram indexes (`src/library/search.ts`), pages with keyset
cursors, and keeps per-person tags, watch progress and queued playlists. With smart search on
(`src/smartSearch/`, `docs/smart-search.md`; off by default), a search also looks in the pictures: a model in
processes of its own reads each video's stills into `picture_vectors`, the one table no migration makes,
since it needs Postgres's `vector` extension. Playlists of two kinds, sharing with
people, with groups people make and run themselves (`src/groups/`; the provider's groups decide
only the admin role), or by a public link (`/api/public/s/{code}`, outside the guard, each route
checking its code), and the download, share and group notifications are in `docs/sharing.md`; every route that serves
an entry asks `visibleEntry` (`src/sharing/access.ts`). A browser that can't play a file (or a
viewer who picks a lower quality) gets a playback session, remuxed or transcoded on the fly on the
CPU or a GPU, seekable anywhere, its segments made on demand by a runner on any replica
(`docs/transcoding.md`); the fake ffmpeg's `stdoutBase64` step and `test/fmp4.ts` stand in for
ffmpeg's fragmented MP4 in tests. People also stream a link without saving it
(`docs/streams.md`): yt-dlp piped into ffmpeg on the `stream` queue, cut into HLS parts while
someone watches, a live stream shared with a replay window of `UROBOROS_STREAM_REPLAY_GB`, a video
on demand one person's own. Whatever plays goes on in the mini player off its page: the shell has one
player, moved between the two (`apps/web/src/playback/`), and `now_playing` offers it on the person's other
devices (`src/nowPlaying/`, `docs/library.md` "Mini player"). People also upload their own videos
(`docs/uploads.md`): the browser sends 8 MiB parts straight into the `MediaStore` (S3 multipart or
a filesystem temp file), and the `upload` job files each as a media row of its own (extractor
`upload`, `uploaded_by`) with a rendition that has no format profile; only the uploader edits its
details. People's saved site logins (Settings ›
Logins, `docs/downloads.md#site-logins`) are sealed with `UROBOROS_SECRETS_KEY` and reach yt-dlp only
as a per-run private `.netrc`; a job signs in as the person it runs for (`withLoginsOf`), a shared
fetch as its earliest waiter per site, and `mise run gen:login-sites` refreshes the site list after
a yt-dlp bump. Their own cookies (`docs/downloads.md#cookies`), sealed the same way, reach yt-dlp only
for one download or link at a time, each at their word (`cookies_ok_at`, never a token's), and the file
they fetch is that person's copy alone (its details, thumbnail, subtitles and hover preview are kept per
video, as ever); nothing the server does by itself may ever use them. Tests start RustFS too
(`test/testS3.ts` gives a fresh bucket); job tests drive `@uroboros/ytdlp/testing`'s fake
binary, whose scenarios can answer per URL (`variants`). No test touches the network.

## PWA and push

The UI is an installable PWA with Web Push; `docs/push.md` is the design. The service worker is
`apps/web/src/sw/sw.ts` (vite-plugin-pwa `injectManifest`, typed by `tsconfig.sw.json` with the
WebWorker lib), registered in production builds only; dev serves a `/sw.js` that removes itself.
The manifest is static (`apps/web/public/manifest.webmanifest`). The icons are generated from
`assets/logos/uroboros-transparent.svg` by `mise run icons` and committed; never edit the PNGs by
hand. The SPA handler serves everything outside `assets/` with `no-store`. It 404s a missing file
under `/assets/` or a missing root file with an extension (`/sw.js`); every other path, dotted or
not (`/library/@john.doe`), is a client route and gets `index.html`. The service worker's
navigation fallback has no extension rule, so dotted deep links work offline too.

Every response carries Hono's secure headers and a CSP (`apps/server/src/api/security.ts`): the
SPA's allows scripts from its own origin only, so `index.html` has no inline script (the
pre-paint theme script is `public/theme-init.js`), and `/api/docs` has its own, serving the
pinned `swagger-ui-dist` from the bundle rather than a CDN. `/api/*` refuses bodies over
`UROBOROS_BODY_LIMIT_BYTES` (64 KiB) with `payload_too_large`.

Sending lives in `apps/server/src/push/` (payload builder, allowlist, sender, `Pusher`), so the
`notify` queue's consumer can reuse it; a feature that notifies enqueues there rather than sending
from a request. No test may reach a real push service: use `apps/server/test/pushStub.ts`. Devices
belong to the signed-in user, `currentPrincipal(c)` (`apps/server/src/api/principal.ts`). The server reads `UROBOROS_PUBLIC_BASE_URL` (push is on only when it is
https), `UROBOROS_PUSH_SUBJECT`, `UROBOROS_VAPID_PUBLIC_KEY` with `UROBOROS_VAPID_PRIVATE_KEY`
(both or neither; without them the first replica generates a pair into `vapid_keys`),
`UROBOROS_PUSH_ALLOWED_HOSTS` and `UROBOROS_PUSH_MAX_DEVICES` (10). A new variable goes into
`config.ts`, `compose.yaml`, `.env.example` and README's Configuration table together
(`apps/server/src/envExample.test.ts` fails on a variable the code or compose reads that `.env.example`
lacks, or one it lists that nothing reads).

## Principles

**Ratchets only tighten.** Never raise a cap, and never add an exception entry to get a red gate
through. Bring the code under the cap instead: split the file, extract a function, or move code to
a sibling module. When a frozen number in `tools/ratchet/frozen.json` improves, lower it in the
same commit, because slack fails the gate too. Cognitive complexity is measured by sonarjs with
limits of 25 per function and a sum of 200 per file; files stop at 1000 lines. Details are in
`docs/ratchets.md`.

**Wire types live only in the contract.** Every shape that crosses HTTP (bodies, errors and
everything they contain) is a zod schema in `packages/contract`. The server's routes use those
schemas for validation and OpenAPI, and the web client parses every response with them; neither
side declares an API JSON shape of its own. Errors are `ApiErrorBody` (`{ code, message }`), with
`code` an `ApiErrorCode` and its status in `apiErrorStatus`. Branch on contract enums
exhaustively so a new variant breaks `tsc`. After a contract change, run `mise run gen` and commit
`api/openapi.json`; never hand-edit it.

**Entrypoints have no import-time side effects.** A module that does work when imported cannot be
tested or bundled safely. Each process starts from a two-line wrapper in `apps/server/src/bin/`
that calls an exported `main()` and sets `process.exitCode`; everything else only exports.

**Pins move together.** node and pnpm are each pinned in several files (mise, `package.json`'s
`engines`, `packageManager` and `devEngines`, the Dockerfile ARGs), and the 3-day supply-chain
soak is set in both `.renovaterc.json5` and `pnpm-workspace.yaml`. `ratchet:pins` checks they
agree. Change every copy in one commit, and never lower the soak. Dependencies are pinned
exactly. After editing `[tools]`, run `mise lock` for every platform. Container images are
pinned by exact tag and digest; the third-party ones only in `compose.yaml` (Postgres, RustFS, Caddy)
and `compose/smart-search.yaml` (Postgres with pgvector), which the test setup (`apps/server/test/composeImage.ts`), CI and the smoke test
read through `scripts/image/compose-image.sh`, so Renovate's one bump moves them all.

**Task bodies are POSIX.** They run under `sh` (dash on Debian runners): no `[[ ]]`, no
`<(...)`, no `pipefail`. Anything longer belongs in a script under `scripts/`.

**Migrations stay compatible with the previous release (from the first release on).** Migrations are applied by the first new
replica to start, while replicas from the previous release are still serving, and a rollback runs old code on the new schema, so
every migration must work with the code of the release before it. Change a schema in steps across releases:
expand (add the nullable column, the new table), migrate (code writes both, backfill), then
contract (drop the old shape) only once no running release reads it. Never rename or drop in the
same release that stops using something. Each file runs inside one transaction, so statements
that cannot run in a transaction, such as `CREATE INDEX CONCURRENTLY`, are not supported: use a
plain `CREATE INDEX` while the table is small, and add runner support before the first table
large enough to need one.

**Schema changes are new migrations.** Since 0.1.0 the schema is never edited in place:
`migrations/20261122000000_schema.sql` is the released baseline, and every change is a new file
named `<YYYYMMDDHHMMSS>_<logical_name>.sql` (a real UTC creation datetime plus a descriptive
snake_case name, never sequential numbers), created with `mise run migration:new <name>`. A
migration is never edited once committed; fix it with another.

**yt-dlp is the only downloader.** Never youtube-dl, youtube-dlc or another fork, and no
downloader setting or fallback. Only the job consumers spawn yt-dlp and ffmpeg (never a request
handler); the HTTP side only checks profiles against `@uroboros/ytdlp/flags`. The image pins yt-dlp with hashes in `scripts/image/requirements.txt`, and the smoke test
fails if any other downloader is on the image. Its ffmpeg is yt-dlp's GPL build, taken
from the mirror image `ghcr.io/aaldebs99/ffmpeg-ytdlp` (built in the upstream-builder repo and
public), pinned by tag and digest in the Dockerfile's `ffmpeg` stage and bumped by Renovate (`.renovaterc.json5`). Pulling it needs no
login, so neither the `docker:*` tasks nor CI log in for it. The image ships the licences and notices under
`/usr/share/licenses/ffmpeg/`; the source stays in the mirror (`/usr/src/ffmpeg-ytdlp/`), and
`THIRD_PARTY.md` says what that means for distributing the image. Do not swap the build without
updating both. Playback sessions transcode with a second ffmpeg, jellyfin-ffmpeg (its Debian
package, pinned by release tag and sha256, installed under `/usr/lib/jellyfin-ffmpeg/` and kept off
PATH; `docs/transcoding.md`), which brings the NVENC and VA-API encoders and its own VA-API drivers;
downloads never use it.

**RustFS is the S3 server** for local stacks and tests, never MinIO.

**Superpowers files stay local.** `.superpowers/` and `docs/superpowers/` are gitignored and never
committed; do not `git add` anything under them.

## GitHub and releases

The repository lives at https://github.com/aaldebs99/Uroboros, which is public, and so is every
branch the moment it is pushed. It moved there from a private forge in December 2026. That forge's
domain never appears in the repository, commit messages and pull requests included: say "the forge".
Pull request numbers in commits up to 0.2.8 are the old forge's and mean nothing on GitHub.

The workflows run on GitHub's standard hosted runners, start from `permissions: {}` and give each job
only what it needs. Every CI step is `run: mise run <task>`; the `CI` job and the PR title check are
the required status checks. Pull requests are only ever squash-merged, with the PR title as the
commit's subject, which is why it must be a conventional commit (`pr-title.yml`). release-please
depends on the squash: it reads commits newest first and stops at the last release, so a merge
commit's older branch commits would be left out.

Releases are proposed, not pushed. On every push to main, `release-please.yml` works out the next
version from the commits since the last release's tag and keeps one `chore(main): release X.Y.Z` PR up
to date: it stamps the version into both `package.json` files, `api/openapi.json` and
`.release-please-manifest.json`, and adds the CHANGELOG section. Merging the PR tags main and
publishes the release. The release event triggers `release.yml`, which builds the image, runs
`scripts/image/smoke-test.sh` against it, and only then pushes `:X.Y.Z`, `:X.Y` and `:latest` to the
public `ghcr.io/aaldebs99/uroboros`. Every push to main also publishes `:main`, without the smoke
test. Only feat, fix, perf, revert, deps and breaking commits cut a release, so tooling changes belong
under ci, chore or build. The other types are hidden from the changelog, because release-please cuts
a release for any type it shows.

Renovate is the hosted GitHub app, with its rules in `.renovaterc.json5`. An update of what ships is
`deps`, whatever its size, and cuts a patch release; what only builds, tests or lints is `chore` or
`ci`, and the image's bundled tools are `build(image)`.

The one Actions secret is `RELEASE_PLEASE_TOKEN`: a fine-grained personal access token for this
repository with Contents, Pull requests and Issues read and write, so that release PRs and releases
trigger workflows (what a workflow's own token creates triggers none). `release.yml` pushes with its
own token, to which the `uroboros` package's settings give the Write role (Manage Actions access).
