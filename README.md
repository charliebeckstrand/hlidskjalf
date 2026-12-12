# hlidskjalf

![NPM Version](https://img.shields.io/npm/v/hlidskjalf)
![NPM Last Update](https://img.shields.io/npm/last-update/hlidskjalf)
![GitHub License](https://img.shields.io/github/license/charliebeckstrand/hlidskjalf?v=2)
[![codecov](https://codecov.io/gh/charliebeckstrand/hlidskjalf/graph/badge.svg)](https://codecov.io/gh/charliebeckstrand/hlidskjalf)

A Terminal User Interface for visualizing Turborepo tasks, built with [Ink](https://npm.im/ink).

<img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/bifrost.svg" alt="hlidskjalf dashboard in the bifrost theme" width="813" />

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
| `theme` | Colour theme (`--theme=niflheim` or `--theme=ice`). Defaults to `bifrost`. |
| `metrics` | Show CPU and memory usage per workspace (CPU as a percentage of one core, like `top`). Defaults to `false`. |
| `watch` | Re-discover workspaces when `package.json` files change. Defaults to `true`; disable with `--watch=false`. |

## Themes

| Theme | Alias | Mood |
| --- | --- | --- |
| `bifrost` | — | Default — electric purples, sky blues, and starlight whites. |
| `niflheim` | `ice` | Ice — glacial blues, frost-white highlights. |
| `muspelheim` | `fire` | Fire — molten oranges, ember golds. |
| `yggdrasil` | `earth` | Earth — mosses, leaf-greens, bark greys. |

<table>
  <tr>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/bifrost.svg" alt="bifrost theme" /><br /><code>bifrost</code></td>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/niflheim.svg" alt="niflheim theme" /><br /><code>niflheim</code></td>
  </tr>
  <tr>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/muspelheim.svg" alt="muspelheim theme" /><br /><code>muspelheim</code></td>
    <td><img src="https://raw.githubusercontent.com/charliebeckstrand/hlidskjalf/main/docs/screenshots/yggdrasil.svg" alt="yggdrasil theme" /><br /><code>yggdrasil</code></td>
  </tr>
</table>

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

## Controls

| Key | Action |
| --- | --- |
| `↑` / `↓` (or `k` / `j`) | Move the selection between workspaces |
| `s` | Stop the selected workspace (or start it again if stopped) |
| `p` | Pause the selected workspace with `SIGSTOP` (or resume it with `SIGCONT`); not on Windows |
| `x` | Force-kill the selected workspace with `SIGKILL`, without restarting it |
| `r` | Restart the selected workspace |
| `c` | Clear the logs for the selected workspace |
| `PgUp` / `PgDn` | Scroll the log panel up / down a page |
| `Home` / `End` | Jump to the oldest / newest log line |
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

## License

MIT
