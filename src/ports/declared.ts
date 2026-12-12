import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { portFromEnv, portFromScript } from './parse.js'

/**
 * Dotenv files checked for `PORT`, highest precedence first, following the order Vite, Next.js
 * and dotenv-flow load them in for development.
 */
export const ENV_FILES = ['.env.development.local', '.env.local', '.env.development', '.env']

/**
 * The port a workspace declares before it runs: pinned on its `dev` script's command line, or
 * set as `PORT` in one of its dotenv files. The script wins, because a command-line flag
 * overrides the environment for every dev server that reads both. Undefined when neither says,
 * which is the common case for a framework left on its default port.
 */
export function declaredPort(dir: string, devScript: string): number | undefined {
	const fromScript = portFromScript(devScript)

	if (fromScript !== undefined) return fromScript

	for (const file of ENV_FILES) {
		let text: string

		try {
			text = readFileSync(join(dir, file), 'utf8')
		} catch {
			continue
		}

		const fromEnv = portFromEnv(text)

		if (fromEnv !== undefined) return fromEnv
	}

	return undefined
}
