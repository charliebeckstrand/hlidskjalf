import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_LOGS } from '../src/logs/index.js'
import { createStore, type Store } from '../src/store/index.js'
import type { Options, ProcessRow, Workspace } from '../src/types.js'

// Controllable stand-in for a spawned child: drives stdout/stderr and exit/signal events
// deterministically.
const hoisted = vi.hoisted(() => {
	const { EventEmitter } = require('node:events') as typeof import('node:events')

	let pidSeq = 1000

	class FakeChild extends EventEmitter {
		stdout = new EventEmitter()

		stderr = new EventEmitter()

		exitCode: number | null = null

		signalCode: string | null = null

		pid = ++pidSeq

		killed = false

		lastSignal: string | null = null

		// When true, a terminating signal marks the child exited (sets signalCode) but defers
		// `close` — modelling a surviving grandchild that keeps the stdio pipes open past the
		// direct child's exit. The test then emits `close` explicitly via closeNow().
		deferClose = false

		args: string[]

		options: Record<string, unknown>

		constructor(args: string[], options: Record<string, unknown> = {}) {
			super()

			this.args = args

			this.options = options
		}

		kill(signal?: string): boolean {
			this.lastSignal = signal ?? 'SIGTERM'

			if (this.exitCode !== null || this.signalCode !== null) return true

			// SIGSTOP/SIGCONT suspend and resume; they don't terminate the process.
			if (this.lastSignal === 'SIGSTOP' || this.lastSignal === 'SIGCONT') return true

			this.killed = true

			// Direct child exited (the exit event sets signalCode) but a grandchild is still
			// draining stdio, so hold `close` back until the test emits it via closeNow().
			if (this.deferClose) {
				this.signalCode = this.lastSignal

				return true
			}

			// Model the OS delivering the signal, then the process closing.
			queueMicrotask(() => {
				if (this.exitCode === null && this.signalCode === null) {
					this.signalCode = this.lastSignal

					this.emit('close', null, this.lastSignal)
				}
			})

			return true
		}

		unref(): void {}

		// Emit the deferred `close` once the (already-exited) child's stdio finishes draining.
		closeNow(): void {
			this.emit('close', this.exitCode, this.signalCode)
		}

		out(text: string): void {
			this.stdout.emit('data', Buffer.from(text))
		}

		exit(code: number | null, signal: string | null = null): void {
			this.exitCode = code

			this.signalCode = signal

			this.emit('close', code, signal)
		}
	}

	const spawned: FakeChild[] = []

	const psOutput = { current: '' }

	const discovered = { current: [] as Workspace[] }

	const watchOnChange = { current: null as null | (() => void) }

	const taskkills: string[][] = []

	// Ports something holds, and who; the port check reads these instead of the real OS.
	const busyPorts = new Set<number>()

	const listeners = new Map<number, { pid: number; pgid?: number; command: string }>()

	const lookups = { current: 0 }

	// When set, every probe waits on it, so a test can act while a check is in flight.
	const probeGate = { current: null as Promise<void> | null }

	return {
		FakeChild,
		spawned,
		taskkills,
		psOutput,
		discovered,
		watchOnChange,
		busyPorts,
		listeners,
		lookups,
		probeGate,
	}
})

vi.mock('node:child_process', () => ({
	spawn: (cmd: string, args: string[], options: Record<string, unknown>) => {
		const child = new hoisted.FakeChild(args, options)

		// Windows tree kill: model taskkill ending the targeted fake child, without recording
		// the killer itself as a spawned workspace.
		if (cmd.endsWith('taskkill.exe')) {
			hoisted.taskkills.push(args)

			hoisted.spawned.find((c) => c.pid === Number(args[1]))?.kill('SIGKILL')

			return child
		}

		hoisted.spawned.push(child)

		return child
	},
	execFileSync: () => hoisted.psOutput.current,
	// The meter now shells out to `ps` via async execFile; drive its callback synchronously
	// with the controllable fixture so the sample lands within the tick the tests advance to.
	execFile: (
		_cmd: string,
		_args: string[],
		_opts: unknown,
		cb: (error: Error | null, stdout: string) => void,
	) => cb(null, hoisted.psOutput.current),
}))

// Keep real sort/filter logic; stub only discovery so tests control the workspace set.
vi.mock('../src/workspaces.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/workspaces.js')>()

	return { ...actual, discoverWorkspaces: () => hoisted.discovered.current }
})

// Keep the real parsers; answer the probe and listener lookup from the fixture, so no test
// touches a real port.
vi.mock('../src/ports/index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/ports/index.js')>()

	return {
		...actual,
		isPortInUse: async (port: number) => {
			await hoisted.probeGate.current

			return hoisted.busyPorts.has(port)
		},
		findListener: async (port: number) => {
			hoisted.lookups.current += 1

			return hoisted.listeners.get(port)
		},
	}
})

// Capture the re-discovery callback so watch-mode tests can fire it without real fs events.
vi.mock('../src/watcher.js', () => ({
	watchWorkspaces: (_root: string, onChange: () => void) => {
		hoisted.watchOnChange.current = onChange

		return { close: () => {} }
	},
}))

const APP: Workspace = { name: 'web', kind: 'app', deps: [] }

const realPlatform = process.platform

/** Run as if on `platform`; the top-level afterEach restores the real one. */
function pinPlatform(platform: NodeJS.Platform): void {
	Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

const LIB: Workspace = { name: 'lib', kind: 'package', deps: [] }

function childFor(name: string): InstanceType<typeof hoisted.FakeChild> | undefined {
	for (let i = hoisted.spawned.length - 1; i >= 0; i--) {
		if (hoisted.spawned[i]?.args[1] === name) return hoisted.spawned[i]
	}

	return undefined
}

function spawnCount(name: string): number {
	return hoisted.spawned.filter((c) => c.args[1] === name).length
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

let store: Store

/** A process's held log lines, oldest first. */
function logs(name: string): string[] {
	return store.getLog(name)?.slice() ?? []
}

function get(name: string): ProcessRow | undefined {
	return store.getSnapshot().find((p) => p.workspace.name === name)
}

/** Fire a watch-mode rediscovery that finds exactly `workspaces`. Needs `watch: true`. */
function discover(...workspaces: Workspace[]): void {
	hoisted.discovered.current = workspaces

	hoisted.watchOnChange.current?.()
}

function makeStore(opts: Partial<Options> = {}): Store {
	return createStore({
		root: '/root',
		order: 'alphabetical',
		title: 'Test',
		showMetrics: false,
		watch: false,
		theme: 'bifrost',
		ports: {},
		...opts,
	})
}

beforeEach(() => {
	// Every suite but the Windows one asserts POSIX process-group behaviour; pin it so the
	// suite means the same on a Windows runner.
	pinPlatform('linux')

	hoisted.discovered.current = [APP]

	// A store built without watch mode must not reach a previous test's rediscovery.
	hoisted.watchOnChange.current = null

	// killTree signals the child's group via process.kill(-pid). Fake pids aren't real
	// groups, so intercept and drive the matching fake child instead.
	vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: NodeJS.Signals) => {
		const child = hoisted.spawned.find((c) => c.pid === Math.abs(pid))

		if (!child) {
			const err = new Error('ESRCH') as NodeJS.ErrnoException

			err.code = 'ESRCH'

			throw err
		}

		child.kill(signal)

		return true
	}) as typeof process.kill)
})

afterEach(async () => {
	vi.useRealTimers()

	await store?.shutdown().catch(() => {})

	hoisted.spawned.length = 0

	hoisted.taskkills.length = 0

	hoisted.psOutput.current = ''

	hoisted.watchOnChange.current = null

	hoisted.busyPorts.clear()

	hoisted.listeners.clear()

	hoisted.lookups.current = 0

	hoisted.probeGate.current = null

	vi.restoreAllMocks()

	vi.unstubAllGlobals()

	pinPlatform(realPlatform)
})

describe('createStore', () => {
	it('exposes the store interface', () => {
		store = makeStore()

		for (const method of [
			'getSnapshot',
			'subscribe',
			'start',
			'shutdown',
			'stopProcess',
			'restartProcess',
			'clearLogs',
		] as const) {
			expect(typeof store[method]).toBe('function')
		}
	})

	it('starts empty before start()', () => {
		store = makeStore()

		expect(store.getSnapshot()).toEqual([])
	})

	it('resolves false when no workspaces are discovered', async () => {
		hoisted.discovered.current = []

		store = makeStore()

		expect(await store.start()).toBe(false)

		expect(store.getSnapshot()).toEqual([])
	})
})

describe('external-store contract', () => {
	it('keeps the snapshot across log-only output and replaces it when a row changes', async () => {
		store = makeStore()

		await store.start()

		const a = store.getSnapshot()

		expect(store.getSnapshot()).toBe(a)

		// Ordinary output changes only the log: same array, and the ring's revision moves.
		const revision = store.getLog('web')?.revision ?? -1

		childFor('web')?.out('a line\n')

		expect(store.getSnapshot()).toBe(a)

		expect(store.getLog('web')?.revision).toBe(revision + 1)

		// A ready line changes web's status and URL: a new array and a new row for web.
		childFor('web')?.out('Local: http://localhost:3000\n')

		const b = store.getSnapshot()

		expect(b).not.toBe(a)

		expect(get('web')?.status).toBe('ready')

		expect(b.find((p) => p.workspace.name === 'web')).not.toBe(
			a.find((p) => p.workspace.name === 'web'),
		)

		// Rows whose shown fields didn't change keep their identity, so the view can skip them.
		for (const row of b) {
			if (row.workspace.name !== 'web') {
				expect(row).toBe(a.find((p) => p.workspace.name === row.workspace.name))
			}
		}
	})

	it('returns undefined for the log of an untracked process', async () => {
		store = makeStore()

		await store.start()

		expect(store.getLog('nope')).toBeUndefined()
	})

	it('coalesces a burst into one lazily-rebuilt snapshot reflecting the latest output', async () => {
		store = makeStore()

		await store.start()

		const listener = vi.fn()

		store.subscribe(listener)

		// Each chunk is a separate data event, like a chatty dev server.
		for (let i = 0; i < 50; i++) childFor('web')?.out(`line ${i}\n`)

		// Store notifies per line; one read rebuilds the snapshot once and reflects every
		// line — the trailing-edge guarantee the UI relies on.
		expect(listener.mock.calls.length).toBeGreaterThanOrEqual(50)

		const snap = store.getSnapshot()

		expect(snap).toBe(store.getSnapshot())

		expect(logs('web').at(-1)).toBe('line 49')
	})

	it('notifies subscribers when output arrives and stops after unsubscribe', async () => {
		store = makeStore()

		await store.start()

		const listener = vi.fn()

		const unsubscribe = store.subscribe(listener)

		childFor('web')?.out('hello\n')

		expect(listener).toHaveBeenCalled()

		unsubscribe()

		listener.mockClear()

		childFor('web')?.out('more\n')

		expect(listener).not.toHaveBeenCalled()
	})
})

describe('lifecycle', () => {
	it('spawns a child and starts in the building state', async () => {
		store = makeStore()

		await store.start()

		expect(childFor('web')).toBeDefined()

		expect(get('web')?.status).toBe('building')
	})

	it('spawns packages before apps, gating apps on package readiness', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		expect(childFor('lib')).toBeDefined()

		expect(childFor('web')).toBeUndefined()

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		expect(childFor('web')).toBeDefined()
	})

	it('gates apps on a package that signals ready rather than watching', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		expect(childFor('web')).toBeUndefined()

		// A package whose dev script runs a server settles on `ready`, not `watching`;
		// the startup timer clears, so it must still release the app gate.
		childFor('lib')?.out('listening on http://localhost:3000\n')

		await flush()

		expect(get('lib')?.status).toBe('ready')

		expect(childFor('web')).toBeDefined()
	})

	it('releases the app gate when a package never settles and times out', async () => {
		vi.useFakeTimers()

		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		expect(childFor('web')).toBeUndefined()

		// lib emits nothing and stalls; the startup timer fires, marks it timeout, and the
		// gate must release so the app isn't held hostage to a wedged dependency.
		await vi.advanceTimersByTimeAsync(120_000)

		expect(get('lib')?.status).toBe('timeout')

		expect(childFor('web')).toBeDefined()
	})

	it('releases the app gate when a package is paused mid-startup', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		expect(childFor('web')).toBeUndefined()

		// Pausing clears lib's startup timer, so it can never reach `timeout`. The gate must
		// still release on `paused` rather than wedge the app tier on a package frozen forever.
		store.pauseProcess('lib')

		await flush()

		expect(get('lib')?.status).toBe('paused')

		expect(childFor('web')).toBeDefined()
	})

	it('releases the app gate when a package is removed mid-startup', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore({ watch: true })

		await store.start()

		expect(childFor('web')).toBeUndefined()

		// A rediscovery drops lib while it's still building (reachable in watch mode). Its entry
		// vanishes, so the gate must release on the missing status rather than wait forever.
		discover({ name: 'web', kind: 'app', deps: ['lib'] })

		await flush()

		expect(get('lib')).toBeUndefined()

		expect(childFor('web')).toBeDefined()
	})

	it('starts an app anyway, with a warning, when its package dependency fails', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		childFor('lib')?.exit(1)

		await flush()

		expect(get('lib')?.status).toBe('error')

		expect(childFor('web')).toBeDefined()

		expect(logs('web').some((l) => l.includes('dependency lib failed'))).toBe(true)
	})
})

describe('status transitions', () => {
	beforeEach(async () => {
		store = makeStore()

		await store.start()
	})

	it('moves to watching on a build-success signal', () => {
		childFor('web')?.out('Watching for changes\n')

		expect(get('web')?.status).toBe('watching')
	})

	it('moves to ready and captures the url when a server reports listening', () => {
		childFor('web')?.out('running on http://localhost:3000\n')

		expect(get('web')?.status).toBe('ready')

		expect(get('web')?.url).toBe('http://localhost:3000')
	})

	it('moves to error on an error line', () => {
		childFor('web')?.out('[ERROR] something broke\n')

		expect(get('web')?.status).toBe('error')
	})

	it('captures output as logs', () => {
		childFor('web')?.out('a line of output\n')

		expect(logs('web')).toContain('a line of output')
	})
})

describe('log handling', () => {
	beforeEach(async () => {
		store = makeStore()

		await store.start()
	})

	it('caps the log buffer while retaining the newest output', () => {
		const count = MAX_LOGS * 5

		const lines = Array.from({ length: count }, (_, i) => `line${i}`).join('\n')

		childFor('web')?.out(`${lines}\n`)

		const held = logs('web')

		expect(held).toHaveLength(MAX_LOGS)

		expect(held.at(-1)).toBe(`line${count - 1}`)
	})

	it('flushes and truncates an oversized line with no newline', () => {
		childFor('web')?.out('x'.repeat(70_000))

		const held = logs('web')

		expect(held).toHaveLength(1)

		expect(held[0]?.length).toBe(2048)
	})

	it('parses a status past the stored length but keeps only the stored length', () => {
		childFor('web')?.out(`${'x'.repeat(3000)} Local: http://localhost:4321\n`)

		expect(get('web')?.url).toBe('http://localhost:4321')

		expect(logs('web').at(-1)?.length).toBe(2048)
	})

	it('drops an escape sequence that the stored-length cut splits', () => {
		childFor('web')?.out(`${'x'.repeat(2045)}\x1b[31mred\x1b[0m\n`)

		expect(logs('web').at(-1)).toBe('x'.repeat(2045))
	})

	it('clears the buffer for a process and notifies', () => {
		childFor('web')?.out('line one\nline two\n')

		expect(logs('web').length).toBeGreaterThan(0)

		const listener = vi.fn()

		store.subscribe(listener)

		store.clearLogs('web')

		expect(logs('web')).toEqual([])

		expect(listener).toHaveBeenCalled()
	})

	it('ignores clearLogs for an unknown process', () => {
		expect(() => store.clearLogs('nonexistent')).not.toThrow()
	})
})

describe('error recovery', () => {
	it('holds an error through silence instead of flashing back to healthy', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		child?.out('error: Cannot find module ./missing\n')

		// The server stays broken and says nothing more; it must not turn green meanwhile.
		vi.advanceTimersByTime(30_000)

		expect(get('web')?.status).toBe('error')

		// Re-logging the same error (a rebuild, a reload) keeps it red, with no healthy flash.
		child?.out('error: Cannot find module ./missing\n')

		expect(get('web')?.status).toBe('error')
	})

	it('treats output right after the error as its continuation, not recovery', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		child?.out('TypeError: x is not a function\n    at handler (server.js:1:1)\n')

		vi.advanceTimersByTime(100)

		child?.out('    at next (router.js:2:2)\n')

		expect(get('web')?.status).toBe('error')
	})

	it('returns to the last good status on ordinary output after a quiet spell', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		child?.out('[ERROR] transient\n')

		expect(get('web')?.status).toBe('error')

		vi.advanceTimersByTime(5000)

		child?.out('GET / 200 in 12ms\n')

		expect(get('web')?.status).toBe('watching')
	})
})

describe('unexpected exit', () => {
	it('marks a clean exit (code 0) as stopped without restarting', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(0)

		expect(get('web')?.status).toBe('stopped')

		expect(spawnCount('web')).toBe(1)
	})

	it('restarts with backoff after a crash', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		childFor('web')?.exit(1)

		expect(get('web')?.status).toBe('error')

		expect(spawnCount('web')).toBe(1)

		vi.advanceTimersByTime(1000)

		expect(spawnCount('web')).toBe(2)
	})

	it('gives up after exceeding the retry limit', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(1000)

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(2000)

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(4000)

		expect(spawnCount('web')).toBe(4)

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(8000)

		expect(spawnCount('web')).toBe(4)

		expect(get('web')?.status).toBe('error')

		expect(logs('web').some((l) => l.includes('giving up'))).toBe(true)
	})

	it('reassembles a multi-byte character split across stdout chunks', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		// tsup's "⚡ Build success" marks the process `watching`. ⚡ (U+26A1) is 3 UTF-8 bytes;
		// split it across two chunks. A naive per-chunk toString would decode each half to
		// U+FFFD, so the ready pattern wouldn't match and the process would stay `building`.
		const bytes = Buffer.from('⚡ Build success\n', 'utf8')

		child?.stdout.emit('data', bytes.subarray(0, 1))

		child?.stdout.emit('data', bytes.subarray(1))

		expect(get('web')?.status).toBe('watching')
	})

	it('rebuilds fsevents and respawns on a SIGABRT exit', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		await flush()

		// pnpm rebuilds fsevents, that child closes, then the workspace respawns.
		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		expect(rebuild).toBeDefined()

		rebuild?.exit(0)

		await flush()

		expect(spawnCount('web')).toBe(2)
	})

	it('does not flip a cleanly-exited process to timeout when the startup deadline passes', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		// Exits code 0 before ever reaching ready/watching — settles to `stopped`.
		childFor('web')?.exit(0)

		expect(get('web')?.status).toBe('stopped')

		// The 120s startup timer armed at spawn must have been cancelled when the child closed;
		// otherwise it fires here and marks the long-gone process a phantom `timeout`.
		await vi.advanceTimersByTimeAsync(120_000)

		expect(get('web')?.status).toBe('stopped')
	})

	it('does not resurrect a given-up process when its error-recovery timer would fire', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		// Crash through the retry budget so the next exit gives up (backoff 1s, 2s, 4s).
		childFor('web')?.exit(1)

		vi.advanceTimersByTime(1000)

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(2000)

		childFor('web')?.exit(1)

		vi.advanceTimersByTime(4000)

		expect(spawnCount('web')).toBe(4)

		// The live child logs an error, then dies for good.
		childFor('web')?.out('[ERROR] fatal\n')

		childFor('web')?.exit(1)

		expect(get('web')?.status).toBe('error')

		expect(logs('web').some((l) => l.includes('giving up'))).toBe(true)

		// Nothing may flip the dead, given-up process back to a healthy status.
		await vi.advanceTimersByTimeAsync(5000)

		expect(get('web')?.status).toBe('error')
	})
})

describe('manual stop and restart', () => {
	it('stops a running process cleanly via its process group', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		const pid = child?.pid ?? 0

		store.stopProcess('web')

		await flush()

		expect(child?.killed).toBe(true)

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGTERM')

		expect(get('web')?.status).toBe('stopped')

		expect(logs('web').some((l) => l.includes('giving up'))).toBe(false)

		// The teardown completion is logged, not just the request.
		expect(logs('web').at(-1)).toContain('stopped')
	})

	it('drops teardown noise emitted after a stop', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		const before = logs('web').length

		store.stopProcess('web')

		// pnpm's complaint as it forwards our SIGTERM — must not land in the log as a failure.
		child?.out('ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  Command failed with signal "SIGTERM"\n')

		await flush()

		const held = logs('web')

		expect(held.some((l) => l.includes('ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL'))).toBe(false)

		// Only the two internal notes were appended — the request and its completion — not
		// the child's teardown noise.
		expect(held.length).toBe(before + 2)

		expect(held.at(-1)).toContain('stopped')
	})

	it('restarts a stopped process when stop is toggled', async () => {
		store = makeStore()

		await store.start()

		store.stopProcess('web')

		await flush()

		expect(get('web')?.status).toBe('stopped')

		store.restartProcess('web')

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})

	it('restarts a running process without flashing an error', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Watching for changes\n')

		store.restartProcess('web')

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')

		expect(logs('web').some((l) => l.includes('giving up'))).toBe(false)
	})

	it('does not double-spawn when restart is pressed twice before the child closes', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Watching for changes\n')

		store.restartProcess('web')

		store.restartProcess('web')

		await flush()

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})

	it('does not duplicate when stop then restart race before the child closes', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Watching for changes\n')

		store.stopProcess('web')

		store.restartProcess('web')

		await flush()

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})

	it('honors only the latest teardown when stop, kill, and restart race before close', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		// Three teardown requests stack against one in-flight close. The single close handler
		// must run only the last action (restart), not stopped-then-restart, and must not
		// register a second handler that double-spawns.
		store.stopProcess('web')

		store.killProcess('web')

		store.restartProcess('web')

		await flush()

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})

	it('does not double-spawn or orphan a child when restart races the exit→close window', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		if (!child) throw new Error('no child')

		child.out('Watching for changes\n')

		// Model the real exit→close gap: the direct child exits on SIGTERM but a grandchild
		// keeps the stdio pipes open, so `close` is deferred. isRunning() reads exitCode/
		// signalCode (set at exit), so the second restart sees the child as already gone.
		child.deferClose = true

		store.restartProcess('web')

		// First restart's SIGTERM has now marked child #1 exited (signalCode set) with `close`
		// still pending. A second restart in this window must not spawn a replacement the
		// pending close handler then clobbers and orphans.
		store.restartProcess('web')

		child.closeNow()

		await flush()

		await flush()

		// Exactly one respawn — child #1 plus its single replacement. The pre-fix bug spawned
		// three (a synchronous respawn, orphaned, plus the stale close handler's respawn).
		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})
})

describe('pause and resume', () => {
	it('suspends a running process with SIGSTOP and marks it paused', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		const pid = child?.pid ?? 0

		store.pauseProcess('web')

		await flush()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGSTOP')

		// SIGSTOP doesn't terminate; the child stays alive.
		expect(child?.killed).toBe(false)

		expect(get('web')?.status).toBe('paused')
	})

	it('resumes a paused process with SIGCONT, restoring its prior status', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		expect(get('web')?.status).toBe('watching')

		store.pauseProcess('web')

		const pid = child?.pid ?? 0

		store.resumeProcess('web')

		await flush()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGCONT')

		expect(get('web')?.status).toBe('watching')
	})

	it('does not overwrite paused status with late-draining output', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Watching for changes\n')

		store.pauseProcess('web')

		// Output buffered in the pipe arrives after the SIGSTOP.
		childFor('web')?.out('running on http://localhost:3000\n')

		await flush()

		expect(get('web')?.status).toBe('paused')

		// The line is captured in the log buffer, just not acted on.
		expect(logs('web').some((l) => l.includes('localhost:3000'))).toBe(true)
	})

	it('ignores pause when there is no live child, and resume when not paused', async () => {
		store = makeStore()

		await store.start()

		store.stopProcess('web')

		await flush()

		store.pauseProcess('web')

		expect(get('web')?.status).toBe('stopped')

		// Resuming a process that was never paused is a no-op.
		store.resumeProcess('web')

		expect(get('web')?.status).toBe('stopped')
	})

	it('wakes a paused process before stopping it so SIGTERM is honored', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		store.pauseProcess('web')

		const pid = child?.pid ?? 0

		store.stopProcess('web')

		await flush()

		// SIGCONT first so the SIGTERM lands promptly, then torn down.
		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGCONT')

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGTERM')

		expect(get('web')?.status).toBe('stopped')
	})
})

describe('force kill', () => {
	it('kills a running process with SIGKILL and does not restart it', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		const pid = child?.pid ?? 0

		store.killProcess('web')

		await flush()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGKILL')

		expect(get('web')?.status).toBe('stopped')

		// No backoff restart was scheduled.
		expect(spawnCount('web')).toBe(1)
	})

	it('can be restarted after a kill via restartProcess', async () => {
		store = makeStore()

		await store.start()

		store.killProcess('web')

		await flush()

		expect(get('web')?.status).toBe('stopped')

		store.restartProcess('web')

		await flush()

		expect(spawnCount('web')).toBe(2)

		expect(get('web')?.status).toBe('building')
	})
})

describe('process isolation', () => {
	it('spawns dev processes detached, in their own group', async () => {
		store = makeStore()

		await store.start()

		expect(childFor('web')?.options.detached).toBe(true)
	})
})

describe('on Windows', () => {
	beforeEach(() => {
		pinPlatform('win32')

		process.env.SystemRoot ??= 'C:\\Windows'
	})

	/** The spawned workspace child, found by the command line cmd.exe runs. */
	const windowsChild = (name: string) =>
		hoisted.spawned.find((c) => c.args.at(-1) === `"pnpm --filter ${name} run dev"`)

	it('runs pnpm through cmd.exe, attached to the console, with no window', async () => {
		store = makeStore()

		await store.start()

		const child = windowsChild('web')

		expect(child?.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])

		expect(child?.options).toMatchObject({ windowsHide: true, windowsVerbatimArguments: true })

		expect(child?.options.detached).toBeUndefined()
	})

	it('stops a process by force-killing its tree with taskkill', async () => {
		store = makeStore()

		await store.start()

		const child = windowsChild('web')

		store.stopProcess('web')

		await vi.waitFor(() => expect(get('web')?.status).toBe('stopped'))

		expect(hoisted.taskkills).toContainEqual(['/pid', String(child?.pid), '/T', '/F'])

		// The note names what actually happened: no signal was sent.
		expect(logs('web')).toContain('[hlidskjalf] stopping (taskkill)...')

		expect(vi.mocked(process.kill)).not.toHaveBeenCalled()
	})

	it('explains that pause is unsupported and leaves the process running', async () => {
		store = makeStore()

		await store.start()

		windowsChild('web')?.out('Watching for changes\n')

		store.pauseProcess('web')

		expect(get('web')?.status).toBe('watching')

		expect(logs('web').at(-1)).toContain("pause isn't supported on Windows")

		expect(hoisted.taskkills).toEqual([])
	})
})

describe('dynamic workspaces', () => {
	it('spawns a workspace added after startup and shows it in the snapshot', async () => {
		store = makeStore({ watch: true })

		await store.start()

		discover(APP, LIB)

		expect(childFor('lib')).toBeDefined()

		expect(get('lib')?.status).toBe('building')
	})

	it('does not respawn a workspace a rediscovery still lists', async () => {
		store = makeStore({ watch: true })

		await store.start()

		discover(APP)

		expect(spawnCount('web')).toBe(1)
	})

	it('stops, forgets, and hides a removed workspace', async () => {
		store = makeStore({ watch: true })

		await store.start()

		const child = childFor('web')

		discover()

		await flush()

		expect(child?.killed).toBe(true)

		expect(get('web')).toBeUndefined()
	})

	it('does not restart a removed workspace when its child exits', async () => {
		store = makeStore({ watch: true })

		await store.start()

		discover()

		await flush()

		expect(spawnCount('web')).toBe(1)

		expect(get('web')).toBeUndefined()
	})

	it('isolates a re-added workspace from a prior child closing late', async () => {
		store = makeStore({ watch: true })

		await store.start()

		const first = childFor('web')

		first?.out('Watching for changes\n')

		expect(get('web')?.status).toBe('watching')

		// Remove, then immediately re-add under the same name while the first child's
		// SIGTERM-triggered close is still in flight.
		discover()

		discover(APP)

		const second = childFor('web')

		expect(second).toBeDefined()

		expect(second).not.toBe(first)

		expect(get('web')?.status).toBe('building')

		// The first child finally closes. Its stale handler keys off the workspace name,
		// which now maps to the new child — it must not flip the replacement into a crash.
		await flush()

		await flush()

		expect(get('web')?.status).toBe('building')

		expect(spawnCount('web')).toBe(2)

		expect(logs('web').some((l) => l.includes('exited unexpectedly'))).toBe(false)
	})

	it('rediscovers on a watch event: spawns appeared workspaces, drops vanished ones', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true })

		await store.start()

		expect(get('web')).toBeDefined()

		// A package.json change adds lib and removes web; the watcher fires the callback.
		hoisted.discovered.current = [LIB]

		hoisted.watchOnChange.current?.()

		await flush()

		expect(get('lib')).toBeDefined()

		expect(childFor('lib')).toBeDefined()

		expect(get('web')).toBeUndefined()
	})

	it('leaves the snapshot untouched when a watch event changes nothing', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true })

		await store.start()

		const before = store.getSnapshot()

		hoisted.watchOnChange.current?.()

		await flush()

		// No add/remove means no snapshot rebuild, so the reference is stable.
		expect(store.getSnapshot()).toBe(before)
	})

	it('wakes a paused workspace before removing it, so it is not left suspended', async () => {
		store = makeStore({ watch: true })

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		store.pauseProcess('web')

		const pid = child?.pid ?? 0

		discover()

		await flush()

		// A SIGSTOP'd child ignores SIGTERM; without the SIGCONT it would linger forever.
		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGCONT')

		expect(child?.killed).toBe(true)

		expect(get('web')).toBeUndefined()
	})
})

describe('shutdown', () => {
	it('terminates running children', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		await store.shutdown()

		expect(child?.killed).toBe(true)
	})

	it('ignores further output after shutdown', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		await store.shutdown()

		const before = logs('web').length

		child?.out('late output\n')

		expect(logs('web').length).toBe(before)
	})

	it('wakes a paused process before terminating it so SIGTERM is honored', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		store.pauseProcess('web')

		const pid = child?.pid ?? 0

		// A SIGSTOP'd child ignores SIGTERM; without the SIGCONT it would only die after the
		// SIGKILL grace period, so quitting a paused process would hang for seconds.
		await store.shutdown()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGCONT')

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-pid, 'SIGTERM')

		expect(child?.killed).toBe(true)
	})

	it('does not spawn apps after shutdown begins mid-startup', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		// lib settles, releasing the package gate — but spawnAll's continuation (which spawns
		// the app) is queued as a microtask and hasn't run yet.
		childFor('lib')?.out('Watching for changes\n')

		// Quit in exactly that window. The app must not be spawned into a torn-down store,
		// where nothing would ever reap it.
		const done = store.shutdown()

		await flush()

		await done

		expect(childFor('web')).toBeUndefined()
	})

	it('killAllSync SIGKILLs every running child group synchronously', async () => {
		// Two apps (no package gate) so both spawn before start() resolves.
		hoisted.discovered.current = [
			{ name: 'web', kind: 'app', deps: [] },
			{ name: 'api', kind: 'app', deps: [] },
		]

		store = makeStore()

		await store.start()

		const web = childFor('web')

		const api = childFor('api')

		const webPid = web?.pid ?? 0

		const apiPid = api?.pid ?? 0

		// Synchronous backstop for a process-exit hook: no await, every group force-killed.
		store.killAllSync()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-webPid, 'SIGKILL')

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-apiPid, 'SIGKILL')

		expect(web?.killed).toBe(true)

		expect(api?.killed).toBe(true)
	})

	it('killAllSync skips an already-exited child so a reused pid is never signalled', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		const pid = child?.pid ?? 0

		// The child has already exited (and been reaped); its pid may now belong to something
		// else, so the backstop must not signal it.
		child?.exit(0)

		vi.mocked(process.kill).mockClear()

		store.killAllSync()

		expect(vi.mocked(process.kill)).not.toHaveBeenCalledWith(-pid, 'SIGKILL')
	})
})

describe('process-group ownership', () => {
	const GATED_WEB: Workspace = { name: 'web', kind: 'app', deps: ['lib'] }

	it('does not spawn an app removed while the package gate is closed', async () => {
		hoisted.discovered.current = [LIB, GATED_WEB]

		store = makeStore({ watch: true })

		await store.start()

		discover(LIB)

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		// A child spawned here would have no entry, so nothing would ever reap it.
		expect(spawnCount('web')).toBe(0)
	})

	it('does not spawn an app twice when it is re-added while the package gate is closed', async () => {
		hoisted.discovered.current = [LIB, GATED_WEB]

		store = makeStore({ watch: true })

		await store.start()

		discover(LIB)

		discover(LIB, GATED_WEB)

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		expect(spawnCount('web')).toBe(1)
	})

	it('does not start an app stopped by hand while the package gate is closed', async () => {
		hoisted.discovered.current = [LIB, GATED_WEB]

		store = makeStore()

		await store.start()

		store.stopProcess('web')

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		expect(spawnCount('web')).toBe(0)

		expect(get('web')?.status).toBe('stopped')
	})

	it('does not respawn after the fsevents rebuild when a restart already did', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		store.restartProcess('web')

		expect(spawnCount('web')).toBe(2)

		rebuild?.exit(0)

		await flush()

		expect(spawnCount('web')).toBe(2)
	})

	it('does not respawn after the fsevents rebuild when the process was stopped', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		store.stopProcess('web')

		rebuild?.exit(0)

		await flush()

		expect(spawnCount('web')).toBe(1)

		expect(get('web')?.status).toBe('stopped')
	})

	it('waits on and signals a group whose leader exited while its stdio is still open', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		if (!child) throw new Error('no child')

		// The pnpm wrapper exits on SIGTERM but a grandchild keeps the pipes open.
		child.deferClose = true

		store.stopProcess('web')

		vi.mocked(process.kill).mockClear()

		let done = false

		const shutdown = store.shutdown().then(() => {
			done = true
		})

		await flush()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-child.pid, 'SIGTERM')

		expect(done).toBe(false)

		child.closeNow()

		await shutdown

		expect(done).toBe(true)
	})

	it('reaches a removed workspace that is still draining on quit', async () => {
		store = makeStore({ watch: true })

		await store.start()

		const child = childFor('web')

		if (!child) throw new Error('no child')

		child.deferClose = true

		discover()

		vi.mocked(process.kill).mockClear()

		store.killAllSync()

		expect(vi.mocked(process.kill)).toHaveBeenCalledWith(-child.pid, 'SIGKILL')

		child.closeNow()
	})

	it('releases the package gate when shutdown begins mid-startup', async () => {
		hoisted.discovered.current = [LIB, GATED_WEB]

		store = makeStore()

		await store.start()

		const lib = childFor('lib')

		if (!lib) throw new Error('no child')

		// Hold lib's close so its status stays `building` through the shutdown.
		lib.deferClose = true

		const done = store.shutdown()

		lib.closeNow()

		await done

		await flush()

		expect(spawnCount('web')).toBe(0)
	})
})

describe('edge cases and guards', () => {
	it('clears a pending error recovery when a good status follows', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('[ERROR] transient\n')

		expect(get('web')?.status).toBe('error')

		// A good line cancels the scheduled recovery and adopts the new status immediately.
		child?.out('Watching for changes\n')

		expect(get('web')?.status).toBe('watching')

		vi.advanceTimersByTime(5000)

		expect(get('web')?.status).toBe('watching')
	})

	it('marks a process errored when its child emits an error event', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.emit('error', new Error('spawn ENOENT'))

		expect(get('web')?.status).toBe('error')
	})

	it('notifies dependents when a package enters the error state', async () => {
		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		store = makeStore()

		await store.start()

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		childFor('lib')?.exit(1)

		expect(logs('web').some((l) => l.includes('dependency lib entered error state'))).toBe(true)
	})

	it('ignores all controls once shutdown has begun', async () => {
		store = makeStore()

		await store.start()

		await store.shutdown()

		const count = spawnCount('web')

		store.stopProcess('web')
		store.restartProcess('web')
		store.pauseProcess('web')
		store.resumeProcess('web')
		store.killProcess('web')

		expect(spawnCount('web')).toBe(count)
	})

	it('treats stopping an already-stopped process as a quiet no-op', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(0)

		expect(get('web')?.status).toBe('stopped')

		const logsBefore = logs('web').length

		store.stopProcess('web')

		// No live child, so no "stopping..." note is appended.
		expect(logs('web').length).toBe(logsBefore)

		expect(get('web')?.status).toBe('stopped')
	})

	it('adopts changed dependencies of an existing workspace on a watch event', async () => {
		hoisted.discovered.current = [LIB, APP]

		store = makeStore({ watch: true })

		await store.start()

		childFor('lib')?.out('Watching for changes\n')

		await flush()

		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		hoisted.watchOnChange.current?.()

		expect(get('web')?.workspace.deps).toEqual(['lib'])

		// Dependency warnings follow the new graph.
		childFor('lib')?.exit(1)

		expect(logs('web').some((l) => l.includes('dependency lib entered error state'))).toBe(true)
	})

	it('adopts a changed declared port of an existing workspace on a watch event', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true })

		await store.start()

		hoisted.discovered.current = [{ ...APP, port: 3001 }]

		hoisted.watchOnChange.current?.()

		expect(get('web')?.workspace.port).toBe(3001)
	})

	it('re-sorts in dependency order on a watch event when order is "run"', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true, order: 'run' })

		await store.start()

		hoisted.discovered.current = [LIB, { name: 'web', kind: 'app', deps: ['lib'] }]

		hoisted.watchOnChange.current?.()

		await flush()

		// Run order puts packages ahead of the apps that depend on them.
		const names = store.getSnapshot().map((p) => p.workspace.name)

		expect(names).toEqual(['lib', 'web'])
	})
})

describe('metrics', () => {
	beforeEach(() => {
		// Force the `ps`-based path so the poll reads the controllable fixture.
		pinPlatform('darwin')

		hoisted.psOutput.current = ''
	})

	const psTree = (pid: number, time: string, rssKb: number): string =>
		['  PID  PPID    TIME    RSS', `${pid} 1 ${time} ${rssKb}`].join('\n')

	it('derives a bounded interval CPU from cumulative cputime deltas (no startup spike)', async () => {
		vi.useFakeTimers()

		store = makeStore({ showMetrics: true })

		await store.start()

		const pid = childFor('web')?.pid ?? 0

		hoisted.psOutput.current = psTree(pid, '0:10.00', 200_000)

		childFor('web')?.out('Watching for changes\n')

		await vi.advanceTimersByTimeAsync(1200)

		hoisted.psOutput.current = psTree(pid, '0:10.50', 200_000)

		childFor('web')?.out('Build start\n')

		await vi.advanceTimersByTimeAsync(1200)

		const metrics = get('web')?.metrics

		expect(metrics).toBeDefined()

		expect(metrics?.cpu).toBeGreaterThan(0)

		expect(metrics?.cpu).toBeLessThan(100)

		expect(metrics?.mem).toBe(200_000 * 1024)
	})

	it('clears stale metrics once a process is stopped', async () => {
		vi.useFakeTimers()

		store = makeStore({ showMetrics: true })

		await store.start()

		const pid = childFor('web')?.pid ?? 0

		hoisted.psOutput.current = psTree(pid, '0:01.00', 100_000)

		childFor('web')?.out('Watching for changes\n')

		await vi.advanceTimersByTimeAsync(1200)

		expect(get('web')?.metrics).toBeDefined()

		store.stopProcess('web')

		await vi.advanceTimersByTimeAsync(10)

		expect(get('web')?.status).toBe('stopped')

		expect(get('web')?.metrics).toBeUndefined()

		// A stopped process is no longer a sampling root, so later polls leave it blank.
		await vi.advanceTimersByTimeAsync(6000)

		expect(get('web')?.metrics).toBeUndefined()
	})

	it('clears stale metrics once a process crashes', async () => {
		vi.useFakeTimers()

		store = makeStore({ showMetrics: true })

		await store.start()

		const pid = childFor('web')?.pid ?? 0

		hoisted.psOutput.current = psTree(pid, '0:01.00', 100_000)

		childFor('web')?.out('Watching for changes\n')

		await vi.advanceTimersByTimeAsync(1200)

		expect(get('web')?.metrics).toBeDefined()

		childFor('web')?.exit(1)

		expect(get('web')?.status).toBe('error')

		expect(get('web')?.metrics).toBeUndefined()
	})
})

describe('discovery filtering', () => {
	it('narrows the spawned set to the configured filter', async () => {
		hoisted.discovered.current = [APP, LIB]

		store = makeStore({ filter: ['web'] })

		expect(await store.start()).toBe(true)

		expect(get('web')).toBeDefined()

		expect(get('lib')).toBeUndefined()
	})
})

describe('guards and races', () => {
	it('ignores a watch rediscovery that fires after shutdown', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true })

		await store.start()

		await store.shutdown()

		// A debounced fs event can still land after the watcher's close races shutdown.
		hoisted.discovered.current = [LIB]

		hoisted.watchOnChange.current?.()

		await flush()

		expect(get('lib')).toBeUndefined()
	})

	it('force-kills an already-stopped process as a quiet no-op', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(0)

		expect(get('web')?.status).toBe('stopped')

		const logsBefore = logs('web').length

		store.killProcess('web')

		await flush()

		// No live child, so neither a "killing" nor a "killed" note is appended.
		expect(get('web')?.status).toBe('stopped')

		expect(logs('web').length).toBe(logsBefore)
	})

	it('resumes a paused process whose child has since exited without signalling a dead pid', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		store.pauseProcess('web')

		const pid = child?.pid ?? 0

		// The suspended child dies anyway; its clean exit is handled as a stop.
		child?.exit(0)

		await flush()

		vi.mocked(process.kill).mockClear()

		store.resumeProcess('web')

		// Nothing live remains to continue, so no SIGCONT is sent, but the held status is still
		// restored.
		expect(vi.mocked(process.kill)).not.toHaveBeenCalledWith(-pid, 'SIGCONT')

		expect(get('web')?.status).toBe('watching')
	})

	it('does not respawn when a restart is still pending as shutdown begins', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Watching for changes\n')

		// The restart defers respawn to the child's close; shutdown flips `stopping` before that
		// close lands, so the deferred respawn must bail rather than spawn into a torn-down store.
		store.restartProcess('web')

		await store.shutdown()

		expect(spawnCount('web')).toBe(1)
	})

	it('idles a quiet process through the heartbeat the store wires up', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new Error('unreachable')
			}),
		)

		childFor('web')?.out('Local: http://localhost:3000\n')

		expect(get('web')?.status).toBe('ready')

		// Once output goes quiet past the idle threshold the heartbeat probes the URL, finds it
		// unreachable and marks it idle — exercising the store's setStatus wiring into the monitor.
		await vi.advanceTimersByTimeAsync(310_000)

		expect(get('web')?.status).toBe('idle')
	})

	it('does not resurrect a process whose recovery timer fires after it has stopped', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('[ERROR] transient\n')

		expect(get('web')?.status).toBe('error')

		// A clean exit stops the process but leaves the pending error-recovery timer armed.
		child?.exit(0)

		expect(get('web')?.status).toBe('stopped')

		vi.advanceTimersByTime(5000)

		// The timer fires against a no-longer-errored process and must leave it alone.
		expect(get('web')?.status).toBe('stopped')
	})

	it('recovers an error with no prior good status to ready', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		// The very first line is an error, so no good status was ever recorded; recovery has
		// nothing to restore to and falls back to `ready`.
		childFor('web')?.out('[ERROR] boom\n')

		expect(get('web')?.status).toBe('error')

		vi.advanceTimersByTime(5000)

		childFor('web')?.out('still serving\n')

		expect(get('web')?.status).toBe('ready')
	})
})

describe('port conflicts', () => {
	const WEB_3000: Workspace = { ...APP, port: 3000 }

	const API: Workspace = { name: 'api', kind: 'service', deps: [] }

	it('starts a workspace with no known port at once', async () => {
		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		expect(spawnCount('web')).toBe(1)
	})

	it('starts a workspace once its declared port is found free', async () => {
		hoisted.discovered.current = [WEB_3000]

		store = makeStore()

		await store.start()

		await flush()

		expect(spawnCount('web')).toBe(1)

		expect(get('web')?.conflict).toBeUndefined()
	})

	it('holds a workspace whose port is taken, then starts it when the port frees', async () => {
		vi.useFakeTimers()

		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, { pid: 4123, pgid: 4100, command: 'node /srv/old/server.js' })

		store = makeStore()

		await store.start()

		await vi.advanceTimersByTimeAsync(0)

		expect(spawnCount('web')).toBe(0)

		expect(get('web')?.status).toBe('conflict')

		expect(get('web')?.conflict).toEqual({ port: 3000, holder: 'node (pid 4123)' })

		expect(logs('web').at(-1)).toBe(
			'[hlidskjalf] port 3000 is in use by node /srv/old/server.js (pid 4123); waiting for it to free',
		)

		// Still taken on the next check: no new note, no second lookup.
		await vi.advanceTimersByTimeAsync(2000)

		expect(spawnCount('web')).toBe(0)

		expect(hoisted.lookups.current).toBe(1)

		expect(logs('web').filter((l) => l.includes('in use'))).toHaveLength(1)

		hoisted.busyPorts.delete(3000)

		await vi.advanceTimersByTimeAsync(2000)

		expect(spawnCount('web')).toBe(1)

		expect(get('web')?.status).toBe('building')

		expect(get('web')?.conflict).toBeUndefined()

		expect(logs('web')).toContain('[hlidskjalf] port 3000 is free, starting')
	})

	it('takes a config port over the declared one, and skips the check for false', async () => {
		hoisted.discovered.current = [WEB_3000, { ...API, port: 4000 }]

		hoisted.busyPorts.add(3000)

		hoisted.busyPorts.add(5000)

		store = makeStore({ ports: { web: false, api: 5000 } })

		await store.start()

		await flush()

		expect(spawnCount('web')).toBe(1)

		expect(spawnCount('api')).toBe(0)

		expect(get('api')?.conflict?.port).toBe(5000)
	})

	it('names a sibling workspace whose process group holds the port', async () => {
		hoisted.discovered.current = [API, WEB_3000]

		let release = () => {}

		hoisted.probeGate.current = new Promise<void>((resolve) => {
			release = resolve
		})

		store = makeStore()

		await store.start()

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, { pid: 9999, pgid: childFor('api')?.pid, command: 'node api.js' })

		release()

		await flush()

		expect(get('web')?.conflict).toEqual({ port: 3000, holder: 'workspace api' })
	})

	it("names a stranger's process by its program, even when it reports a process group", async () => {
		hoisted.discovered.current = [WEB_3000, API]

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, {
			pid: 4242,
			pgid: 4242,
			command: '/usr/bin/python3 -m http.server 3000',
		})

		store = makeStore()

		await store.start()

		await flush()

		// api runs in a group of ours, but not the one holding the port.
		expect(childFor('api')).toBeDefined()

		expect(get('web')?.conflict).toEqual({ port: 3000, holder: 'python3 (pid 4242)' })
	})

	it('names a group still draining after its workspace was replaced', async () => {
		hoisted.discovered.current = [API]

		store = makeStore({ watch: true })

		await store.start()

		const old = childFor('api') as InstanceType<typeof hoisted.FakeChild>

		// The removed workspace's child exits but holds its pipes, so its group stays owned.
		old.deferClose = true

		discover()

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, { pid: 9999, pgid: old.pid, command: 'node api.js' })

		discover({ ...API, port: 3000 })

		await flush()

		expect(get('api')?.conflict).toEqual({ port: 3000, holder: 'exiting process' })

		expect(logs('api').at(-1)).toContain('in use by a process hlidskjalf is stopping')

		old.closeNow()
	})

	it('holds a workspace whose running sibling declares the same port, before either binds', async () => {
		hoisted.discovered.current = [WEB_3000, { ...API, port: 3000 }]

		store = makeStore()

		await store.start()

		await flush()

		// Both probes found the port free; whichever resolved second sees its sibling running.
		const started = ['web', 'api'].filter((name) => spawnCount(name) === 1)

		expect(started).toHaveLength(1)

		const held = started[0] === 'web' ? 'api' : 'web'

		expect(get(held)?.conflict).toEqual({ port: 3000, holder: `workspace ${started[0]}` })

		expect(hoisted.lookups.current).toBe(0)
	})

	it('notes a sibling holding the port once, not on every retry', async () => {
		vi.useFakeTimers()

		hoisted.discovered.current = [WEB_3000, { ...API, port: 3000 }]

		store = makeStore()

		await store.start()

		await vi.advanceTimersByTimeAsync(0)

		const held = spawnCount('web') === 1 ? 'api' : 'web'

		const notes = () => logs(held).filter((l) => l.includes('in use by')).length

		expect(notes()).toBe(1)

		// The sibling keeps running, so each retry finds the same holder and stays quiet.
		await vi.advanceTimersByTimeAsync(6000)

		expect(get(held)?.status).toBe('conflict')

		expect(notes()).toBe(1)
	})

	it('reports an unknown holder when the lookup finds no listener', async () => {
		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		await flush()

		expect(get('web')?.conflict).toEqual({ port: 3000 })

		expect(logs('web').at(-1)).toContain('in use by another process')
	})

	it("scrubs the holder's command line before showing it", async () => {
		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, { pid: 7, command: '\x1b]0;pwned\x07\x1b[31mevil\x1b[0m --x' })

		store = makeStore()

		await store.start()

		await flush()

		expect(get('web')?.conflict?.holder).toBe('evil (pid 7)')

		expect(logs('web').at(-1)).toContain('in use by evil --x (pid 7)')
	})

	it('falls back to "process" for an empty command line', async () => {
		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		hoisted.listeners.set(3000, { pid: 7, command: '' })

		store = makeStore()

		await store.start()

		await flush()

		expect(get('web')?.conflict?.holder).toBe('process (pid 7)')
	})

	it('stops waiting when the user stops the held workspace', async () => {
		vi.useFakeTimers()

		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		await vi.advanceTimersByTimeAsync(0)

		store.stopProcess('web')

		expect(get('web')?.status).toBe('stopped')

		expect(get('web')?.conflict).toBeUndefined()

		hoisted.busyPorts.delete(3000)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(spawnCount('web')).toBe(0)
	})

	it('starts a held workspace at once on startAnyway, and ignores it otherwise', async () => {
		hoisted.discovered.current = [WEB_3000, API]

		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		await flush()

		store.startAnyway('api')

		expect(spawnCount('api')).toBe(1)

		store.startAnyway('web')

		expect(spawnCount('web')).toBe(1)

		expect(logs('web').at(-1)).toBe('[hlidskjalf] starting anyway')

		expect(get('web')?.conflict).toBeUndefined()

		await flush()

		expect(spawnCount('web')).toBe(1)
	})

	it('re-checks at once on restart', async () => {
		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		await flush()

		hoisted.busyPorts.delete(3000)

		store.restartProcess('web')

		await flush()

		expect(spawnCount('web')).toBe(1)
	})

	it('checks the port a crashed process failed to bind before respawning it', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		childFor('web')?.out('Error: listen EADDRINUSE: address already in use :::3000\n')

		hoisted.busyPorts.add(3000)

		childFor('web')?.exit(1)

		await vi.advanceTimersByTimeAsync(1000)

		expect(spawnCount('web')).toBe(1)

		expect(get('web')?.status).toBe('conflict')

		expect(get('web')?.conflict?.port).toBe(3000)
	})

	it('re-checks the port the process last served on after a restart', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.out('Local: http://localhost:5173/\n')

		hoisted.busyPorts.add(5173)

		store.restartProcess('web')

		await flush()

		await flush()

		expect(spawnCount('web')).toBe(1)

		expect(get('web')?.conflict?.port).toBe(5173)
	})

	it('drops a check that resolves after shutdown began', async () => {
		hoisted.discovered.current = [WEB_3000]

		let release = () => {}

		hoisted.probeGate.current = new Promise<void>((resolve) => {
			release = resolve
		})

		store = makeStore()

		await store.start()

		await store.shutdown()

		release()

		await flush()

		expect(spawnCount('web')).toBe(0)
	})

	it('starts a held workspace whose declared port a rediscovery dropped', async () => {
		vi.useFakeTimers()

		hoisted.discovered.current = [WEB_3000]

		hoisted.busyPorts.add(3000)

		store = makeStore({ watch: true })

		await store.start()

		await vi.advanceTimersByTimeAsync(0)

		discover(APP)

		await vi.advanceTimersByTimeAsync(2000)

		expect(spawnCount('web')).toBe(1)
	})
})

describe('child output and teardown edges', () => {
	it('logs and parses stderr like stdout', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.stderr.emit('data', Buffer.from('[ERROR] Could not resolve "./missing"\n'))

		expect(logs('web').at(-1)).toBe('[ERROR] Could not resolve "./missing"')

		expect(get('web')?.status).toBe('error')
	})

	it('absorbs an error on a stdio pipe', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Watching for changes\n')

		// EPIPE/EIO as the child's end tears down. With no listener Node would rethrow it as an
		// uncaught exception and take hlidskjalf down without shutdown.
		expect(() => child?.stdout.emit('error', new Error('EPIPE'))).not.toThrow()

		expect(() => child?.stderr.emit('error', new Error('EIO'))).not.toThrow()

		expect(get('web')?.status).toBe('watching')
	})

	it('logs a final line written without a newline before the child exits', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Error: Cannot find module "next"')

		expect(logs('web')).not.toContain('Error: Cannot find module "next"')

		child?.exit(1)

		expect(logs('web')).toContain('Error: Cannot find module "next"')
	})

	it('ignores output and errors from a replaced child still draining', async () => {
		hoisted.discovered.current = [APP]

		store = makeStore({ watch: true })

		await store.start()

		const first = childFor('web') as InstanceType<typeof hoisted.FakeChild>

		// The removed child exits but a grandchild holds its pipes open.
		first.deferClose = true

		discover()

		discover(APP)

		expect(childFor('web')).not.toBe(first)

		first.out('Error: Command failed with signal SIGTERM\n')

		first.emit('error', new Error('EPIPE'))

		expect(logs('web').some((l) => l.includes('SIGTERM'))).toBe(false)

		expect(get('web')?.status).toBe('building')

		first.closeNow()
	})

	it('wakes an idle process back to its last status when it logs again', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new Error('unreachable')
			}),
		)

		// Only a process with a URL is idled: the heartbeat probes it and finds it unreachable.
		childFor('web')?.out('Local: http://localhost:3000\n')

		childFor('web')?.out('Watching for changes\n')

		await vi.advanceTimersByTimeAsync(310_000)

		expect(get('web')?.status).toBe('idle')

		childFor('web')?.out('GET / 200 in 12ms\n')

		expect(get('web')?.status).toBe('watching')
	})

	it('ends a pending fsevents rebuild on shutdown without respawning after it', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		await store.shutdown()

		expect(rebuild?.lastSignal).toBe('SIGTERM')

		await flush()

		expect(spawnCount('web')).toBe(1)
	})

	it('killAllSync SIGKILLs a pending fsevents rebuild, tolerating one already gone', async () => {
		store = makeStore()

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		vi.spyOn(rebuild as InstanceType<typeof hoisted.FakeChild>, 'kill').mockImplementationOnce(
			() => {
				throw new Error('ESRCH')
			},
		)

		expect(() => store.killAllSync()).not.toThrow()

		expect(rebuild?.kill).toHaveBeenCalledWith('SIGKILL')
	})

	it('does not respawn a crashed workspace replaced during its fsevents rebuild', async () => {
		store = makeStore({ watch: true })

		await store.start()

		childFor('web')?.exit(1, 'SIGABRT')

		const rebuild = hoisted.spawned.find((c) => c.args[0] === 'rebuild')

		// Removed and re-added while the rebuild runs: the new entry spawned its own child.
		discover()

		discover(APP)

		expect(spawnCount('web')).toBe(2)

		rebuild?.exit(0)

		await flush()

		expect(spawnCount('web')).toBe(2)
	})

	it('ignores startAnyway once shutdown has begun', async () => {
		hoisted.discovered.current = [{ ...APP, port: 3000 }]

		hoisted.busyPorts.add(3000)

		store = makeStore()

		await store.start()

		await flush()

		expect(get('web')?.status).toBe('conflict')

		await store.shutdown()

		store.startAnyway('web')

		expect(spawnCount('web')).toBe(0)
	})
	it('keeps the port it knows when an in-use line names none', async () => {
		vi.useFakeTimers()

		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Local: http://localhost:3000\n')

		child?.out('Error: listen EADDRINUSE\n')

		child?.exit(1)

		hoisted.busyPorts.add(3000)

		// The respawn is still checked against the port the URL named.
		await vi.advanceTimersByTimeAsync(1000)

		expect(get('web')?.status).toBe('conflict')

		expect(get('web')?.conflict?.port).toBe(3000)
	})

	it('picks up a URL that changes while the status stays the same', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web')

		child?.out('Local: http://localhost:3000\n')

		child?.out('Local: http://localhost:3001\n')

		expect(get('web')?.status).toBe('ready')

		expect(get('web')?.url).toBe('http://localhost:3001')
	})

	it('stops owning a child that failed to spawn', async () => {
		store = makeStore()

		await store.start()

		const child = childFor('web') as InstanceType<typeof hoisted.FakeChild>

		// ENOENT: the spawn never ran, so there is no pid and no group to kill later.
		Object.assign(child, { pid: undefined })

		child.emit('error', new Error('spawn pnpm ENOENT'))

		expect(get('web')?.status).toBe('error')

		store.killAllSync()

		expect(child.lastSignal).toBeNull()
	})
})
