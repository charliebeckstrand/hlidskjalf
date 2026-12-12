import { EventEmitter } from 'node:events'
import { render as inkRender } from 'ink'
import { cleanup, render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/app.js'
import { createLogRing, type LogView, MAX_LOGS } from '../src/logs/index.js'
import type { Options, Status, WorkspaceProcess } from '../src/types.js'
import { SPINNER_FRAMES } from '../src/ui/spinner.js'

// The App owns its store (constructed in a `useState` initializer), so there is no prop seam
// to inject through. Mock the factory and hand back a fully stubbed store whose control
// methods are spies: every assertion below reads "this keystroke called that store method
// for the selected process", which is exactly the wiring `useInput` is responsible for.
const mock = vi.hoisted(() => {
	const store = {
		getSnapshot: vi.fn<() => WorkspaceProcess[]>(() => []),
		subscribe: vi.fn(() => () => {}),
		getLog: vi.fn<(name: string) => LogView | undefined>(() => undefined),
		start: vi.fn(async () => true),
		shutdown: vi.fn(async () => {}),
		killAllSync: vi.fn(),
		stopProcess: vi.fn(),
		restartProcess: vi.fn(),
		pauseProcess: vi.fn(),
		resumeProcess: vi.fn(),
		killProcess: vi.fn(),
		startAnyway: vi.fn(),
		clearLogs: vi.fn(),
	}

	return { store, createStore: vi.fn(() => store) }
})

vi.mock('../src/store/index.js', () => ({ createStore: mock.createStore }))

const options: Options = {
	root: '/repo',
	order: 'run',
	title: 'Test',
	showMetrics: false,
	watch: false,
	theme: 'bifrost',
	ports: {},
}

const ARROW_UP = '\u001B[A'
const ARROW_DOWN = '\u001B[B'
const ESC = '\u001B'
const CTRL_C = '\u0003'

function proc(name: string, status: Status = 'ready'): WorkspaceProcess {
	return { workspace: { name, kind: 'package', deps: [] }, status, logs: createLogRing(MAX_LOGS) }
}

// `useInput` reads `cursor`/`processes` from the render closure, so a state change must flush
// to a re-render before the next keystroke sees it. Yield a macrotask between writes.
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Render the App, wait past the loading phase, and return the harness plus a key-press helper. */
async function setup(processes: WorkspaceProcess[] = [proc('alpha'), proc('beta'), proc('gamma')]) {
	mock.store.getSnapshot.mockReturnValue(processes)

	const instance = render(<App options={options} />)

	const press = async (data: string) => {
		instance.stdin.write(data)

		await flush()
	}

	// `start()` resolves true, flipping phase to 'running'; wait until the Loading screen clears.
	await vi.waitFor(() => {
		expect(instance.lastFrame()).not.toContain('Discovering workspaces')
	})

	return { ...instance, press }
}

beforeEach(() => {
	mock.store.start.mockResolvedValue(true)

	mock.store.getLog.mockImplementation(() => undefined)

	// useSyncExternalStore needs a stable snapshot: the factory's default returns a fresh array on
	// every read, which re-renders forever in a test that never sets one.
	mock.store.getSnapshot.mockReturnValue([])

	// Reset shutdown to a fast resolve each test — clearAllMocks keeps implementations, so a
	// test that makes it hang (the force-quit case) must not leak that into the next.
	mock.store.shutdown.mockImplementation(async () => {})
})

afterEach(() => {
	// Unmount every rendered App so its effect cleanup detaches the SIGTERM listener it added;
	// without this the listeners pile up across tests and trip Node's max-listeners warning.
	cleanup()

	vi.clearAllMocks()
})

describe('quit', () => {
	// `q` and ctrl-c both route through `stop()`, which shuts the store down before exiting.
	// (The unmount that exit triggers also calls `shutdown`, so the count isn't asserted — the
	// real store is idempotent on `ctx.stopping`; the input layer's job is just to initiate it.)
	it('shuts down on q', async () => {
		const { press } = await setup()

		await press('q')

		expect(mock.store.shutdown).toHaveBeenCalled()
	})

	it('shuts down on ctrl-c', async () => {
		const { press } = await setup()

		await press(CTRL_C)

		expect(mock.store.shutdown).toHaveBeenCalled()
	})

	it('force-kills every child group on a second quit while shutdown is still draining', async () => {
		// Hold every shutdown open so the graceful drain never completes and the app stays
		// mounted for the second quit. (beforeEach resets this to a fast resolve.)
		mock.store.shutdown.mockImplementation(() => new Promise<void>(() => {}))

		const { press } = await setup()

		await press('q')

		// The first quit initiates a graceful shutdown; it must not force-kill yet.
		expect(mock.store.shutdown).toHaveBeenCalled()

		expect(mock.store.killAllSync).not.toHaveBeenCalled()

		// Second quit before the first shutdown resolves: don't wait it out, force the groups down.
		await press('q')

		expect(mock.store.killAllSync).toHaveBeenCalled()
	})
})

describe('help overlay', () => {
	it('toggles open with ? and captures other input until Esc', async () => {
		const { press, lastFrame } = await setup()

		await press('?')

		expect(lastFrame()).toContain('Keybindings')

		// While help is open it swallows control keys.
		await press('s')

		expect(mock.store.stopProcess).not.toHaveBeenCalled()

		await press(ESC)

		// Ink holds a lone ESC briefly in case it opens an escape sequence, then flushes it as
		// the Esc key, so the close lands after a short delay rather than on the next macrotask.
		await vi.waitFor(() => {
			expect(lastFrame()).not.toContain('Keybindings')
		})

		// Closed again: the same key now dispatches.
		await press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('alpha')
	})

	it('toggles closed with a second ?', async () => {
		const { press, lastFrame } = await setup()

		await press('?')

		expect(lastFrame()).toContain('Keybindings')

		await press('?')

		expect(lastFrame()).not.toContain('Keybindings')
	})
})

describe('navigation', () => {
	it('moves the cursor down with j and arrow keys', async () => {
		const { press } = await setup()

		await press('j')

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('beta')

		await press(ARROW_DOWN)

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenLastCalledWith('gamma')
	})

	it('moves the cursor up with k and arrow keys', async () => {
		const { press } = await setup()

		await press(ARROW_DOWN)

		await press(ARROW_DOWN)

		await press('k')

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('beta')

		await press(ARROW_UP)

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenLastCalledWith('alpha')
	})

	it('clamps at the top', async () => {
		const { press } = await setup()

		await press('k')

		await press('k')

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('alpha')
	})

	it('clamps at the bottom', async () => {
		const { press } = await setup()

		await press('j')

		await press('j')

		await press('j')

		await press('j')

		await press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('gamma')
	})
})

describe('process controls', () => {
	it('does nothing for an unmapped key, or for any key with no workspaces listed', async () => {
		const { press, unmount } = await setup()

		await press('z')

		unmount()

		const empty = await setup([])

		for (const key of ['s', 'p', 'x', 'r', 'f', 'c']) await empty.press(key)

		for (const method of [
			'stopProcess',
			'restartProcess',
			'pauseProcess',
			'resumeProcess',
			'killProcess',
			'startAnyway',
			'clearLogs',
		] as const) {
			expect(mock.store[method]).not.toHaveBeenCalled()
		}
	})

	it('maps keys to store actions on the selected process', async () => {
		const { press } = await setup()

		await press('x')

		expect(mock.store.killProcess).toHaveBeenCalledWith('alpha')

		await press('r')

		expect(mock.store.restartProcess).toHaveBeenCalledWith('alpha')

		await press('c')

		expect(mock.store.clearLogs).toHaveBeenCalledWith('alpha')

		await press('f')

		expect(mock.store.startAnyway).toHaveBeenCalledWith('alpha')
	})

	it('stops a running process and restarts a stopped one', async () => {
		const running = await setup([proc('alpha', 'ready')])

		await running.press('s')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('alpha')

		expect(mock.store.restartProcess).not.toHaveBeenCalled()

		running.unmount()

		vi.clearAllMocks()

		const stopped = await setup([proc('alpha', 'stopped')])

		await stopped.press('s')

		expect(mock.store.restartProcess).toHaveBeenCalledWith('alpha')

		expect(mock.store.stopProcess).not.toHaveBeenCalled()
	})

	it('pauses a running process and resumes a paused one', async () => {
		const running = await setup([proc('alpha', 'ready')])

		await running.press('p')

		expect(mock.store.pauseProcess).toHaveBeenCalledWith('alpha')

		expect(mock.store.resumeProcess).not.toHaveBeenCalled()

		running.unmount()

		vi.clearAllMocks()

		const paused = await setup([proc('alpha', 'paused')])

		await paused.press('p')

		expect(mock.store.resumeProcess).toHaveBeenCalledWith('alpha')

		expect(mock.store.pauseProcess).not.toHaveBeenCalled()
	})
})

// Keys typed faster than a stdin read reach `useInput` as one run of characters.
describe('keys arriving in one chunk', () => {
	it('applies each key in order, later keys seeing the cursor earlier ones moved', async () => {
		const { press } = await setup()

		await press('jjs')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('gamma')

		await press('kx')

		expect(mock.store.killProcess).toHaveBeenCalledWith('beta')
	})

	it('routes keys after ? to the help overlay', async () => {
		const { press, lastFrame } = await setup()

		await press('?s')

		expect(lastFrame()).toContain('Keybindings')

		expect(mock.store.stopProcess).not.toHaveBeenCalled()

		await press('?s')

		expect(lastFrame()).not.toContain('Keybindings')

		expect(mock.store.stopProcess).toHaveBeenCalledWith('alpha')
	})

	it('stops at q without acting on the keys after it', async () => {
		// Hold the shutdown open so the app stays mounted, as it does while children drain.
		mock.store.shutdown.mockImplementation(() => new Promise<void>(() => {}))

		const { press } = await setup()

		await press('qx')

		expect(mock.store.shutdown).toHaveBeenCalled()

		expect(mock.store.killProcess).not.toHaveBeenCalled()
	})
})

describe('empty process list', () => {
	it('ignores navigation and control keys', async () => {
		const { press } = await setup([])

		await press('j')

		await press('s')

		await press('x')

		expect(mock.store.stopProcess).not.toHaveBeenCalled()

		expect(mock.store.killProcess).not.toHaveBeenCalled()
	})
})

/**
 * Render with Ink itself on stand-in streams, for what ink-testing-library doesn't expose: the
 * error the app exits with. Stdin is redirected (`hlidskjalf < /dev/null`), which leaves `isTTY`
 * undefined rather than false.
 */
function renderBare() {
	const stdin = Object.assign(new EventEmitter(), {
		isTTY: undefined,
		setEncoding: () => {},
		setRawMode: () => {},
		read: () => null,
		ref: () => {},
		unref: () => {},
	})

	const stdout = Object.assign(new EventEmitter(), {
		columns: 100,
		rows: 40,
		// Ink waits on the write callback before settling an exit.
		write: (_data: string, done?: () => void) => {
			done?.()

			return true
		},
	})

	const instance = inkRender(<App options={options} />, {
		stdin: stdin as unknown as NodeJS.ReadStream,
		stdout: stdout as unknown as NodeJS.WriteStream,
		stderr: stdout as unknown as NodeJS.WriteStream,
		patchConsole: false,
		exitOnCtrlC: false,
	})

	return instance
}

describe('dashboard', () => {
	it("shows the selected workspace's log", async () => {
		const log = createLogRing(MAX_LOGS)

		log.push('ready on http://localhost:3000')

		mock.store.getLog.mockImplementation((name) => (name === 'alpha' ? log : undefined))

		const { lastFrame } = await setup()

		expect(lastFrame()).toContain('ready on http://localhost:3000')
	})

	it('adds CPU and MEM columns when metrics are on', async () => {
		mock.store.getSnapshot.mockReturnValue([proc('alpha')])

		const { lastFrame } = render(<App options={{ ...options, showMetrics: true }} />)

		await vi.waitFor(() => expect(lastFrame()).toContain('CPU'))

		expect(lastFrame()).toContain('MEM')
	})
})

describe('startup', () => {
	it('exits with an error when no workspace matches', async () => {
		mock.store.start.mockResolvedValue(false)

		await expect(renderBare().waitUntilExit()).rejects.toThrow('No matching workspaces found.')
	})

	it('exits with the error the store failed to start with', async () => {
		mock.store.start.mockRejectedValue(new Error('EACCES: /repo/packages'))

		await expect(renderBare().waitUntilExit()).rejects.toThrow('EACCES: /repo/packages')
	})

	it('exits with a generic error when startup rejects with a non-Error', async () => {
		mock.store.start.mockRejectedValue('boom')

		await expect(renderBare().waitUntilExit()).rejects.toThrow('startup failed')
	})
})

describe('exit backstop', () => {
	it('SIGKILLs every child group from the process exit hook, until unmounted', async () => {
		const before = new Set(process.listeners('exit'))

		const { unmount } = await setup()

		const added = process.listeners('exit').filter((l) => !before.has(l))

		expect(added).toHaveLength(1)

		// Call the hook directly: emitting a real 'exit' would run the test runner's own hooks.
		added[0]?.(0)

		expect(mock.store.killAllSync).toHaveBeenCalledTimes(1)

		unmount()

		expect(process.listeners('exit')).not.toContain(added[0])
	})
})

describe('non-TTY stdin', () => {
	it('renders read-only instead of crashing when stdin has no isTTY at all', async () => {
		mock.store.getSnapshot.mockReturnValue([proc('alpha')])

		// Ink throws the moment any input handler asks a non-TTY stdin for raw mode.
		const instance = renderBare()

		let failure: unknown

		instance.waitUntilExit().catch((err: unknown) => {
			failure = err
		})

		// Past the loading phase, so the dashboard (and its log-scroll keys) has mounted too.
		await flush()

		await flush()

		expect(failure).toBeUndefined()

		instance.unmount()
	})
})

describe('spinner', () => {
	it('turns a building row on the frame scheduler and stops when the row settles', async () => {
		const building = [proc('alpha', 'building')]

		const { lastFrame, rerender } = await setup(building)

		const glyph = () => SPINNER_FRAMES.find((g) => lastFrame()?.includes(g))

		const first = glyph()

		expect(first).toBeDefined()

		// No store change arrives: only the animation hold produces these frames.
		await vi.waitFor(() => expect(glyph()).not.toBe(first), { timeout: 1000 })

		mock.store.getSnapshot.mockReturnValue([proc('alpha', 'ready')])

		rerender(<App options={options} />)

		await vi.waitFor(() => expect(glyph()).toBeUndefined())
	})
})

describe('log search', () => {
	const BACKSPACE = '\u007F'

	async function withLog(...lines: string[]) {
		const alpha = proc('alpha')

		for (const line of lines) alpha.logs.push(line)

		mock.store.getLog.mockImplementation(((name: string) =>
			name === 'alpha' ? alpha.logs : undefined) as never)

		return setup([alpha, proc('beta')])
	}

	afterEach(() => {
		mock.store.getLog.mockImplementation(() => undefined)
	})

	it('types action keys into the open prompt instead of acting on them', async () => {
		const { press, lastFrame } = await withLog('boot', 'query ok')

		await press('/')

		await press('q')

		await press('x?')

		expect(lastFrame()).toContain('/qx?▏')

		expect(mock.store.shutdown).not.toHaveBeenCalled()

		expect(mock.store.killProcess).not.toHaveBeenCalled()

		expect(lastFrame()).not.toContain('Keybindings')
	})

	it('edits with backspace and keeps the search on Enter', async () => {
		const { press, lastFrame } = await withLog('boot', 'error one', 'ok', 'error two')

		await press('/')

		await press('errx')

		await press(BACKSPACE)

		expect(lastFrame()).toContain('/err▏')

		await press('\r')

		expect(lastFrame()).toContain('/err 2/2')

		await press('N')

		expect(lastFrame()).toContain('/err 1/2')

		await press('n')

		expect(lastFrame()).toContain('/err 2/2')

		// The prompt is closed, so action keys act again.
		await press('x')

		expect(mock.store.killProcess).toHaveBeenCalledWith('alpha')
	})

	it('reports no matches', async () => {
		const { press, lastFrame } = await withLog('boot')

		await press('/')

		await press('zzz')

		await press('\r')

		expect(lastFrame()).toContain('/zzz no matches')
	})

	it('clears with Esc, from the prompt or after Enter', async () => {
		const { press, lastFrame } = await withLog('error one')

		await press('/')

		await press('err')

		await press(ESC)

		// Ink flushes a lone ESC as the Esc key after a short hold (see the help overlay test).
		await vi.waitFor(() => {
			expect(lastFrame()).not.toContain('/err')
		})

		await press('/')

		await press('err')

		await press('\r')

		expect(lastFrame()).toContain('/err 1/1')

		await press(ESC)

		// Ink flushes a lone ESC as the Esc key after a short hold (see the help overlay test).
		await vi.waitFor(() => {
			expect(lastFrame()).not.toContain('/err')
		})
	})

	it('clears the query with ctrl-u, and types no other control key', async () => {
		const { press, lastFrame } = await withLog('error one')

		await press('/')

		await press('err')

		// ctrl-a (start of line in a shell) has no binding here, so it must not type an 'a'.
		await press('\u0001')

		expect(lastFrame()).toContain('/err▏')

		await press('\u0015')

		expect(lastFrame()).toContain('/▏')

		expect(lastFrame()).not.toContain('/err')
	})

	it('still quits on ctrl-c while the prompt is open', async () => {
		const { press } = await withLog('boot')

		await press('/')

		await press(CTRL_C)

		expect(mock.store.shutdown).toHaveBeenCalled()
	})

	it('types a run that opens the prompt into it, and steps once per n in a run', async () => {
		const { press, lastFrame } = await withLog('err 0', 'err 1', 'err 2')

		await press('/errq')

		expect(lastFrame()).toContain('/errq▏')

		expect(mock.store.shutdown).not.toHaveBeenCalled()

		await press(BACKSPACE)

		await press('\r')

		expect(lastFrame()).toContain('/err 3/3')

		await press('NN')

		expect(lastFrame()).toContain('/err 1/3')
	})
})
