# REFERENCE.md

Map of the source tree and its boundaries. Each directory's `index.ts` doc comment is the authoritative per-file description; this is the overview.

## Runtime flow

`src/index.tsx` (the `hlidskjalf` bin) loads persisted config (`config/`), folds in argv (`cli.ts` → `Options`), sets the theme, enters the alternate screen, and renders `App`. `app.tsx` creates the store, bridges it into React through a frame scheduler (`ui/frame.ts`, at most one wake per 100 ms), owns selection and key handling, and renders `views/`. The store discovers workspaces (`workspaces.ts`), spawns `pnpm --filter <name> run dev` per workspace in its own process tree (a process group on POSIX, `taskkill /T` on Windows), parses each output line into status, URL and logs, and publishes immutable dashboard rows plus a read-only view of each process's log ring. The dashboard subscribes to the rows; the log panel subscribes separately to the selected ring's revision. A frame in which neither changed, such as one woken only by output from an unselected process, renders nothing.

## Entry points

| File | Role |
| --- | --- |
| `src/index.tsx` | CLI bin (`dist/index.js`). React and Ink are bundled in so the bin is hermetic (`tsdown.config.ts`). |
| `src/config/public.ts` | Public library entry (`dist/config.js`): `defineConfig`, `Config`. React-free. |

## Modules

| Path | Owns |
| --- | --- |
| `cli.ts` | Argv parsing and precedence (flags → config file → `package.json` key → defaults). Returns options plus scrubbed warnings. |
| `config/` | `hlidskjalf.config.{ts,js,mjs}` and `package.json` `hlidskjalf` key loading and validation. |
| `types.ts` | Cross-layer domain types: `Workspace`, `WorkspaceProcess`, `Status`, `Options`, `SortOrder`. |
| `workspaces.ts` | Discovery under `packages/`, `apps/`, `services/`; name validation; filter parsing (`name...` for transitive deps); dependency sort. |
| `watcher.ts` | Debounced, three-layer non-recursive `fs.watch` tree that triggers re-discovery. |
| `store/` | The process supervisor. See below. |
| `logs/` | Line parsing (status/URL detection, ANSI stripping, sanitizing), the fixed-capacity scrollback ring (`ring.ts`), viewport maths, stable row keys, log search (query matching, highlight runs and the incremental match index in `search.ts`). |
| `platform/` | OS differences in launching and killing process trees: `cmd.exe` invocation of `.cmd` shims and `taskkill /T` on Windows, process groups and negative-pid signals on POSIX, suspend support. |
| `metrics/` | Per-core CPU and RSS sampling: `/proc` walk on Linux, `ps` on macOS, one long-lived PowerShell session reading `Win32_Process` on Windows (`windows.ts`); pure parsers plus the poll loop (`createMeter`). |
| `ports/` | Port conflict detection: the port a workspace declares (`dev` script flags, dotenv `PORT`), a loopback connect probe, and listener lookup (`/proc` on Linux, `lsof` on macOS, `netstat` and `tasklist` on Windows; the one per-OS seam in `owner.ts`). |
| `health/` | HTTP reachability probe and the heartbeat sweep that flips quiet-but-unreachable servers to `idle` and back. |
| `layout.ts` | Pure column-width maths for the dashboard. |
| `utilities.ts` | Domain-free primitives (`clamp`, `clampIndex`, `truncate`, `isPlainObject`). |
| `timers.ts` | Unref'd timer primitives: `createUnrefTimer`, `clearTimer`, `every`. |
| `ui/` | Themes and status glyphs, value formatters, terminal escapes (OSC 8 links, alternate screen), the shared spinner clock, the frame scheduler that paces renders. No Ink/React. |
| `hooks/` | Ink-bound React hooks: log scroll, log search (`n`/`N` over the selected log's matches), terminal size, the frame scheduler context, spinner frame, raw-mode support. |
| `views/primitives/` | `Cell`, `Panel`, `Spinner`, `StatusGlyph`. |
| `views/chrome/` | `Header`, `Help`, `Loading`. |
| `views/dashboard/` | Process table (`process.tsx`), log panel (`log-panel.tsx` subscribes to the selected ring, `log.tsx` draws it), and the composed `Dashboard`. |

## Store

`createStore(options)` builds one mutable `StoreContext` and returns a `Store` whose methods delegate to concern modules taking `ctx` first.

| Module | Concern |
| --- | --- |
| `types.ts` | `Store` (public surface), `StoreContext`, per-workspace `WorkspaceEntry`. |
| `lifecycle.ts` | `start` (discover, register, spawn, arm heartbeat, meter and watcher), `shutdown`, `killAllSync` exit backstop. |
| `spawn.ts` | Child spawn, stdio wiring, line → status pipeline, startup timeout, crash restart with exponential backoff. |
| `control.ts` | User actions: stop, restart, pause/resume (`SIGSTOP`/`SIGCONT`), kill, start anyway, clear logs. |
| `preflight.ts` | Port check before a spawn: resolve the port (config, declared, last seen), hold in `conflict` while it's taken, name the holder, retry until it frees. |
| `reconcile.ts` | Add, remove and update workspaces as the watcher rediscovers them. |
| `status.ts` | `setStatus` and dependent notification when a package errors. |
| `snapshot.ts` | Row snapshot rebuild with per-row reuse, `getLog`, `subscribe`, `markChanged` (a row changed) vs `markLogChanged` (only a log did). |
| `children.ts` | Liveness check, process-tree kill (async and the synchronous exit backstop), `SIGTERM` → `SIGKILL` escalation. |
| `entry.ts` | Entry creation, timer clearing, teardown bookkeeping, `withEntry`/`note` helpers. |
| `lines.ts` | Byte-stream → line reassembly with a bounded buffer. |
| `discovery.ts` | Filtered discovery and display sort for the context. |
| `env.ts` | Environment allowlist for spawned children. |
| `constants.ts` | Timeouts, retry limits, buffer and line caps. |

## Status model

`Status` values are `pending` → `building` → `watching` or `ready`. The other states are `error` (a log line or an exhausted restart budget), `timeout` (no ready or watching state within `STARTUP_TIMEOUT_MS`), `idle` (heartbeat found the server quiet and its URL unreachable; a process without a URL never goes idle), `paused`, `stopped`, and `conflict` (not started yet because something else holds its port; retried every `PORT_RETRY_MS`). An error set by a log line clears on a good status line, or on ordinary output arriving `ERROR_RECOVERY_MS` after the last error line.

## Tooling

| Command | Runs |
| --- | --- |
| `pnpm lint` / `lint:fix` / `format` | Biome check / check with writes / format. |
| `pnpm typecheck` | `tsc --noEmit` (TypeScript 7) over `src`, `__tests__`, `__benchmarks__`. |
| `pnpm test` / `test:coverage` | Vitest 5 (`vmThreads`, shuffled); `test:coverage` enforces the coverage thresholds, and CI runs it. |
| `pnpm test:e2e` | The built bin in a real pty (`@lydell/node-pty`, mirrored in `@xterm/headless`) against fixture repos of fake dev servers: rendering, layout, keys, signals, child cleanup (`__e2e__/`, `vitest.e2e.config.ts`). Run `pnpm build` first. |
| `pnpm build` / `dev` | tsdown build / watch build into `dist/`. |
| `pnpm bench [suite…]` | `tinybench` suites from `__benchmarks__/`. |
| `pnpm soak [scenario…]` | End-to-end soak of the built bin against fake noisy workspaces in a pty: RSS, heap, CPU, event-loop delay, terminal bytes (`__benchmarks__/soak/`). Run `pnpm build` first. |

Toolchain: pnpm 12 (`packageManager`), Node ≥ 22.18 (`engines`), Node 24 for development (`.nvmrc`). CI (`.github/workflows/ci.yml`) runs lint, typecheck, test with coverage, build and the end-to-end suite on Node 22 and 24 for PRs into `main` and pushes to it, plus typecheck, test, build and the end-to-end suite on `windows-latest` (Node 24, ConPTY), and uploads the Node 24 coverage to Codecov. `ci-ok` is the single required check. `release.yml` publishes to npm with provenance when `package.json`'s version on `main` isn't on npm yet, then tags and creates a GitHub release from the matching `CHANGELOG.md` section.
