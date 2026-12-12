/**
 * Runs the built bin in a real pseudo-terminal and mirrors what it draws in a headless
 * xterm, so tests assert on the screen a user would see: cells, borders and cursor-addressed
 * redraws, not raw escape bytes. `@lydell/node-pty` ships prebuilt binaries (ConPTY on
 * Windows), so the harness needs no compiler and no `script(1)`.
 */

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { type IPty, spawn } from '@lydell/node-pty'
import xterm from '@xterm/headless'
import { afterEach } from 'vitest'
import { createFixture, type Fixture, type FixtureApp } from './fixture.js'

const bin = resolve(import.meta.dirname, '..', 'dist', 'index.js')

/** How long a `waitFor` polls before failing with the screen it last saw. */
export const WAIT_MS = 10_000

const KEYS = {
	up: '\x1b[A',
	down: '\x1b[B',
	pageUp: '\x1b[5~',
	pageDown: '\x1b[6~',
	home: '\x1b[H',
	end: '\x1b[F',
	escape: '\x1b',
	ctrlC: '\x03',
} as const

export type Key = keyof typeof KEYS

export interface Exit {
	exitCode: number
	signal?: number
}

export interface Session {
	/** The visible screen, one string per row, trailing blanks trimmed. */
	screen(): string[]
	/** Every byte the bin wrote, escapes included; for messages printed after exit. */
	output(): string
	/** Whether the bin has left the alternate screen. */
	onPrimaryScreen(): boolean
	/** Poll until `test` holds for the screen (a string means "some row contains it"). */
	waitFor(test: string | ((screen: string[]) => boolean), timeout?: number): Promise<string[]>
	/**
	 * Type a literal string, or a named key. Wait for a key's effect before pressing the next:
	 * Ink hands a chunk read from stdin to `useInput` whole, so two keys that reach the pty
	 * before the bin reads either arrive as one input (`"jj"`) that matches no binding.
	 */
	press(key: Key | (string & {})): void
	resize(columns: number, rows: number): void
	/** Send the pty's child a signal (default SIGHUP, as when a terminal window closes). */
	hangUp(signal?: string): void
	readonly exited: Promise<Exit>
	/** Kill the bin if it's still running. Idempotent. */
	dispose(): Promise<void>
}

export interface LaunchOptions {
	cwd: string
	columns?: number
	rows?: number
}

/**
 * The suite's environment minus CI markers. Ink treats `CI` or `CONTINUOUS_INTEGRATION` as a
 * non-interactive run and draws only the final frame at exit, which on a CI runner would leave
 * the pty blank until the bin quits.
 */
function terminalEnv(): Record<string, string> {
	const { CI: _ci, CONTINUOUS_INTEGRATION: _ciAlt, ...env } = process.env

	return env as Record<string, string>
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function launch({ cwd, columns = 100, rows = 30 }: LaunchOptions): Session {
	// Reading the buffer back is xterm's proposed API.
	const term = new xterm.Terminal({ cols: columns, rows, allowProposedApi: true })

	let transcript = ''

	// Parsing is asynchronous: `write`'s callback marks the point the buffer reflects the data,
	// so track how much is still queued and let `screen()` readers wait for it to drain.
	let pending = 0

	let lastData = Date.now()

	const pty: IPty = spawn(process.execPath, [bin], {
		name: 'xterm-256color',
		cols: columns,
		rows,
		cwd,
		env: terminalEnv(),
	})

	pty.onData((data) => {
		transcript += data

		lastData = Date.now()

		pending++

		term.write(data, () => {
			pending--
		})
	})

	let alive = true

	// node-pty can report the exit before it has delivered the last bytes the bin wrote (the
	// alternate-screen restore, an exit message), so resolve once output has gone quiet and
	// the emulator has parsed all of it.
	const exited = new Promise<Exit>((done) => {
		pty.onExit(async ({ exitCode, signal }) => {
			alive = false

			while (pending > 0 || Date.now() - lastData < 100) await sleep(10)

			done({ exitCode, signal })
		})
	})

	const screen = (): string[] => {
		const buffer = term.buffer.active

		return Array.from(
			{ length: term.rows },
			(_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '',
		)
	}

	const settled = async () => {
		while (pending > 0) await sleep(5)
	}

	return {
		screen,
		output: () => transcript,
		onPrimaryScreen: () => term.buffer.active.type === 'normal',
		async waitFor(test, timeout = WAIT_MS) {
			const check =
				typeof test === 'string' ? (s: string[]) => s.some((row) => row.includes(test)) : test

			const deadline = Date.now() + timeout

			for (;;) {
				await settled()

				const current = screen()

				if (check(current)) return current

				if (Date.now() > deadline) {
					throw new Error(
						`Timed out after ${timeout} ms waiting for ${typeof test === 'string' ? JSON.stringify(test) : 'a screen predicate'}. Screen:\n${current.join('\n')}`,
					)
				}

				await sleep(25)
			}
		},
		press(key) {
			pty.write(key in KEYS ? KEYS[key as Key] : key)
		},
		resize(c, r) {
			pty.resize(c, r)

			term.resize(c, r)
		},
		hangUp(signal = 'SIGHUP') {
			pty.kill(signal)
		},
		exited,
		async dispose() {
			if (alive) {
				if (process.platform === 'win32') {
					// ConPTY has no signals (node-pty throws on any), and terminating the bin alone
					// would skip its exit backstop, stranding the cmd.exe and pnpm processes under
					// it with their working directory inside the fixture, which then can't be
					// deleted. End the whole tree, as hlidskjalf itself does.
					spawnSync('taskkill', ['/pid', String(pty.pid), '/T', '/F'], { stdio: 'ignore' })
				} else {
					pty.kill('SIGKILL')
				}

				await Promise.race([exited, sleep(2000)])
			}

			term.dispose()
		},
	}
}

/** Poll `test` until it holds, or fail after `timeout`. */
export async function until(test: () => boolean, what: string, timeout = WAIT_MS): Promise<void> {
	const deadline = Date.now() + timeout

	while (!test()) {
		if (Date.now() > deadline) throw new Error(`Timed out after ${timeout} ms waiting for ${what}`)

		await sleep(25)
	}
}

/** The row of a workspace in the process table, or undefined if it isn't drawn. */
export const rowOf = (screen: string[], name: string): string | undefined =>
	screen.find((row) => new RegExp(`^ [▸ ] ${name} `).test(row))

/**
 * Whether a table row shows a running server. A ready line from a dev app reads as
 * `watching` (it rebuilds on change); `ready` is what a one-shot server shows.
 */
export const isUp = (row: string | undefined): boolean => /\b(watching|ready)\b/.test(row ?? '')

/** Whether the selection marker sits on `name`'s row. */
export const isSelected = (screen: string[], name: string): boolean =>
	rowOf(screen, name)?.startsWith(' ▸') ?? false

const cleanups: (() => Promise<void> | void)[] = []

// Dispose in reverse: the bin first, so it can't respawn a server the fixture just reaped.
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/**
 * Build a fixture repo, launch the bin in it and wait for the dashboard to show every app as
 * up. Both are torn down after the test, whatever its outcome.
 */
export async function start(
	apps: FixtureApp[],
	options: Omit<LaunchOptions, 'cwd'> = {},
): Promise<{ fixture: Fixture; session: Session }> {
	const fixture = createFixture(apps)

	cleanups.push(() => fixture.dispose())

	const session = launch({ ...options, cwd: fixture.root })

	cleanups.push(() => session.dispose())

	await session.waitFor((s) => apps.every(({ name }) => isUp(rowOf(s, name))))

	return { fixture, session }
}
