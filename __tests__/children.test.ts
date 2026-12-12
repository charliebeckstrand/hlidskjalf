import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { escalateKill, isRunning, killTree, killTreeSync } from '../src/store/children.js'

const platformMock = vi.hoisted(() => ({
	windows: false,
	killTreeByPid: vi.fn((_pid: number, _signal: string) => true),
	killTreeByPidSync: vi.fn((_pid: number) => true),
}))

// children.ts decides *whether* a pid may be targeted; the platform module does the killing.
// On POSIX the real group signal is exercised through process.kill; the Windows branch is
// stubbed here and its taskkill calls tested in platform.test.ts.
vi.mock('../src/platform/index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../src/platform/index.js')>()

	return {
		...actual,
		isWindows: () => platformMock.windows,
		killTreeByPid: (pid: number, signal: NodeJS.Signals) =>
			platformMock.windows
				? platformMock.killTreeByPid(pid, signal)
				: actual.killTreeByPid(pid, signal),
		killTreeByPidSync: (pid: number) =>
			platformMock.windows ? platformMock.killTreeByPidSync(pid) : actual.killTreeByPidSync(pid),
	}
})

// A minimal ChildProcess stand-in: only the fields these helpers read.
function fakeChild(over: Partial<ChildProcess> = {}): ChildProcess {
	return {
		pid: 4321,
		exitCode: null,
		signalCode: null,
		kill: vi.fn(() => true),
		...over,
	} as ChildProcess
}

const realPlatform = process.platform

beforeEach(() => {
	// The POSIX cases assert negative-pid group signals; pin them so they hold on Windows too.
	Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })

	platformMock.windows = false
})

afterEach(() => {
	Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })

	vi.useRealTimers()

	vi.restoreAllMocks()
})

describe('isRunning', () => {
	it('is false for a missing child and true only while neither exit nor signal is set', () => {
		expect(isRunning(null)).toBe(false)

		expect(isRunning(undefined)).toBe(false)

		expect(isRunning(fakeChild())).toBe(true)

		expect(isRunning(fakeChild({ exitCode: 0 }))).toBe(false)

		expect(isRunning(fakeChild({ signalCode: 'SIGTERM' }))).toBe(false)
	})
})

describe('killTree', () => {
	it('signals the whole process group with a negative pid', () => {
		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		const child = fakeChild()

		killTree(child, 'SIGTERM')

		expect(kill).toHaveBeenCalledWith(-4321, 'SIGTERM')

		expect(child.kill).not.toHaveBeenCalled()
	})

	it('falls back to the bare child when the group is already gone', () => {
		vi.spyOn(process, 'kill').mockImplementation(() => {
			throw new Error('ESRCH')
		})

		const child = fakeChild()

		killTree(child, 'SIGKILL')

		expect(child.kill).toHaveBeenCalledWith('SIGKILL')
	})

	it('swallows a kill that throws because the child is already dead', () => {
		vi.spyOn(process, 'kill').mockImplementation(() => {
			throw new Error('ESRCH')
		})

		const child = fakeChild({
			pid: undefined,
			kill: vi.fn(() => {
				throw new Error('ESRCH')
			}) as unknown as ChildProcess['kill'],
		})

		expect(() => killTree(child, 'SIGTERM')).not.toThrow()
	})
})

describe('escalateKill', () => {
	it('SIGKILLs the group if the child has not exited within the grace period', () => {
		vi.useFakeTimers()

		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		const child = fakeChild()

		escalateKill(child)

		vi.advanceTimersByTime(5000)

		expect(kill).toHaveBeenCalledWith(-4321, 'SIGKILL')
	})

	it('SIGKILLs the group even when the direct child already exited by code', () => {
		vi.useFakeTimers()

		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		// The direct child reported an exit code, but the caller only cancels this timer on
		// `close`; its firing means the group hasn't finished exiting (a surviving grandchild
		// still holds the pipes), so the whole group must be force-killed regardless.
		escalateKill(fakeChild({ exitCode: 0 }))

		vi.advanceTimersByTime(5000)

		expect(kill).toHaveBeenCalledWith(-4321, 'SIGKILL')
	})

	it('returns a timer the caller can cancel before the grace period elapses', () => {
		vi.useFakeTimers()

		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		const timer = escalateKill(fakeChild())

		clearTimeout(timer)

		vi.advanceTimersByTime(5000)

		expect(kill).not.toHaveBeenCalled()
	})
})

describe('killTreeSync', () => {
	it('SIGKILLs the whole group on POSIX', () => {
		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		killTreeSync(fakeChild())

		expect(kill).toHaveBeenCalledWith(-4321, 'SIGKILL')
	})

	it('falls back to the bare child when the group is already gone', () => {
		vi.spyOn(process, 'kill').mockImplementation(() => {
			throw new Error('ESRCH')
		})

		const child = fakeChild()

		killTreeSync(child)

		expect(child.kill).toHaveBeenCalledWith('SIGKILL')
	})
})

describe('on Windows', () => {
	beforeEach(() => {
		platformMock.windows = true

		platformMock.killTreeByPid.mockClear()

		platformMock.killTreeByPidSync.mockClear()
	})

	it('kills a live child through its pid tree', () => {
		const child = fakeChild()

		killTree(child, 'SIGTERM')

		killTreeSync(child)

		expect(platformMock.killTreeByPid).toHaveBeenCalledWith(4321, 'SIGTERM')

		expect(platformMock.killTreeByPidSync).toHaveBeenCalledWith(4321)

		expect(child.kill).not.toHaveBeenCalled()
	})

	it('never targets the pid of an exited child, which Windows may already have reused', () => {
		const child = fakeChild({ exitCode: 1 })

		killTree(child, 'SIGKILL')

		killTreeSync(child)

		expect(platformMock.killTreeByPid).not.toHaveBeenCalled()

		expect(platformMock.killTreeByPidSync).not.toHaveBeenCalled()

		expect(child.kill).toHaveBeenCalledWith('SIGKILL')
	})

	it('drops our pipe ends on escalation so a survivor cannot hold close back', () => {
		vi.useFakeTimers()

		const stdout = { destroy: vi.fn() }

		const stderr = { destroy: vi.fn() }

		escalateKill(fakeChild({ exitCode: 0, stdout, stderr } as unknown as Partial<ChildProcess>))

		vi.advanceTimersByTime(5000)

		expect(stdout.destroy).toHaveBeenCalled()

		expect(stderr.destroy).toHaveBeenCalled()
	})
})
