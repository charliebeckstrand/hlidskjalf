# hlidskjalf

![NPM Version](https://img.shields.io/npm/v/hlidskjalf)
![NPM Last Update](https://img.shields.io/npm/last-update/hlidskjalf)
![GitHub License](https://img.shields.io/github/license/charliebeckstrand/hlidskjalf?v=2)
[![codecov](https://codecov.io/gh/charliebeckstrand/hlidskjalf/graph/badge.svg)](https://codecov.io/gh/charliebeckstrand/hlidskjalf)

A Terminal User Interface for visualizing Turborepo tasks, built with [Ink](https://npm.im/ink).

<img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/bifrost.svg" alt="hlidskjalf dashboard in the bifrost theme" width="813" />

## Requirements

- Node.js 22.18 or later.
- [pnpm](https://pnpm.io): hlidskjalf starts each workspace with `pnpm --filter <name> run dev`,
  so the monorepo must be a pnpm workspace and `pnpm` must be on your `PATH`. npm, Yarn and
  Bun workspaces aren't supported.

## Usage

Add to your root `package.json`:

```json
{
  "scripts": {
    "dev": "hlidskjalf"
  }
}
```

Then run it:

```sh
pnpm dev
```

## Options

| Option | Description |
| --- | --- |
| `filter` | Include specific workspaces (`--filter=web`). Append `...` for transitive dependencies (`--filter=web...`). |
| `order` | Sort by `alphabetical` or `run` order (`--order=run`). Defaults to `alphabetical`. |
| `title` | Custom title (`--title="My App"`). Defaults to `Hlidskjalf`. |
| `theme` | Colour theme (`--theme=niflheim` or `--theme=ice`), or your own colours in the config. Defaults to `bifrost`. |
| `metrics` | Show CPU and memory usage per workspace (CPU as a percentage of one core, like `top`). Defaults to `false`. |
| `watch` | Re-discover workspaces when `package.json` files change. Defaults to `true`; disable with `--watch=false`. |

## Themes

| Theme | Alias | Mood |
| --- | --- | --- |
| `bifrost` | — | Default — electric purples, sky blues, and starlight whites. |
| `niflheim` | `ice` | Ice — glacial blues, frost-white highlights. |
| `muspelheim` | `fire` | Fire — molten oranges, ember golds. |
| `vanaheim` | `bloom` | Bloom — blossom pinks. |

<table>
  <tr>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/bifrost.svg" alt="bifrost theme" /><br /><code>bifrost</code></td>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/niflheim.svg" alt="niflheim theme" /><br /><code>niflheim</code></td>
  </tr>
  <tr>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/muspelheim.svg" alt="muspelheim theme" /><br /><code>muspelheim</code></td>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/vanaheim.svg" alt="vanaheim theme" /><br /><code>vanaheim</code></td>
  </tr>
</table>

### Custom theme

Set `theme` to your own hex colours in the [config](#configuration). Every key is optional;
anything you leave out keeps its `bifrost` default. A key that isn't listed below, or whose
value isn't a `#rgb` or `#rrggbb` colour, is ignored with a warning and the rest still apply:

```ts
export default defineConfig({
  theme: { accent: '#FDA4AF', url: '#FECDD3', success: '#34D399' },
})
```

| Key | Colours | Default |
| --- | --- | --- |
| `accent` | Title, panel headings, loading screen | `#BEC7F9` |
| `url` | Workspace URLs | `accent` if set, else `#BEC7F9` |
| `success` | `watching`, the header's status dot | `#15FA5A` |
| `warning` | `building`, `idle`, `paused`, `conflict`, high memory | `#FACC15` |
| `error` | `error`, `timeout`, very high CPU or memory | `#F87171` |
| `pending` | `pending`, `stopped` | `#8D93A0` |

## Configuration

Persist any of the options above.
Create a `hlidskjalf.config.ts` at the repo root:

```ts
import { defineConfig } from 'hlidskjalf'

export default defineConfig({
  order: 'run',
  metrics: true,
  filter: ['web...'],
  theme: 'niflheim',
})
```

`defineConfig` is optional — a plain `export default { ... }` works too. `hlidskjalf.config.js` / `hlidskjalf.config.mjs` are also recognized. The `.ts`
form needs no build step: it's loaded directly via Node's type stripping
(Node ≥ 22.18).

Alternatively, add a `hlidskjalf` key to your root `package.json`:

```json
{
  "hlidskjalf": {
    "order": "run",
    "metrics": true
  }
}
```

Precedence is **CLI flags → `hlidskjalf.config.*` → `package.json` key →
defaults**, so a flag always wins over a stored value.

## Watching

While running, hlidskjalf watches your `packages`, `apps`, and `services`
directories. When a workspace's `package.json` is added, removed, or changed it
re-runs discovery: new workspaces start automatically and removed ones are
stopped and dropped from the dashboard. Pass `--watch=false` (or set
`watch: false`) to turn this off.

## Port conflicts

Before starting a workspace, hlidskjalf checks whether something already
listens on its port. If something does, the workspace waits with the status
`conflict`, and the URL column shows who holds the port, such as
`:3000 in use by node (pid 4123)` or `:3000 in use by workspace api`. The
log panel shows the holder's full command line. hlidskjalf checks again every
2 seconds and starts the workspace once the port is free. Press `f` to start it
anyway.

A workspace's port comes from, in order:

1. The `ports` config key: `ports: { web: 3000 }`. Set a workspace to `false`
   to skip the check for it.
2. Its `dev` script: `--port 3000`, `-p 3000`, or `PORT=3000 …`.
3. `PORT` in its `.env.development.local`, `.env.local`, `.env.development` or
   `.env`.
4. The port it served on, or failed to bind with `EADDRINUSE`, earlier in the
   session, so restarts and crash respawns are checked too.

A workspace with no known port starts at once, as before. The holder is looked
up through `/proc` on Linux, `lsof` on macOS, and `netstat` and `tasklist` on
Windows, where it is named by program (`node.exe`) rather than full command line.
Elsewhere the conflict is shown without a holder.

## Controls

| Key | Action |
| --- | --- |
| `↑` / `↓` (or `k` / `j`) | Move the selection between workspaces |
| `s` | Stop the selected workspace (or start it again if stopped) |
| `p` | Pause the selected workspace with `SIGSTOP` (or resume it with `SIGCONT`); not on Windows |
| `x` | Force-kill the selected workspace with `SIGKILL`, without restarting it |
| `r` | Restart the selected workspace |
| `f` | Start a workspace waiting on a port conflict anyway |
| `c` | Clear the logs for the selected workspace |
| `PgUp` / `PgDn` | Scroll the log panel up / down a page |
| `Home` / `End` | Jump to the oldest / newest log line |
| `/` | Search the selected workspace's logs; Enter keeps the search, Esc clears it |
| `n` / `N` | Jump to the next / previous match |
| `?` | Toggle help |
| `q` | Quit |

## Platforms

hlidskjalf runs on Linux, macOS and Windows (Windows Terminal or another terminal with
VT support). Each workspace's dev process runs in its own process tree, so stopping it
also stops the server it spawned. On Windows:

- Stopping is always forceful (`taskkill /T /F`): Windows console programs have no
  equivalent of `SIGTERM`, so dev servers don't get a chance to clean up.
- Pause (`p`) isn't available, because Windows has no `SIGSTOP`.
- CPU and memory come from `Win32_Process` through one long-lived PowerShell process;
  memory is the working set.
- Port conflicts are detected, but the process holding the port isn't named yet.

## Upgrading to 0.5

Most setups upgrade with no changes. The `yggdrasil` (`earth`) theme is gone and falls back
to `bifrost` with a warning, `loadConfig` is no longer exported, and a workspace whose port is
taken now waits in `conflict` instead of starting. See
[Upgrading from 0.4](https://github.com/charliebeckstrand/hlidskjalf/blob/main/CHANGELOG.md#upgrading-from-04) for the full list.

## License

MIT
