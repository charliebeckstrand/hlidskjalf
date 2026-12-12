/** The user-facing config shape, shared by the public surface and the loader. */

import type { SortOrder } from '../types.js'
import type { ThemeName, ThemeOptions } from '../ui/index.js'

/**
 * User-facing configuration. Every field is optional, and anything omitted keeps its built-in
 * default. Most fields mirror a CLI flag, which wins over the stored value; `ports` and a
 * custom `theme` object are config-only. Persist these in a `hlidskjalf.config.ts` file or a
 * `hlidskjalf` key in `package.json`.
 */
export interface Config {
	/** Include only matching workspaces. Append `...` to a name for its transitive deps. */
	filter?: string[]
	/** Sort the dashboard `alphabetical`ly (default) or in dependency `run` order. */
	order?: SortOrder
	/** Custom header title. Defaults to `Hlidskjalf`. */
	title?: string
	/** Show CPU and memory usage per workspace. Defaults to `false`. */
	metrics?: boolean
	/** Re-discover workspaces when `package.json` files change. Defaults to `true`. */
	watch?: boolean
	/**
	 * Colour theme. Defaults to `bifrost` (electric purples and sky blues). Accepts a realm
	 * name (`niflheim`, `muspelheim`, `vanaheim`), an elemental alias (`ice`, `fire`, `bloom`), or
	 * your own hex colours; any colour you leave out keeps the default.
	 *
	 * @example { accent: '#FDA4AF' }
	 * @example { accent: '#FDA4AF', url: '#FECDD3', success: '#34D399' }
	 */
	theme?: ThemeName | ThemeOptions
	/**
	 * Port per workspace name, checked before the workspace starts: while something else holds
	 * it, the workspace waits instead of starting. Overrides the port its `dev` script or `.env`
	 * pins; `false` turns the check off for that workspace.
	 *
	 * @example { web: 3000, docs: false }
	 */
	ports?: Record<string, number | false>
}
