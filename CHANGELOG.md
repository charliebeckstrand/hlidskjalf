# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.1]

0.5.1 names the program holding a port on Windows, keeps the good colours of a custom theme
with one bad key, and trims the package.

### Added

- **Port conflicts name the holder on Windows.** A workspace waiting in `conflict` now shows
  which program holds its port, such as `:3000 in use by node.exe (pid 4123)`, as it already
  did on Linux and macOS.

### Changed

- **A custom theme with one bad colour keeps the rest.** An unknown key or a non-hex value is
  now ignored on its own, with a warning naming the key, instead of the whole theme falling
  back to `bifrost`.

### Fixed

- The package no longer ships an empty `dist/index.d.ts` for the bin.
- The README now says pnpm is required.

## [0.5.0]

0.5.0 catches port conflicts before a dev server crashes on them, runs on Windows, searches
logs, takes your own theme colours, installs at about 0.5 MB instead of 25 MB, and uses
noticeably less CPU and memory while logs stream.

### Highlights

- **Port-conflict detection** — a workspace whose port is taken waits in a `conflict` status,
  shows who holds the port (on Linux and macOS), and starts by itself once the port frees.
- **Windows support** — hlidskjalf now runs on Windows as well as Linux and macOS.
- **Log search** — `/` highlights matches in the selected workspace's logs; `n` and `N` step
  through them.
- **Custom themes** — `theme` accepts your own hex colours, and `vanaheim` (`bloom`) joins
  the presets.
- **A much smaller install** — React and Ink are no longer installed alongside the bin that
  already bundles them, so an install drops from about 40 packages (25 MB) to one (0.5 MB).
- **Faster rendering** — with six busy dev servers, CPU drops by about 40% and memory by
  about 30 MB.

### Upgrading from 0.4

Most setups need no changes. Check these if they apply to you:

- **`loadConfig` is gone from the package's exports.** It was the bin's internal loader and
  was never documented. A config file that imports only `defineConfig` (or the `Config`
  and new `ThemeOptions` types) is unaffected.
- **The `yggdrasil` theme and its `earth` alias are removed.** A config or `--theme` that
  still names them warns and falls back to `bifrost`; switch to `vanaheim` (`bloom`), another
  preset, or a custom theme.
- **Theme colours shifted.** `niflheim` moved from cyan to a glacial blue, and workspace URLs
  now take each theme's accent instead of a near-white tint. To keep the old look, set
  `theme` to an object with the colours you want (see
  [Custom theme](https://github.com/charliebeckstrand/hlidskjalf#custom-theme)).
- **A workspace whose port is taken no longer starts.** It waits in `conflict` until the port
  frees. Press `f` to start it once anyway; if it then fails to bind, its restart checks the
  port again and it goes back to `conflict`. Set `ports: { web: false }` to skip the check
  for a workspace (`web` here).
- **Workspaces without a URL never go `idle`.** A package's watch build stays `watching`
  through long silences. Workspaces with a URL still go `idle` when it stops answering.
- **React and Ink are no longer installed with hlidskjalf.** If something in your repo
  imported them without declaring them (only possible with hoisted `node_modules`), add
  them to its own dependencies.

### Added

- **Custom themes** — set `theme` in the config to your own hex colours for `accent`, `url`
  and the status colours (`success`, `warning`, `error`, `pending`). Any colour left out keeps
  its default.
- **`vanaheim` theme** (alias `bloom`) — blossom pinks.
- **Log search** — press `/` and type to highlight matches in the selected workspace's logs.
  Enter keeps the search and jumps to the newest match; `n` and `N` move to the next and
  previous match, and Esc clears it. Matching ignores case unless the query has a capital
  letter. A search stays cheap under heavy output, because each new line is checked once.
- **Port conflicts are caught before an app starts** — if something already listens on a
  workspace's port, the workspace waits in a new `conflict` status instead of crashing into
  the restart loop. The dashboard shows who holds the port, and the workspace starts by
  itself once the port is free. Press `f` to start it anyway. The port comes from the new
  `ports` config key, the `dev` script (`--port`, `-p`, `PORT=`), the workspace's `.env`
  files, or the port it used earlier in the session.
- **Windows support** — hlidskjalf runs on Windows (Windows Terminal or another terminal with
  VT support). Dev processes run through `cmd.exe` in their own process tree and are stopped
  with `taskkill /T /F`, CPU and memory come from one long-lived PowerShell process, and
  pause (`p`) is unavailable because Windows has no `SIGSTOP`. CI now runs the tests, the
  build and the real-terminal suite on `windows-latest`. See
  [Platforms](https://github.com/charliebeckstrand/hlidskjalf#platforms).

### Changed

- **Quiet packages stay `watching`** — a workspace without a URL, such as a package's watch
  build, is no longer marked `idle` after five minutes of silence, since there is nothing to
  check and silence is normal for it. Workspaces with a URL still go `idle` only when the URL
  stops answering.
- **Installs only itself** — React and Ink are bundled into the bin, but they were also
  listed as dependencies, so installing hlidskjalf pulled in about 40 packages (25 MB) that
  nothing loaded. They're now build-time only, which brings an install down to about 0.5 MB.
- **Less CPU and memory while logs stream** — the bundled terminal renderer now uses a newer
  ANSI styling library that skips redundant work for every character on screen. With six busy
  dev servers, CPU drops by about 40% and memory by about 30 MB.
- **`niflheim` looks like ice** — its accent moved from cyan to a glacial blue, so it no longer
  reads as a faint variant of the default theme.
- **Workspace URLs take the theme's colour** — they were drawn in a near-white tint that
  barely differed between themes; they now use each theme's accent so they stand out.

### Removed

- **`yggdrasil` theme and its `earth` alias** — replaced by `vanaheim`. A config that still
  names them falls back to `bifrost` with a warning.
- **`loadConfig` is no longer exported from the package** — it was the bin's internal config
  loader and was never documented. The package now exports only `defineConfig` and the
  `Config` type.

### Fixed

- **Keys typed quickly are no longer lost** — keys that arrived together, from a held key, a
  fast double tap or a laggy SSH link, were read as one input that matched no shortcut, so
  all of them were ignored. Each key now takes effect in order.
- **Symlinked workspace folders are found** — a folder under `packages/`, `apps/` or
  `services/` that is a symlink was skipped, and its `package.json` was never watched, even
  when it pointed inside the repo. Symlinks are now followed; one that points outside the
  repo is still ignored.

## [0.4.7]

### Changed

- **Far less CPU and memory with busy dev servers** — the dashboard used to re-render on every
  output line from every process, visible or not, and each render redrew the whole screen.
  Renders are now paced to at most 10 a second and happen only when something on screen
  changed. Output from processes you aren't viewing no longer costs a render at all.
- **About 40% less terminal output** — only the screen lines that changed are rewritten each
  frame, so the terminal emulator has less to parse while a log tails.
- **Log lines are stored up to 2,048 characters** — the panel truncates each line to the
  terminal's width, so longer lines only cost memory. Status and URL detection still read
  the first 8 KB.
- **Steady 1,000-line scrollback** — each process's log is now a fixed-capacity ring buffer.
  The old array grew to 1,000 lines, then dropped back to 500, so the reachable history
  see-sawed. A scrolled-up log view stays on the same lines while new output arrives, even
  once the buffer is full.

### Fixed

- **React runs its production build** — the bin bundles React but never set `NODE_ENV`, so
  every render ran React's development build, and `react/jsx-runtime` was resolved from
  `node_modules` instead of bundled. The bin now inlines `NODE_ENV=production` and bundles
  the JSX runtime, which cuts CPU under heavy log output and shrinks the bin from 689 KB
  to 419 KB.
- **Log panel spacing** — the panel's box was one row shorter than its contents, so the
  blank row under the "Logs" label was squeezed out and the panel stopped a row short of the
  space the layout set aside for it.

## [0.4.6]

### Changed

- **Ink 8 and React 19.3** — the renderer moves from Ink 7 to Ink 8, with React 19.3.1.

### Fixed

- **TypeScript types found by every resolver** — the config types were declared only under
  `exports`, so legacy module resolution and package-health tools reported the package as
  untyped. Top-level `types` and `main` fields now point at the same `dist/config` build.

## [0.4.5]

### Changed

- **Ink 7 and React 19** — the renderer moves from Ink 5 and React 18 to Ink 7 and React 19.
- **Node 22.18 or newer is required** — `engines` said `>=22`, but a `hlidskjalf.config.ts`
  is loaded through Node's type stripping, which is only on by default from 22.18.
- **An unknown `--order` value is reported, not silently replaced** — like an unknown
  `--theme`, it now prints a warning and falls back to the configured order (previously it
  forced `alphabetical`, overriding a configured `run`).
- **CPU is reported per core, like `top`** — the CPU column was a share of the whole
  machine, so a single-threaded dev server pegging its core read 12.5% on an eight-core
  machine and the red over-80% highlight could never trip. It now reads 100% per saturated
  core, and a tree busy across several cores can read past 100%.

### Fixed

- **Redirected stdin really no longer crashes the launch** — `hlidskjalf < /dev/null` (or
  any non-TTY stdin) still died with Ink's "Raw mode is not supported" error: Ink reports
  raw-mode support as `stdin.isTTY`, which is `undefined` rather than `false` there, and an
  undefined `isActive` enables the key handlers. Support is now compared explicitly, so the
  dashboard renders read-only as intended.
- **Building spinners share one timer** — every building workspace ran its own 80 ms
  spinner interval, each a separate re-render source during startup. All spinners now
  animate from one shared clock (in step), and the `ink-spinner` dependency is gone.
- **Metrics polling on Linux no longer reads every process on the machine** — each sample
  synchronously read `/proc/<pid>/stat` for every process on the host to find the
  workspace trees, stalling input and rendering on a busy workstation. It now walks down
  from each workspace's root through the kernel's per-thread `children` lists, reading only
  the processes it reports on, and falls back to the full scan only on kernels without them.
- **A workspace that stays broken stays red** — an error line put a process in `error`
  for only five seconds before a timer reverted it to its last good status, so a server
  with a persistent failure (a compile error, a missing module) flashed back to green
  "watching" and then red again each time the error was re-logged. Recovery now needs
  evidence: ordinary output arriving after a quiet spell since the last error line. A
  good status line (build success, ready, watching) still clears the error at once.
- **A crashed process stops showing its last CPU/memory reading** — metrics were cleared
  only for a stopped process, so one that crashed and was waiting on its restart kept
  displaying the numbers of a process that no longer existed.
- **A slow liveness probe can't change a different process** — the heartbeat's HTTP probe
  settles asynchronously and then updated the process by name; if the workspace had been
  removed and re-added meanwhile, the result landed on the new process.
- **Watch mode picks up a workspace's changed dependencies** — rediscovery only noticed
  workspaces appearing or disappearing, so editing an existing workspace's `workspace:`
  dependencies left its dependency warnings on the old graph while run order used the new
  one. Changed workspaces now adopt their new kind and dependencies (the running process is
  left alone).
- **Watch mode survives a directory swapped out in one step** — deleting and recreating
  `packages/` (or a workspace dir) faster than the watcher handled the event, as a branch
  switch does, left its watcher bound to the deleted directory, so new workspaces under it
  were never discovered. Neither existence nor the inode number can tell the two apart (the
  new directory often reuses the old inode), so a watcher is now re-armed whenever an event
  names its directory.
- **`--order=run` lists workspaces in real dependency order** — run order sorted by how
  many internal dependencies a workspace had, not by the graph, so an app could appear
  before a dependency with more dependencies of its own. It is now a topological order
  within each start tier (packages, then apps and services), ties broken by name.
- **Alphabetical order no longer depends on discovery order** — apps and services shared a
  sort bucket that compared as equal across kinds but by name within one, an inconsistent
  comparator that could list `c` before `a`. Packages, apps, and services now each sort
  by name, in that order.
- **Quitting no longer orphans a dev server that outlived its wrapper or its workspace** —
  shutdown and the exit backstop only signalled workspaces whose `pnpm` process was
  still running and still listed. A server whose wrapper had already exited (it keeps the
  stdio pipes open) or whose workspace had just been removed by a rediscovery was skipped,
  left running and holding its port. Every spawned process group is now tracked until its
  output closes, and quitting reaches all of them.
- **No duplicate or unowned dev servers from startup and crash-recovery races** — an app
  removed, re-added, or stopped while its package dependencies were still starting was
  spawned anyway (untracked, twice, or against the stop), and pressing restart during the
  fsevents rebuild that follows a SIGABRT crash left two servers running. Spawns now require
  a tracked workspace with no live process, and crash recovery stands down if anything else
  claimed the workspace in the meantime.

## [0.4.4]

### Security

- **Terminal escapes scrubbed from the CLI `--title` and `--theme` flags** — a
  repo's `dev` script controls argv when the operator runs `pnpm dev`, so these
  flags are as untrusted as a config-file value. The header title and the
  unknown-theme warning now route through the same sanitizer the config path
  already used, closing an escape-sequence injection from a hostile repo. The
  transitive `ws` dependency is pinned past GHSA-58qx-3vcg-4xpx — reachable only
  under Ink's devtools websocket, which the TUI never starts, but the override
  keeps `pnpm audit` clean.

### Fixed

- **An unrecognized CLI argument no longer crashes the launch** — a repo's `dev`
  script controls argv, and an extra flag or positional it appended made
  `parseArgs` throw a stack trace before the dashboard could start. Parsing is now
  non-strict: unknown arguments are ignored and the known flags still apply.
- **Startup no longer wedges when a package is paused or removed mid-launch** — the
  gate that holds apps until their package dependencies start waited on a fixed set
  of settled statuses. Pausing a package (which also cancels its startup timer, so it
  never times out) or a watch-mode rediscovery removing one left the gate unresolved
  forever, so the app tier never spawned and the metrics/liveness pollers — armed only
  after the gate — never started. The gate now waits only while a package is still
  starting, releasing on any other state.
- **Switching to a longer log keeps following** — leaving a scrolled-up process for one
  with more log lines opened it scrolled up instead of pinned to the newest line; the
  follow-mode reset now wins over the scroll-anchor adjustment on a process switch.
- **Metrics polling can't hang on a cyclic process tree** — the descendant walk
  now tracks visited PIDs, so a PID-reuse race that momentarily yields a cyclic
  parent→child map no longer loops forever and freezes the TUI. A PID reachable
  by two parents is counted once instead of double-counting its CPU and memory.
- **Memory reported correctly on 16K/64K-page kernels** — the `/proc` RSS
  conversion now resolves the real page size instead of assuming 4096 bytes,
  which under-reported memory 4×/16× on ARM64 Linux configured with large pages.
- **No false crash when a watched workspace is re-added** — child data/close/error
  handlers now bind to the child that produced them. Previously, when watch mode
  removed and re-added a workspace under the same name within the five-second
  SIGTERM grace window, the old child's delayed exit found the new entry, flipped
  the healthy replacement into a spurious crash with a backoff restart, and leaked
  the old child's teardown noise into the new instance's log.
- **Fatal startup failures exit non-zero** — a startup error or an empty workspace
  match now propagates a non-zero exit code instead of reporting success to the
  shell and CI.

### Changed

- **Kind column matches the Name column** — the `pkg` / `app` / `svc` value
  dropped its dimmer muted colour for the default foreground, matching the
  unselected Name cell.

## [0.4.3]

### Added

- **Pause / resume and force-kill controls** — press `p` to suspend the selected
  workspace with `SIGSTOP` (it stays alive and holds its port but consumes no CPU)
  and again to resume it with `SIGCONT`, restoring the status it held before
  pausing; a new `paused` status shows in amber. Press `x` to force-kill a
  wedged workspace with `SIGKILL` immediately — no graceful `SIGTERM` grace period
  and no restart. A paused process is woken before any stop/restart/kill so the
  signal lands promptly.

### Changed

- **Lighter redraws under heavy output** — the dashboard now skips re-rendering
  rows and the log panel whose content hasn't changed, so a flood of output from
  one workspace no longer repaints every other row.
- **Header status dot reads three states at a glance** — green when every
  workspace is up, green and hollow when some are up and some stopped, and amber
  when any is paused; hollow grey when nothing is running.
- **Consistent process-control log notes** — the stop, restart, kill, and pause
  messages now share one wording and each shows its signal, and a stop or kill
  appends a line when the child has actually exited, not just when requested.

### Fixed

- **Quitting with a paused workspace no longer hangs** — a suspended process is
  woken so it acts on the shutdown signal at once, instead of waiting out the
  five-second kill grace period.
- **Stopping a workspace no longer logs a phantom failure** — the dev runner's
  `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL` / "command failed with signal SIGTERM"
  complaint, emitted as it forwards the stop we sent, is dropped rather than
  shown as an error the user didn't cause.
- **Status glyphs sit on the baseline** — the half-circle and pause glyphs were
  pulled from an oversized fallback font that floated them above the text;
  indicators now stay within glyphs the primary font renders in line.

## [0.4.2]

### Changed

- **Boolean flags take a value** — disable file watching with `--watch=false` and
  metrics with `--metrics=false` (both also accept `=true`, and a bare `--watch` /
  `--metrics` still reads as `true`). Replaces the `--no-watch` / `--no-metrics`
  forms. The config forms (`watch: false`, `metrics: true`) are unchanged.

## [0.4.1]

### Added

- **Colour themes** — pick a palette with `--theme` or a `theme` key in the config.
  Four built-ins named for the realms of Norse cosmology: `bifrost` (default),
  `niflheim` (ice), `muspelheim` (fire), and `yggdrasil` (earth). Each realm also
  answers to an elemental alias — `ice`, `fire`, and `earth`.
  Status colours stay legible across every theme.

## [0.4.0]

### Changed

- **Ground-up internal rewrite** — the architecture was rebuilt around platform
  built-ins with no change to behaviour or features. The hand-rolled, event-emitter
  process runner, manual render coalescer, and the ref-juggling glue hook were
  replaced by a plain store bridged into React with `useSyncExternalStore`, with
  `useDeferredValue` bounding re-renders under a log flood. The `Meter` and
  `Heartbeat` classes became factory functions, and a set of single-purpose modules
  were consolidated (29 → 19 source files) behind shared UI primitives. The result
  is materially smaller and simpler while preserving every feature: metrics, watch
  rediscovery, idle probing, fsevents recovery, restart backoff, log scrolling,
  hyperlinks, the alternate screen, and the full config/flag surface.

### Fixed

- **Log scrolling no longer depends on a private Ink API** — `Home`/`End` are now
  detected from the key event Ink already delivers, rather than reaching into an
  internal event emitter.

## [0.3.7]

### Added

- **Renders on the alternate screen** — the dashboard now runs on the terminal's
  alternate screen buffer (the same one vim/htop/lazygit use), so its frames can
  never accumulate in the scrollback: re-renders repaint in place, and on quit the
  original screen and scrollback are restored exactly as they were before launch.
  This removes the duplicated-header copies that piled up in the scrollback when a
  frame outgrew the viewport.

### Changed

- **URL column shows the full address** — the column now reserves the width its
  longest URL needs before the name column claims any space, so a ready URL is
  shown in full and a long workspace name truncates instead of squeezing the URL
  off-screen. On a terminal too narrow for both, the URL is the one that shrinks
  (and is hidden once nothing's left), while the clickable target stays the
  complete address.
- **Resize reflows on settle** — a window drag fires a burst of `resize` events;
  the dashboard now waits for the size to settle (~120 ms) before reflowing, so it
  repaints once against the final size rather than thrashing through intermediate
  widths where a row could briefly wrap and malform the frame.

### Fixed

- **URL column truncated even with room to spare** — the dashboard's outer
  `overflow: hidden` made Ink slice every line through a tokenizer that miscounts
  OSC 8 hyperlinks (counting the hidden link target as visible width), cutting the
  visible URL to a stray fragment regardless of how much space the column had. The
  clip is gone (the alternate screen makes it unnecessary), so URLs render in full.

### Internal

- **Alternate-screen lifecycle extracted** — the enter/restore escape sequences
  and the abrupt-exit safety net live in a small `src/terminal.ts` helper, kept
  pure so the behavior is unit-tested without a live TTY.

## [0.3.6]

### Fixed

- **Broken URL links and a terminal bell on every repaint** — the URL column's
  OSC 8 hyperlinks were terminated with ST (`ESC \`), but Ink's renderer only
  recognizes the BEL (`\x07`) form: it mis-tokenized the links, dropped the
  visible label on narrow columns, and stranded the bell byte it emits outside a
  valid escape, ringing the terminal on every re-render (e.g. each time the
  selection moved). Links are now BEL-terminated so they round-trip intact and
  silently.
- **Terminal chime when selecting a process** — a bare control byte such as BEL
  (`\x07`) in a process's own log output survived display sanitization and rang
  the terminal bell when that process's log panel rendered. Sanitization now
  strips bare C0/DEL control bytes (keeping tabs and SGR colour codes).

## [0.3.5]

### Changed

- **More accurate `--metrics`** — CPU is now derived from per-PID cumulative
  CPU-time deltas between samples instead of an aggregate tree total (and the
  non-Linux path now diffs `ps` cumulative CPU time rather than its
  lifetime-average `%CPU`). A process that spawns a heavy compile child during
  startup no longer dumps that child's since-birth CPU into a single interval,
  which removes the brief >100% spike that decayed to 0% on launch.
- **Event-driven metrics sampling** — a fresh CPU/memory sample is pulled on
  status changes (start, restart, build, idle) rather than only on the periodic
  poll, so usage updates promptly. Samples are spaced at least 1s apart to keep
  the readings accurate, and the 3s periodic poll remains as a fallback.

### Fixed

- **Layout frozen at the startup terminal size** — the dashboard read the
  terminal width/height only on first paint, so resizing the window left the
  name/kind/status/URL columns and the log viewport sized for the old
  dimensions (truncated or overflowing). The views now subscribe to terminal
  `resize` events and reflow the columns and log panel to the new size. The
  name column is also clamped to the available width so a long workspace name
  on a narrow terminal can't push the kind/status columns off-screen.
- **Truncated URL opened the wrong address** — the dashboard's URL column is
  rendered as an OSC 8 hyperlink whose target is the full URL, so clicking it
  opens the complete address even when the column only shows a shortened
  segment (previously the terminal linkified the visible, truncated text).
- **Duplicate dev servers on rapid stop/restart** — pressing `r` twice (or `s`
  then `r`) before a process finished tearing down stacked multiple exit
  handlers, spawning a second dev server for the same workspace. Teardown is now
  funnelled through a single guarded path where the latest request wins.
- **Stale metrics & process resurrection** — a stopped process kept showing its
  last CPU/memory reading; an in-flight liveness probe could flip a just-stopped
  process back to running; and the fsevents rebuild could respawn a workspace
  that had been stopped or removed mid-rebuild. All three now re-check current
  state before acting.
- **Log status misclassification** — an error line that happened to mention
  "listening" was read as `ready`, and all-caps `ERROR:` went undetected. The
  matcher ordering and casing are fixed.
- **Selection past the end of the list** — removing a watched workspace while it
  was selected could leave keypresses targeting a phantom row; the cursor now
  clamps to the current list length.
- **`--filter` with only invalid patterns** no longer silently launches every
  workspace; it falls back to a configured filter as if unset.

### Internal

- **Keyboard handling extracted to a hook** — `App`'s `useInput` dispatcher and
  the keyboard-driven UI state (workspace selection and the help overlay toggle)
  moved into a dedicated `useControls` hook, leaving `App` a thin composition of
  runner state and views. No behavior change.
- **Metrics sampling extracted from the runner** — the CPU/memory polling
  (`/proc` and `ps` collection, per-PID diffing, event-driven scheduling) moved
  out of `ProcessRunner` into a composed `Meter` (`src/meter.ts`), shrinking
  `processes.ts` by ~180 lines. No behavior change.
- **`config` module folder** — `config.ts` and the renamed `loader.ts` (was
  `config-loader.ts`) now live under `src/config/`. The published package entry
  (`dist/config.js`) is unchanged.
- **Child-control and heartbeat split out of the runner** — the process-group
  signal helpers (`isRunning`/`killTree`/`escalateKill`) moved to `src/child.ts`
  and the liveness sweep to a composed `Heartbeat` (`src/heartbeat.ts`), further
  shrinking `processes.ts`. No behavior change.

## [0.3.4]

### Added

- **Config file** — persist any CLI option in a `hlidskjalf.config.ts` (loaded
  directly via Node's type stripping, no build step) or a `hlidskjalf` key in
  `package.json`, so flags don't have to be retyped. A `defineConfig` helper and
  `Config` type are exported from the package for full type checking. Precedence
  is CLI flags → config file → `package.json` key → defaults.
- **Watch & re-discover workspaces** — the `packages`, `apps`, and `services`
  directories are watched while running. When a workspace's `package.json` is
  added, removed, or changed, discovery re-runs: new workspaces start
  automatically and removed ones are stopped and dropped from the dashboard. On
  by default; disable with `--no-watch` or `watch: false`.

## [0.3.3]

### Added

- **Help overlay** — press `?` to toggle a full-screen reference listing every
  keybinding. The footer hints collapse to a compact `? help   q quit`; press
  `?` again or `Esc` to dismiss, and `q` still quits from anywhere.

### Fixed

- **Duplicated header** — when the rendered dashboard reached the terminal
  height, Ink fell back to a non-erasing write and stranded the previous frame
  in the scrollback, stacking the header on each redraw (most visible during an
  error/reload burst). The dashboard is now clamped to one line below the
  viewport so every frame stays on the erase path.
- **Restart killing the UI** — dev processes now run in their own process group,
  so a workspace's teardown signals can no longer terminate hlidskjalf itself.
  Stopping or restarting also signals the whole group, reaping the real server
  under `pnpm` instead of orphaning it (which would keep its port and break the
  next start).

## [0.3.2]

### Added

- **Clear logs** — press `c` to empty the log buffer for the selected workspace.
- **Scrollable log history** — `PgUp` / `PgDn` page through the retained
  scrollback and `Home` / `End` jump to the oldest / newest lines. The panel
  follows new output until you scroll up, stays anchored to the same lines while
  paused, and snaps back to following when you switch workspaces or clear the
  buffer. A `⏸ scrolled` indicator shows when the view is paused.
- **Build spinner** — workspaces in the `building` state and the startup screen
  now show an animated spinner in place of the static glyph.

## [0.3.1]

### Added

- **Process runner test coverage** — added tests exercising the process runner.
- **Hot-path benchmarks** — added [tinybench](https://github.com/tinylibs/tinybench)
  benchmarks for the hot code paths.

### Changed

- **Audit improvements** — hardened workspace discovery, strengthened types, and
  expanded CI coverage.
- **Built-ins over hand-rolled code** — replaced hand-rolled logic with Node and
  TypeScript built-ins.
- **Test/benchmark layout** — moved tests and benchmarks into `__tests__` and
  `__benchmarks__` folders.

### Performance

- Coalesce per-line change events into bounded re-renders.
- Amortize per-line log-buffer trimming.
- Skip ANSI stripping on escape-free log lines.
- Gate URL matchers on a cheap `http` substring check in `parseLine`.
- Precompute dependency counts in `sortByDeps`.
- Avoid argument spread in `collectDescendants` and when computing the dashboard
  name-column width.

## [0.3.0]

### Fixed

- **Parser bug** — fixed a bug in the log parser.

### Changed

- **Metrics column** — right-align the CPU percentage in the metrics column.

## [0.2.8]

### Changed

- **Metrics column** — right-align the memory unit in the metrics column.
- **Docs** — document the `--metrics` option in the README.

## [0.2.7]

### Added

- **Test suite** — added vitest tests for the parser, workspaces, theme, and
  processes modules.
- **CI** — added a GitHub Actions workflow that runs lint and tests on PRs.
- **Packaging** — include the `LICENSE` file in the published npm package and
  add a GitHub license badge to the README.

### Fixed

- **URL wrapping** — prevent dashboard URL wrapping from breaking ⌘-click links.
- **macOS metrics** — fix `--metrics` showing `0`s on macOS by adding a
  `ps`-based fallback.

### Removed

- Removed the bundled `CHANGELOG.md` file (later reintroduced).

## [0.2.6]

### Fixed

- **Metrics** — use `/proc` for real-time CPU and memory readings.

## [0.2.5]

### Fixed

- **Metrics** — aggregate the entire process tree when computing usage.
- **Header layout** — fix title/shortcut spacing: add a gap, right-align hints,
  and prevent wrapping.

## [0.2.4]

### Added

- **`--metrics` flag** — show per-process CPU and memory usage.
- **Workspace controls** — stop and restart individual workspaces.
- **Licensing** — add an MIT license and a security policy.
- **Changelog** — add `CHANGELOG.md`.

## [0.2.3]

### Fixed

- **Idle detection** — probe a process's URL before marking it idle so active
  servers stay awake.

## [0.2.2]

### Fixed

- **Dashboard layout** — fix table column alignment and header spacing, and
  account for header padding in the log-panel height calculation.

## [0.1.9]

### Fixed

- **Build status** — fix a stuck `building` status when esbuild reports errors.

## [0.1.4]

### Added

- **`--title` option** — customize the header title.

### Changed

- **UI refresh** — modernize the UI with vibrant colors, consistent spacing, and
  proper borders.
- **Status rename** — rename the `stale` status to `idle`.

### Fixed

- **URL parsing** — handle trailing punctuation and path suffixes.
- **Log panel** — stop the log panel height from pushing content beyond the
  terminal viewport.

## [0.1.1]

### Fixed

- **Process health** — fix processes going stale prematurely and not recovering.
- **Log panel** — constrain the log-panel height to prevent pushing the header
  out of view.

## [0.0.8]

### Security

- Addressed security vulnerabilities across the codebase over several audit
  passes, and switched `sanitizeForDisplay` to a whitelist approach.

### Changed

- Replaced the custom `stripAnsi` with Node's built-in `stripVTControlCharacters`.

## [0.0.5]

### Added

- **`services/` workspaces** — support `services/` workspace discovery.
- **Stability** — auto-restart, startup timeout, heartbeat, and graceful
  degradation.
- **Tooling** — add Biome and lefthook.

### Changed

- Refactor to clean ES6/React patterns.
- Reduce bundle size ~30% with syntax and whitespace minification.

### Fixed

- Fix a shutdown race in `handleLine` and clean up orphaned timers.

## [0.0.3]

### Changed

- Release/packaging bump (no functional changes).

## [0.0.2]

Initial public release.

### Added

- Terminal dashboard for visualizing workspace dev servers, with a status-circle
  header.

### Changed

- Renamed the project from Midgard to Hlidskjalf.
- Hardened for production: line buffering, shutdown safety, and defensive error
  handling.
