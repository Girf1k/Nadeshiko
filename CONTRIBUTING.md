# Contributing to Nadeshiko

Thanks for your interest in contributing to Nadeshiko! This guide will help you get the project running locally and explain how we work together.

## Prerequisites

- [Node.js 26.13+](https://nodejs.org/) (npm ships with it)
- [Docker](https://docs.docker.com/get-docker/) and Docker Compose

## Getting started

```bash
# Clone the repository
git clone https://github.com/Natsume-197/Nadeshiko.git
cd Nadeshiko

# Install dependencies for every workspace with a single install at the root
npm install

# Run the setup (creates .env files, starts Docker containers, runs migrations and seeds)
npm run setup
```

The setup script will:

1. Create `.env` files from `.env.example` for both backend and frontend.
2. Start PostgreSQL and Elasticsearch containers via Docker Compose.
3. Bootstrap the database, run migrations, and seed initial data.
4. Optionally download a seed database with sample content (requires a token from a project admin).
5. Optionally download and import all open-source dictionary and kanji sources (~70 MB, no token required) so word cards and `/kanji` pages work locally. You can also run this step on its own later with `npm run dictionary:setup --workspace backend`.

> Important: If you want to debug or develop any feature related to actual content, ask the Nadeshiko admins in the discord server for a token that can be used to download a backup of the dev table. This has to be provided during the setup script above. Otherwise, the database will be completely empty after setup.

Once setup is complete, start both servers:

```bash
npm run dev
```

Or run them individually:

```bash
npm run dev:backend    # API on http://localhost:5000
npm run dev:frontend   # App on http://localhost:3000
```

`npm run dev` serves each workspace package at a stable `https://<name>.localhost`
through a local reverse proxy ([portless](https://portless.sh)), so there is no
port to remember and no port to collide with. It asks for sudo once, to bind 443,
and Ctrl-C takes everything down together.

Worth it beyond taste: the frontend and backend stop sharing an origin, so their
cookies and local storage stop overwriting each other, and the AirPlay collision
below stops mattering.

```bash
npm run dev:ports
```

runs them on bare ports instead, for a machine where binding 443 is not on offer.
It does not fail fast: if one server dies the other keeps running, so watch the
output for a process that has dropped out.

On macOS, the AirPlay Receiver listens on port 5000 and the backend will fail to
bind. Either turn it off under System Settings → General → AirDrop & Handoff, or
set `PORT=5050` in `backend/.env` and point the frontend at it with
`NUXT_BACKEND_INTERNAL_URL=http://localhost:5050` in `frontend/.env`.

## Commands

From the repository root — these mirror the gates in
`.github/workflows/checks.yml`, so passing them locally means passing CI:

```bash
npm run lint          # Biome, redocly and locale parity across every workspace
npm run typecheck     # Backend, frontend, discord, SDK and seed worker
npm run test          # Backend, frontend, discord and SDK suites
npm run test:coverage # The same suites under coverage, gated (see below)
```

### Before you push

`npm install` installs a [lefthook](https://lefthook.dev) pre-push hook. On `git push` it runs, in parallel, the checks that fail CI most often, and only for packages included in the push:

- `biome check` on the pushed files (`biome check .` when `biome.jsonc` itself changes)
- `npm run typecheck` for each touched workspace, the same commands as [`.github/workflows/checks.yml`](.github/workflows/checks.yml)
- `npm run lint` in the frontend when the push includes the frontend, packages, or the root manifests (`lint:i18n` and `lint:auto-imports`, the same script CI runs)
- the codegen drift check when the push includes the backend, the SDK, or the root manifests: regenerate, then fail if the generated trees differ from the commit
- a warning (never a failure) when the push changes how a derived dataset is built without bumping its version in `backend/app/services/derivedData/registry.ts`; see [Derived data](DEPLOYMENT.md#derived-data-datasync)

A push that only touches the frontend does not typecheck the backend or regenerate the SDK. Codegen runs `generate:auth-spec`, which needs the local Postgres from `npm run setup`.

`git push --no-verify` skips the hook. `./scripts/pre-push` runs the same checks against the whole tree.

### Coverage

CI runs the backend, frontend and discord suites under `--coverage` and fails
when a workspace drops below the thresholds in its `vitest.config.ts`. Each
config sets an explicit `include`, so a file no test imports counts as
uncovered instead of disappearing from the denominator. The SDK is not covered:
it is generated client code.

Backend and frontend thresholds are one point under the integer of the coverage
measured on `main` (`floor(measured) - 1`). Discord thresholds were not changed.

| Gate | Lines | Functions | Branches | Statements |
| --- | --- | --- | --- | --- |
| Backend measured | 90.05% | 89.24% | 80.16% | 88.06% |
| Backend threshold | 89 | 88 | 79 | 87 |
| Frontend measured | 76.33% | 68.5% | 67.19% | 74.92% |
| Frontend threshold | 75 | 67 | 66 | 73 |
| Frontend `{app,server,shared}/**/*.ts` measured | 84.82% | 83.36% | 78.09% | 83.95% |
| Frontend `{app,server,shared}/**/*.ts` threshold | 83 | 82 | 77 | 82 |

The frontend has two gates. Vue files are about 71% covered by line, and the
TypeScript glob is about 85%. The TypeScript gate stands on its own so a drop
in that layer is not hidden by the component volume. The gate is the workspace
total for that group, not per file.

`coverage.thresholds.autoUpdate` is `ratchetCoverageThreshold` from
`scripts/coverageThresholds.mjs`, unless `CI` is set, in which case it is
`false`. Vitest calls the function only when a full local run measures above
the committed threshold. The function returns
`max(previous, floor(measured) - 1)`, so the number moves up to one point under
the new measurement and never moves down. When that raises a number, Vitest
rewrites the workspace `vitest.config.ts`. Commit that file in the same pull
request. The person who improved the coverage does this locally, before pushing,
by running `npm run test:coverage --workspace backend` or `--workspace frontend`.
CI sets `CI`, so a pull request run does not rewrite the config. If coverage
falls below the threshold, the run fails and the committed number stays put.

`npm run test:coverage --workspace <name>` writes an HTML report to
`<workspace>/coverage/index.html`, which is how you find the uncovered lines.
The directory is gitignored.

### Component tests

`frontend/vitest.config.ts` loads `@vitejs/plugin-vue`, so a test can import an
SFC directly. The default environment stays `node` -- the ~1000 non-component
tests should not pay for a DOM they never touch -- so a component test opts in
with a docblock on line one:

```ts
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import BlogPagination from './BlogPagination.vue';
```

`app/components/blog/BlogPagination.test.ts` is the worked example: it stubs
`NuxtLink` as a plain anchor so `to` reads as `href`, and mocks `$t` to return
the key so a copy change never breaks a structural assertion.

Backend-specific (run from `backend/`):

```bash
npm run dev            # Start the API server in dev mode
npm run test           # Run tests
npm run typecheck      # Typecheck the app (this is what CI enforces)
npm run typecheck:tests # Typecheck the test tree too — see the note below
npm run generate:all   # Regenerate OpenAPI types, Zod schemas, and route types
npm run db:migrate     # Run pending migrations
npm run db:seed        # Re-run seeds
npm run db:rollback    # Rollback last migration
npm run es:reindex     # Reindex Elasticsearch
```

`npm run typecheck` covers the app (`typecheck:app`) *and* the test tree
(`typecheck:tests`), and CI runs it. Keep it that way: for a long time the test
tree was excluded, and the gap let real breakage through — a helper calling an
unimported symbol, a `spyOn` left over from the bun-to-vitest migration, and
fixtures built against shapes the DTOs had since renamed. None of it failed a
test; it was simply invisible.

Frontend-specific (run from `frontend/`):

```bash
npm run dev            # Start the Nuxt dev server
npm run build          # Build for production
```

## Keeping the local Elasticsearch image current

The Elasticsearch container is built locally from `backend/docker/Dockerfile.elasticsearch`
(the stock image plus the ICU and Sudachi analysis plugins). Docker never rebuilds
a locally built image on its own, so when someone bumps the pinned version your
machine keeps running the old one until you rebuild it yourself — a stack can sit
several versions behind without any visible symptom.

`npm run setup` now compares the version baked into your image against the one
the Dockerfile pins and tells you when they have drifted. To rebuild:

```bash
cd backend
docker compose build elasticsearch
docker compose up -d elasticsearch
```

**Across a major version you also have to discard the data volume.** Elasticsearch
refuses to open a data directory written by an older major (it asks you to upgrade
through the intervening version first), so the container will just fail to start.
The local index is derived data — Postgres is the source of truth — so throwing it
away is safe:

```bash
cd backend
docker compose down elasticsearch
docker volume rm backend_nadeshiko_elasticsearch_data
docker compose up -d elasticsearch
npm run es:reindex
```

If Elasticsearch fails to start for some other reason, `npm run setup` prints the
tail of the container log rather than just timing out.

## Project structure

This is an npm workspaces monorepo: one `npm install` at the root installs
every package, and the packages reference each other directly rather than
through published versions.

```
backend/               Node + Express + TypeScript API
  bin/                 CLI scripts (setup, db, es)
  app/                 Application code (controllers, services, entities)
  db/                  Migrations and seeds
  docs/openapi/        OpenAPI schema definitions
  generated/           Auto-generated types (do not edit)

frontend/              Nuxt 4 + Vue 3 app
  app/                 Pages, components, composables
  i18n/                Translations (en, es, ja, zh-CN, id, pt-BR, ru)

discord/               Discord bot

packages/
  nadeshiko-sdk/       TypeScript SDK, generated from the OpenAPI spec.
                       Consumed by frontend and discord as a workspace
                       dependency; published to npm on release.

```

Infrastructure services, including the contributor seed Worker, live in
`BrigadaSOS/brigadasos-infra`.

### Changing the API

The SDK is generated, so a contract change is one commit rather than a
publish-and-bump cycle:

```bash
# after editing backend/docs/openapi/**
npm run generate:api --workspace backend   # server types, route auth, proxy allowlist
npm run generate:auth-spec --workspace backend # SDK-only bundle, including auth routes
npm run sdk:codegen                        # packages/nadeshiko-sdk
```

Commit the regenerated `generated/` directories with your change — CI fails if
they are stale, and never hand-edit generated files.

### Where the published SDK comes from

`packages/nadeshiko-sdk` is what the frontend and the bot import. The npm
package that external users install is built separately by
[nadeshiko-sdk-ts](https://github.com/Natsume-197/nadeshiko-sdk-ts), which
regenerates from the released OpenAPI spec when a production release dispatches
it.

Both therefore carry a copy of the generator and the hand-written helpers
(`src/paginate.ts`, `src/retry.ts`). A change to those files only reaches
internal consumers until the same change is made in the SDK repo, so anything
that must reach npm users needs applying in both places. Consolidating the two
copies is a known follow-up.

## Changelog

`/changelog` is a page readers visit, not a commit log. It lives in
`frontend/content/en/changelog.md` and is linked from the version in the footer.

Write the entry as part of the change that ships it, under `## Unreleased`, not
at release time from the git history. The hard part of an entry is naming what a
person actually saw, and that is exactly what evaporates: three weeks later a
commit reads "apply exclusions globally" and nobody can recover from it that a
`-word` search was still returning lines that matched the translation. Cutting a
release is then a rename: `## Unreleased` becomes `## x.y.z (YYYY-MM-DD)`.

The shape is one sentence, place first and in bold, taken from the site's own
vocabulary (Search, Sentence, Media, Anki, Account, Settings, Discord bot, API):

```markdown
### Fixes

- **Search**: a word you exclude with a leading dash is now excluded from every
  language a sentence is matched in.
```

Fixes go under `### Fixes`, new things under `### Highlights`. What does not go
on the page: anything still behind a lab or a flag, work with no surface a reader
could have noticed (refactors, CI, dependency bumps), and vague filler like
"various improvements". If it cannot be named, leave it out and the page stays
short, which is fine.

## Reporting issues

Open an issue on [GitHub](https://github.com/Natsume-197/Nadeshiko/issues). For questions, feature ideas, or general discussion, join the [Nadeshiko Discord](https://discord.gg/KBeDmTUKZX).

If you see a bug and want to provide a fix for it, you are free to just open a pull request directly. But for features or improvements, we encourage to first add an Issue or ask in the Discord server so we can align on the solution before working on any code changes.

## Submitting changes

1. Fork the repository and create a branch from `main`.
2. Make your changes and make sure `npm run lint`, `npm run typecheck` and
   `npm run test` pass from the repository root. The pre-push hook runs Biome,
   typecheck, the frontend lint script, and the codegen drift check for the
   packages in the push. `git push --no-verify` skips it. `./scripts/pre-push`
   runs those checks on demand.
3. Open a pull request against `main` with a clear description of what you changed and why.
