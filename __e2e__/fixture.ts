/**
 * Builds a throwaway monorepo of fake dev servers (`server.ts`) for one end-to-end test, and
 * tracks the servers it starts through the PID files they write. Paths and commands use only
 * `node`, so the fixture carries no shell or OS assumptions of its own.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface FixtureApp {
	name: string
	/** Numbered log lines printed after the ready line. */
	lines?: number
	/** Ignore SIGTERM, so only the kill escalation stops it. */
	stubborn?: boolean
}

export interface Fixture {
	root: string
	/** Every PID a server of `name` (or of any app) has recorded. */
	pids(name?: string): number[]
	/** Whether a stubborn server of `name` has received (and ignored) a SIGTERM. */
	ignoredSigterm(name: string): boolean
	/** PIDs from `pids(name)` that are still running. */
	alive(name?: string): number[]
	/** SIGKILL any survivor and delete the repo. */
	dispose(): void
}

const server = join(import.meta.dirname, 'server.ts')

/**
 * Whether `pid` is running. A zombie still answers `kill(pid, 0)`, but it holds no port and
 * runs nothing; on Linux, read its state so one awaiting a reaper doesn't count as alive.
 */
export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0)
	} catch {
		return false
	}

	if (process.platform !== 'linux') return true

	try {
		const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')

		return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z'
	} catch {
		return false
	}
}

export function createFixture(apps: FixtureApp[]): Fixture {
	const root = mkdtempSync(join(tmpdir(), 'hlidskjalf-e2e-'))

	const pidDir = join(root, '.pids')

	mkdirSync(pidDir)

	writeFileSync(join(root, 'package.json'), '{"name":"e2e-root","private":true}\n')

	writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n')

	for (const { name, lines = 0, stubborn = false } of apps) {
		const dir = join(root, 'apps', name)

		mkdirSync(dir, { recursive: true })

		const args = [server, name, pidDir, String(lines), ...(stubborn ? ['stubborn'] : [])]

		const dev = `node ${args.map((a) => JSON.stringify(a)).join(' ')}`

		writeFileSync(
			join(dir, 'package.json'),
			JSON.stringify({ name, version: '0.0.0', private: true, scripts: { dev } }),
		)
	}

	const pids = (name?: string): number[] =>
		readdirSync(pidDir).flatMap((file) => {
			const match = /^(.+)-(\d+)$/.exec(file)

			return match && (name === undefined || match[1] === name) ? [Number(match[2])] : []
		})

	return {
		root,
		pids,
		ignoredSigterm: (name) =>
			readdirSync(pidDir).some((file) => file.startsWith(`${name}-`) && file.endsWith('.sigterm')),
		alive: (name) => pids(name).filter(isAlive),
		dispose() {
			for (const pid of pids().filter(isAlive)) {
				try {
					process.kill(pid, 'SIGKILL')
				} catch {
					// Exited in between.
				}
			}

			// Windows holds a directory while any process has it as its working directory, and a
			// process the tree kill just ended can take a moment to release it.
			rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
		},
	}
}
