# CONVENTIONS.md

How code in this repo is written. Biome enforces formatting and lint (`biome.json`); this file covers what it can't.

## Formatting

Tabs, single quotes, semicolons only where ASI requires them, 100-column lines. Put a blank line between statements: between declarations, before and after control flow, and before `return`. Biome won't add these blank lines, so match the surrounding code.

## Modules

ESM with `Node16` resolution, so relative imports carry the `.js` extension, even from `.ts`/`.tsx`. Use `node:`-prefixed built-ins.

Each directory under `src/` exposes a barrel `index.ts` whose leading doc comment says what the directory owns and links its files with `{@link ./file.ts}`. Code in another directory imports through the barrel, never a sibling's internal file. Tests are the exception: they may import internals directly (`../src/store/entry.js`). When you add or rename a file, update the barrel's comment as well as its exports.

File names are kebab-case. Shared constants are `SCREAMING_SNAKE_CASE`, with a unit suffix on durations (`KILL_GRACE_MS`). Factories are `createX` and return a plain object typed by an interface. The code has no classes.

## Layering

Only `src/views/`, `src/hooks/`, `app.tsx` and `index.tsx` import Ink or React. Everything else is plain TypeScript, so it can be unit-tested and benchmarked without a render. Keep logic out of `.tsx` files: put it in a pure module (`layout.ts`, `logs/`, `ui/format.ts`) and call that module from the view. Views and hooks are measured too, but tested through a render (`ink-testing-library`), which is slower and coarser than a unit test of the pure module.

The store has no class. It is a mutable `StoreContext` passed as the first argument to small concern modules (`lifecycle`, `spawn`, `control`, `reconcile`, `status`, `snapshot`). `createStore` binds those modules into the `Store` method surface. To add behaviour, add a function over `ctx` in the module that owns the concern, and expose it on `Store` only if the UI needs it. After a mutation that changes what a dashboard row shows, call `markChanged(ctx)`; after one that only touches a log, call `markLogChanged(ctx)` so the rows aren't rebuilt.

Side-effecting loops (`createMeter`, `createHeartbeat`) take a `*Deps` object of callbacks rather than reaching into the store, so their tests can drive them in isolation.

Timers that outlive a single tick are `unref()`'d through `src/timers.ts` (`createUnrefTimer`, `every`), so a pending timer never keeps the process alive past shutdown. Clear a stored handle with `entry.x = clearTimer(entry.x)`.

## Types

`strict` plus `noUncheckedIndexedAccess`. Narrow `unknown` input such as parsed JSON or config files with guards (`isPlainObject`), not casts. Prefer string-literal unions (`Status`, `SortOrder`) to enums. Use `interface` for object shapes and `type` for unions. Domain types shared across layers live in `src/types.ts`. Types internal to a directory live in that directory's `types.ts`.

## Comments

Comments explain *why*: the constraint, the failure mode, the platform quirk. Exported functions, interfaces, interface fields and constants get a JSDoc block when the name alone doesn't carry the contract. Write in full sentences. Don't narrate *what* the next line does.

## Security

Treat child output, workspace names and config values as untrusted. Pass anything shown in the terminal or printed to stderr through `sanitizeForDisplay`/`stripAnsi`. Spawned processes get only the allowlisted environment from `store/env.ts`. Discovery and filter parsing drop any name that fails `isValidPackageName`, so only valid names reach a spawn argument.

## Tests

Vitest, in `__tests__/<module>.test.ts(x)` (flat, named after the module under test). Tests run in a shuffled order (`sequence.shuffle`), so each test must set up its own state. Fake I/O at the Node boundary with `vi.mock('node:child_process' | 'node:fs')` and a controllable stand-in, such as `FakeChild` in `store.test.ts` or the fake `/proc` in `meter.test.ts`. Use `vi.useFakeTimers()` for anything time-driven. Test views with `ink-testing-library` only for behaviour that has no pure seam.

`pnpm test:coverage` enforces thresholds in `vitest.config.ts` (99/97/98/99 statements/branches/functions/lines) over `src/` minus the CLI entry (`index.tsx`, which only the e2e suite runs), type-only files and re-export barrels. New code, views and hooks included, should come with tests that keep those numbers.

End-to-end tests live in `__e2e__/<area>.e2e.ts` and run under `vitest.e2e.config.ts` (`pnpm test:e2e`, after `pnpm build`). Each test calls `start()` from `harness.ts`, which builds a fixture repo of fake dev servers (`server.ts`), runs the built bin in a pty and mirrors it in a headless xterm; assert on `screen()` rows and on the fixture's recorded PIDs, never on raw output or sleeps. Wait for a key's effect before pressing the next: Ink reads keys that arrive together as one input. They are for what only a real terminal shows (layout, keys, signals, child cleanup); logic belongs in `__tests__/`.

## Benchmarks

Hot paths (line reassembly, log parsing and buffering, metrics parsing, layout, discovery) have `tinybench` suites in `__benchmarks__/*.bench.ts`, registered in `__benchmarks__/index.ts`. Run them with `pnpm bench [suite…]`. When you change a benchmarked function, compare before and after.

A micro-benchmark can't see costs that multiply across the pipeline (renders per line, frames per second, bytes to the terminal). For a change to the store, the store-to-view bridge or rendering, run `pnpm build && pnpm soak` before and after: it drives the built bin against fake dev servers in a pty and reports memory, CPU and terminal output per scenario.
