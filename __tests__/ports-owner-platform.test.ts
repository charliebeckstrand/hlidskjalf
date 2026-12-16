import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findListener } from '../src/ports/owner.js'

// The non-Linux paths, driven by canned `lsof`/`ps`/`netstat`/`tasklist` output: CI runs on Linux, where the real
// lookup reads /proc instead (ports-owner.test.ts).
const exec = {
	lsof: '',
	ps: '',
	netstat: '',
	tasklist: '',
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
		else if (file.endsWith('\\NETSTAT.EXE')) cb(null, exec.netstat)
		else if (file.endsWith('\\tasklist.exe')) cb(null, exec.tasklist)
		else cb(new Error(`unexpected execFile: ${file}`), '')
	},
}))

// A fake /proc for the Linux path: paths map to file contents, dirs to their entries, and fd
// links to their targets. Anything absent rejects, as a vanished or unreadable path does.
const proc = vi.hoisted(() => ({
	files: new Map<string, string>(),
	dirs: new Map<string, string[]>(),
	links: new Map<string, string>(),
}))

vi.mock('node:fs/promises', () => {
	const missing = (path: string) =>
		Promise.reject(Object.assign(new Error(`EACCES: ${path}`), { code: 'EACCES' }))

	return {
		readFile: (path: string) => {
			const content = proc.files.get(path)

			return content === undefined ? missing(path) : Promise.resolve(content)
		},
		readdir: (path: string) => {
			const entries = proc.dirs.get(path)

			return entries === undefined ? missing(path) : Promise.resolve(entries)
		},
		readlink: (path: string) => {
			const target = proc.links.get(path)

			return target === undefined ? missing(path) : Promise.resolve(target)
		},
	}
})

const realPlatform = process.platform

function setPlatform(value: string): void {
	Object.defineProperty(process, 'platform', { value, configurable: true })
}

beforeEach(() => {
	exec.lsof = ''

	exec.ps = ''

	exec.netstat = ''

	exec.tasklist = ''

	exec.calls = []

	proc.files.clear()

	proc.dirs.clear()

	proc.links.clear()
})

afterEach(() => {
	setPlatform(realPlatform)

	vi.unstubAllEnvs()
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

describe('findListener on Linux', () => {
	/** A /proc/net/tcp table with one socket listening on 127.0.0.1:3000 (0x0BB8). */
	const TCP = [
		'  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
		'   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55555 1',
	].join('\n')

	/** Make `pid` hold the listening socket on fd 21, beside an unrelated fd 0. */
	function holder(pid: number, cmdline: string, comm = 'node\n'): void {
		proc.dirs.set(`/proc/${pid}/fd`, ['0', '21'])

		proc.links.set(`/proc/${pid}/fd/0`, '/dev/null')

		proc.links.set(`/proc/${pid}/fd/21`, 'socket:[55555]')

		proc.files.set(`/proc/${pid}/cmdline`, cmdline)

		proc.files.set(`/proc/${pid}/comm`, comm)

		proc.files.set(`/proc/${pid}/stat`, `${pid} (node) S 1 4090 4090 0 -1`)
	}

	beforeEach(() => {
		setPlatform('linux')

		proc.files.set('/proc/net/tcp', TCP)

		proc.dirs.set('/proc', ['1', '4123', 'self', 'net'])
	})

	it('matches the socket inode to the pid whose fd holds it', async () => {
		holder(4123, 'node\0server.js\0')

		expect(await findListener(3000)).toEqual({ pid: 4123, pgid: 4090, command: 'node server.js' })
	})

	it('falls back to comm when the cmdline is empty', async () => {
		// A process that cleared its argv (or a zombie) reads an empty cmdline.
		holder(4123, '', 'python3\n')

		expect(await findListener(3000)).toMatchObject({ pid: 4123, command: 'python3' })
	})

	it("skips pids whose fds can't be read and fds that close mid-scan", async () => {
		// pid 1 is another user's: its fd dir refuses. 4123's first fd closes before readlink.
		holder(4123, 'node\0server.js\0')

		proc.links.delete('/proc/4123/fd/0')

		expect(await findListener(3000)).toMatchObject({ pid: 4123 })
	})

	it('returns undefined when the only holder is a process it cannot inspect', async () => {
		// The socket listens, but no readable fd table owns it: a system service, say.
		expect(await findListener(3000)).toBeUndefined()
	})

	it('returns undefined for a port no socket listens on, even with a readable holder', async () => {
		holder(4123, 'node\0server.js\0')

		expect(await findListener(3001)).toBeUndefined()
	})

	it('returns undefined when /proc cannot be listed', async () => {
		proc.dirs.delete('/proc')

		expect(await findListener(3000)).toBeUndefined()
	})
})

describe('findListener on Windows', () => {
	beforeEach(() => setPlatform('win32'))

	it('asks netstat for the listener and tasklist for its image, both from System32', async () => {
		vi.stubEnv('SystemRoot', 'C:\\Windows')

		exec.netstat = [
			'  Proto  Local Address          Foreign Address        State           PID',
			'  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       4123',
		].join('\r\n')

		exec.tasklist = '"node.exe","4123","Console","1","45,000 K"\r\n'

		expect(await findListener(3000)).toEqual({ pid: 4123, command: 'node.exe' })

		expect(exec.calls).toEqual([
			['C:\\Windows\\System32\\NETSTAT.EXE', '-ano'],
			['C:\\Windows\\System32\\tasklist.exe', '/FI', 'PID eq 4123', '/FO', 'CSV', '/NH'],
		])
	})

	it('keeps the pid when tasklist cannot name the process', async () => {
		exec.netstat = '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       4\r\n'

		exec.tasklist = 'INFO: No tasks are running which match the specified criteria.\r\n'

		expect(await findListener(3000)).toEqual({ pid: 4, command: '' })
	})

	it('returns undefined without running tasklist when nothing listens', async () => {
		expect(await findListener(3000)).toBeUndefined()

		expect(exec.calls).toHaveLength(1)
	})
})

describe('findListener elsewhere', () => {
	it('has no lookup on other platforms', async () => {
		setPlatform('freebsd')

		expect(await findListener(3000)).toBeUndefined()

		expect(exec.calls).toHaveLength(0)
	})
})
