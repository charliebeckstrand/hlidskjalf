import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	isWindows,
	killTreeByPid,
	killTreeByPidSync,
	ownGroupOptions,
	resolveInvocation,
	supportsSuspend,
} from '../src/platform/index.js'

const cp = vi.hoisted(() => {
	const { EventEmitter } = require('node:events') as typeof import('node:events')

	class FakeKiller extends EventEmitter {
		unref = vi.fn()
	}

	return {
		FakeKiller,
		spawned: [] as { file: string; args: string[]; killer: InstanceType<typeof FakeKiller> }[],
		syncResult: { status: 0 as number | null, error: undefined as Error | undefined },
		syncCalls: [] as { file: string; args: string[] }[],
	}
})

vi.mock('node:child_process', () => ({
	spawn: (file: string, args: string[]) => {
		const killer = new cp.FakeKiller()

		cp.spawned.push({ file, args, killer })

		return killer
	},
	spawnSync: (file: string, args: string[]) => {
		cp.syncCalls.push({ file, args })

		return cp.syncResult
	},
}))

const realPlatform = process.platform

const realEnv = { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec }

function pinPlatform(platform: NodeJS.Platform): void {
	Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

beforeEach(() => {
	cp.spawned.length = 0

	cp.syncCalls.length = 0

	cp.syncResult = { status: 0, error: undefined }

	process.env.SystemRoot = 'C:\\Windows'

	delete process.env.ComSpec
})

afterEach(() => {
	pinPlatform(realPlatform)

	for (const [key, value] of Object.entries(realEnv)) {
		if (value === undefined) delete process.env[key]
		else process.env[key] = value
	}

	vi.restoreAllMocks()
})

describe('on POSIX', () => {
	beforeEach(() => pinPlatform('linux'))

	it('reports the platform and suspend support', () => {
		expect(isWindows()).toBe(false)

		expect(supportsSuspend()).toBe(true)
	})

	it('runs the command directly in its own process group', () => {
		expect(resolveInvocation('pnpm', ['--filter', 'web', 'run', 'dev'])).toEqual({
			file: 'pnpm',
			args: ['--filter', 'web', 'run', 'dev'],
			options: {},
		})

		expect(ownGroupOptions()).toEqual({ detached: true })
	})

	it('signals the group by negative pid, reporting false once it is gone', () => {
		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		expect(killTreeByPid(42, 'SIGSTOP')).toBe(true)

		expect(killTreeByPidSync(42)).toBe(true)

		expect(kill.mock.calls).toEqual([
			[-42, 'SIGSTOP'],
			[-42, 'SIGKILL'],
		])

		kill.mockImplementation(() => {
			throw new Error('ESRCH')
		})

		expect(killTreeByPid(42, 'SIGTERM')).toBe(false)

		expect(cp.spawned).toEqual([])
	})
})

describe('on Windows', () => {
	beforeEach(() => pinPlatform('win32'))

	it('reports the platform and no suspend support', () => {
		expect(isWindows()).toBe(true)

		expect(supportsSuspend()).toBe(false)
	})

	it('runs the command through cmd.exe as one verbatim, hidden command line', () => {
		expect(resolveInvocation('pnpm', ['--filter', '@scope/web', 'run', 'dev'])).toEqual({
			file: 'C:\\Windows\\System32\\cmd.exe',
			args: ['/d', '/s', '/c', '"pnpm --filter @scope/web run dev"'],
			options: { windowsHide: true, windowsVerbatimArguments: true },
		})

		process.env.ComSpec = 'D:\\cmd.exe'

		expect(resolveInvocation('pnpm', ['dev']).file).toBe('D:\\cmd.exe')
	})

	it('refuses an argument cmd.exe would reinterpret', () => {
		for (const arg of ['a&b', 'a|b', '%PATH%', 'a b', '"a"', 'a^b']) {
			expect(() => resolveInvocation('pnpm', [arg])).toThrow(/unsafe argument/)
		}
	})

	it('leaves the child attached to the console', () => {
		expect(ownGroupOptions()).toEqual({})
	})

	it('force-kills the tree with taskkill for SIGTERM and SIGKILL alike', () => {
		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		expect(killTreeByPid(42, 'SIGTERM')).toBe(true)

		expect(killTreeByPid(43, 'SIGKILL')).toBe(true)

		expect(cp.spawned.map(({ file, args }) => [file, args])).toEqual([
			['C:\\Windows\\System32\\taskkill.exe', ['/pid', '42', '/T', '/F']],
			['C:\\Windows\\System32\\taskkill.exe', ['/pid', '43', '/T', '/F']],
		])

		expect(cp.spawned[0]?.killer.unref).toHaveBeenCalled()

		expect(kill).not.toHaveBeenCalled()
	})

	it('treats suspend and resume as no-ops', () => {
		expect(killTreeByPid(42, 'SIGSTOP')).toBe(true)

		expect(killTreeByPid(42, 'SIGCONT')).toBe(true)

		expect(cp.spawned).toEqual([])
	})

	it('falls back to ending the root when taskkill cannot run', () => {
		const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

		killTreeByPid(42, 'SIGTERM')

		cp.spawned[0]?.killer.emit('error', new Error('ENOENT'))

		expect(kill).toHaveBeenCalledWith(42)

		kill.mockImplementation(() => {
			throw new Error('ESRCH')
		})

		killTreeByPid(43, 'SIGTERM')

		expect(() => cp.spawned[1]?.killer.emit('error', new Error('ENOENT'))).not.toThrow()
	})

	it('kills synchronously, succeeding only on taskkill exit 0', () => {
		expect(killTreeByPidSync(42)).toBe(true)

		expect(cp.syncCalls).toEqual([
			{ file: 'C:\\Windows\\System32\\taskkill.exe', args: ['/pid', '42', '/T', '/F'] },
		])

		cp.syncResult = { status: 128, error: undefined }

		expect(killTreeByPidSync(42)).toBe(false)

		cp.syncResult = { status: null, error: new Error('ETIMEDOUT') }

		expect(killTreeByPidSync(42)).toBe(false)
	})

	it('defaults SystemRoot when the environment lacks it', () => {
		delete process.env.SystemRoot

		killTreeByPidSync(42)

		expect(cp.syncCalls[0]?.file).toBe('C:\\Windows\\System32\\taskkill.exe')
	})
})
