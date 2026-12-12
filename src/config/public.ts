/**
 * The package's public library surface (the `config` build entry, `dist/config.js`): what a
 * `hlidskjalf.config.ts` imports. Kept apart from the directory barrel so the bin's loader
 * isn't part of the published API.
 */

import type { Config } from './types.js'

export type { ThemeOptions } from '../ui/theme.js'
export type { Config } from './types.js'

/**
 * Identity helper that gives a `hlidskjalf.config.ts` full type checking:
 *
 * ```ts
 * import { defineConfig } from 'hlidskjalf'
 * export default defineConfig({ order: 'run', metrics: true })
 * ```
 */
export function defineConfig(config: Config): Config {
	return config
}
