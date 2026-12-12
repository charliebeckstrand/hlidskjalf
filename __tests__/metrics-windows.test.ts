import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProcessTable, PROCESS_QUERY } from '../src/metrics/windows.js'

// A stand-in PowerShell: records what's written to stdin and lets the test answer on stdout.
const shells = vi.hoisted(() => {
	const { EventEmitter } = require('node:events') as typeof import('node:events')

	class FakeStream extends EventEmitter {
		written: string[] = []

		ended = false

		setEncoding() {}

		resume() {}

		write(text: string) {
			this.written.push(text)

			return true
		}

		end() {
			this.ended = true
		}
	}

	class FakeShell extends EventEmitter {
		stdin = new FakeStream()

		stdout = new FakeStream()

		stderr = new FakeStream()

		killed = false

		file: string

		args: string[]

		constructor(file: string, args: string[]) {
			super()

			this.file = file

			this.args = args
		}

		kill() {
			this.killed = true

			return true
		}

		unref() {}

		answer(text: string) {
			this.stdout.emit('data', text)
		}
	}

	return { FakeShell, spawned: [] as InstanceType<typeof FakeShell>[] }
})

vi.mock('node:child_process', () => ({
	spawn: (file: string, args: string[]) => {
		const shell = new shells.FakeShell(file, args)

		shells.spawned.push(shell)

		return shell
	},
}))

const END = '__hlidskjalf_end__'

const realSystemRoot = process.env.SystemRoot

beforeEach(() => {
	shells.spawned.length = 0

	process.env.SystemRoot = 'C:\\Windows'
})

afterEach(() => {
	if (realSystemRoot === undefined) delete process.env.SystemRoot
	else process.env.SystemRoot = realSystemRoot

	vi.useRealTimers()
})

describe('createProcessTable', () => {
	it('opens one hidden PowerShell lazily and reuses it for every read', async () => {
		const table = createProcessTable()

		expect(shells.spawned).toHaveLength(0)

		const first = table.read(1000)

		const shell = shells.spawned[0]

		expect(shell?.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')

		expect(shell?.args).toContain('-NoProfile')

		expect(shell?.stdin.written).toEqual([`${PROCESS_QUERY}\n`])

		// An answer split across chunks resolves only once its end marker arrives.
		shell?.answer('100 1 0 2048\r\n101 100')

		shell?.answer(` 0 1024\r\n${END}\r\n`)

		await expect(first).resolves.toBe('100 1 0 2048\r\n101 100 0 1024\r\n')

		const second = table.read(1000)

		shell?.answer(`200 1 0 4096\r\n${END}\r\n`)

		await expect(second).resolves.toBe('200 1 0 4096\r\n')

		expect(shells.spawned).toHaveLength(1)

		table.close()

		expect(shell?.killed).toBe(true)

		expect(shell?.stdin.ended).toBe(true)
	})

	it('refuses a second read while one is in flight', async () => {
		const table = createProcessTable()

		const first = table.read(1000)

		await expect(table.read(1000)).rejects.toThrow(/in flight/)

		table.close()

		await expect(first).rejects.toThrow(/closed/)
	})

	it('kills a session that times out and opens a fresh one for the next read', async () => {
		vi.useFakeTimers()

		const table = createProcessTable()

		const read = table.read(5000)

		const rejected = expect(read).rejects.toThrow(/closed/)

		vi.advanceTimersByTime(5000)

		await rejected

		expect(shells.spawned[0]?.killed).toBe(true)

		// A late answer from the killed session is ignored.
		shells.spawned[0]?.answer(`1 0 0 0\r\n${END}\r\n`)

		const next = table.read(5000)

		expect(shells.spawned).toHaveLength(2)

		table.close()

		await expect(next).rejects.toThrow(/closed/)
	})

	it('fails the read in flight when the session exits or errors, then reopens', async () => {
		const table = createProcessTable()

		const first = table.read(1000)

		shells.spawned[0]?.emit('close', 1)

		await expect(first).rejects.toThrow(/ended/)

		const second = table.read(1000)

		expect(shells.spawned).toHaveLength(2)

		shells.spawned[1]?.emit('error', new Error('ENOENT'))

		await expect(second).rejects.toThrow(/ended/)

		// Events from a session already replaced are ignored.
		shells.spawned[0]?.emit('close', 1)

		table.close()
	})
	it('absorbs a stdio error so a dying session cannot crash the process', async () => {
		const table = createProcessTable()

		const read = table.read(1000)

		const shell = shells.spawned[0]

		// EPIPE on a write to a PowerShell that already exited; an 'error' with no listener
		// would be rethrown as an uncaught exception. The 'close' that follows fails the read.
		for (const stream of [shell?.stdin, shell?.stdout, shell?.stderr]) {
			expect(() => stream?.emit('error', new Error('EPIPE'))).not.toThrow()
		}

		shell?.emit('close', 1)

		await expect(read).rejects.toThrow(/ended/)
	})
})
