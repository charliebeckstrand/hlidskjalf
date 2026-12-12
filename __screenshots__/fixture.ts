/**
 * The fake monorepo every screenshot is taken against: two apps, a service and two packages,
 * each running {@link file://./dev.ts} under the name of a real tool. pnpm echoes a
 * workspace's `dev` script as the first log line, so each script is the tool's own command
 * (`vite`, `tsup --watch`), resolved through a `node_modules/.bin` shim in the workspace.
 */

import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface FixtureWorkspace {
	dir: string
	/** The `dev` script, as pnpm will echo it. Its first word names the bin shim. */
	dev: string
	/** The profile {@link file://./dev.ts} prints. */
	profile: string
	port?: number
}

export const WORKSPACES: readonly FixtureWorkspace[] = [
	{ dir: 'apps/web', dev: 'vite', profile: 'vite', port: 5173 },
	{ dir: 'apps/docs', dev: 'next dev --turbopack --port 3001', profile: 'next', port: 3001 },
	{ dir: 'services/api', dev: 'tsx watch src/server.ts', profile: 'api', port: 4000 },
	{ dir: 'packages/ui', dev: 'tsup --watch', profile: 'tsup' },
	{ dir: 'packages/utils', dev: 'tsdown --watch', profile: 'tsdown' },
]

/** The workspace whose logs the screenshot shows. */
export const SELECTED = 'web'

const devServer = join(import.meta.dirname, 'dev.ts')

/** Write the fixture into a fresh temporary directory and return its root. */
export function makeRepo(): string {
	const root = mkdtempSync(join(tmpdir(), 'hlidskjalf-screenshots-'))

	writeFileSync(join(root, 'package.json'), '{"name":"acme","private":true}\n')

	writeFileSync(
		join(root, 'pnpm-workspace.yaml'),
		'packages:\n  - apps/*\n  - packages/*\n  - services/*\n',
	)

	for (const { dir, dev, profile, port } of WORKSPACES) {
		const cwd = join(root, dir)

		const bin = join(cwd, 'node_modules', '.bin')

		mkdirSync(bin, { recursive: true })

		const name = dir.split('/')[1]

		writeFileSync(
			join(cwd, 'package.json'),
			JSON.stringify({ name, version: '0.0.0', private: true, scripts: { dev } }),
		)

		const args = [JSON.stringify(devServer), profile, port ?? ''].join(' ').trimEnd()

		const shim = join(bin, dev.split(' ')[0] as string)

		writeFileSync(shim, `#!/bin/sh\nexec node ${args}\n`)

		chmodSync(shim, 0o755)
	}

	return root
}
