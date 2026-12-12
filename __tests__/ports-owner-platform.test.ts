import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findListener } from '../src/ports/owner.js'

// The non-Linux paths, driven by canned `lsof`/`ps` output: CI runs on Linux, where the real
// lookup reads /proc instead (ports-owner.test.ts).
const exec = {
	lsof: '',
	ps: '',
	calls: [] as string[][],
}

vi.mock('node:child_process', () => ({
	execFile: (
		file: string,
		args: string[],
		_opts: unknown,
		cb: (error: Error | null, stdout: string) => void,
	) => {
		exec.calls.push([file, ...args])

		if (file === 'lsof') cb(exec.lsof ? null : new Error('exit 1'), exec.lsof)
		else if (file === 'ps') cb(null, exec.ps)
		else cb(new Error(`unexpected execFile: ${file}`), '')
	},
}))

const realPlatform = process.platform

function setPlatform(value: string): void {
	Object.defineProperty(process, 'platform', { value, configurable: true })
}

beforeEach(() => {
	exec.lsof = ''

	exec.ps = ''

	exec.calls = []
})

afterEach(() => {
	setPlatform(realPlatform)
})

describe('findListener on macOS', () => {
	beforeEach(() => setPlatform('darwin'))

	it('asks lsof for the listener and ps for its group and command line', async () => {
		exec.lsof = 'p4123\ncnode\nf23\n'

		exec.ps = ' 4090 node /app/node_modules/.bin/next dev\n'

		expect(await findListener(3000)).toEqual({
			pid: 4123,
			pgid: 4090,
			command: 'node /app/node_modules/.bin/next dev',
		})

		expect(exec.calls[0]).toEqual(['lsof', '-nP', '-iTCP:3000', '-sTCP:LISTEN', '-Fpc'])
	})

	it("falls back to lsof's command name when ps has nothing", async () => {
		exec.lsof = 'p4123\ncnode\n'

		expect(await findListener(3000)).toEqual({ pid: 4123, pgid: undefined, command: 'node' })
	})

	it('returns undefined when lsof finds no listener', async () => {
		expect(await findListener(3000)).toBeUndefined()

		expect(exec.calls).toHaveLength(1)
	})
})

describe('findListener elsewhere', () => {
	it('has no lookup on Windows yet', async () => {
		setPlatform('win32')

		expect(await findListener(3000)).toBeUndefined()

		expect(exec.calls).toHaveLength(0)
	})
})
