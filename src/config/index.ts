/**
 * Persisted configuration. {@link ./public.ts} is the published library surface
 * (`defineConfig`, `Config`); {@link ./types.ts} the config shape; {@link ./utilities.ts}
 * validation and the two sources `loadConfig` below merges for the bin.
 */

import type { Config } from './types.js'
import { fromConfigFile, fromPackageJson } from './utilities.js'

export { type Config, defineConfig } from './public.js'

/**
 * Resolve persisted configuration for the project at `root`. A dedicated config file
 * takes precedence over the package.json key; CLI flags (applied by the caller) still
 * override everything here.
 */
export async function loadConfig(root: string): Promise<Config> {
	const fromPkg = fromPackageJson(root)

	const fromFile = await fromConfigFile(root)

	return { ...fromPkg, ...fromFile }
}
