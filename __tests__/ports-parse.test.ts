import { describe, expect, it } from 'vitest'
import {
	addressInUsePort,
	listeningInodes,
	parseCmdline,
	parseLsof,
	parseNetstatListener,
	parsePort,
	parsePsPgidCommand,
	parseStatPgid,
	parseTasklistImage,
	portFromEnv,
	portFromScript,
	socketInode,
} from '../src/ports/parse.js'

describe('parsePort', () => {
	it('accepts 1–65535', () => {
		expect(parsePort('1')).toBe(1)
		expect(parsePort('3000')).toBe(3000)
		expect(parsePort('65535')).toBe(65535)
	})

	it('rejects zero, out-of-range and non-numeric values', () => {
		expect(parsePort('0')).toBeUndefined()
		expect(parsePort('65536')).toBeUndefined()
		expect(parsePort('99999')).toBeUndefined()
		expect(parsePort('30a0')).toBeUndefined()
		expect(parsePort('')).toBeUndefined()
	})
})

describe('portFromScript', () => {
	it.each([
		['vite --port 5174', 5174],
		['vite --port=5174', 5174],
		['next dev -p 3001', 3001],
		['next dev -p3001', 3001],
		['PORT=4000 node server.js', 4000],
		['cross-env PORT=4000 tsx watch src/index.ts', 4000],
		["astro dev --port '4321'", 4321],
		['tsc -w & vite --port 5174', 5174],
		['(vite --port 5174)', 5174],
	])('reads %s', (script, port) => {
		expect(portFromScript(script)).toBe(port)
	})

	it.each([
		'vite',
		'tsc -p tsconfig.json',
		'vite --port $PORT',
		'node --inspect-port=9229 server.js',
		'VITE_PORT=4000 vite',
		'vite --hmr-port 24678',
		'vite --port 70000',
		'vite --port 3000abc',
	])('ignores %s', (script) => {
		expect(portFromScript(script)).toBeUndefined()
	})
})

describe('portFromEnv', () => {
	it.each([
		['PORT=3000', 3000],
		['FOO=1\nPORT=3000\nBAR=2', 3000],
		['export PORT=3000', 3000],
		['PORT="3000"', 3000],
		["PORT='3000'", 3000],
		['  PORT = 3000  # api', 3000],
	])('reads %j', (text, port) => {
		expect(portFromEnv(text)).toBe(port)
	})

	it.each(['', '# PORT=3000', 'API_PORT=3000', 'PORT=$BASE_PORT', 'PORT="3000', 'PORT=0'])(
		'ignores %j',
		(text) => {
			expect(portFromEnv(text)).toBeUndefined()
		},
	)
})

const TCP_HEADER =
	'  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'

describe('listeningInodes', () => {
	it('returns the inodes of sockets listening on the port', () => {
		const table = [
			TCP_HEADER,
			// 127.0.0.1:3000 LISTEN
			'   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0000000000000000 100 0 0 10 0',
			// 0.0.0.0:3000 ESTABLISHED — not a listener
			'   1: 00000000:0BB8 0100007F:D431 01 00000000:00000000 00:00000000 00000000  1000        0 222 1 0000000000000000 20 4 30 10 -1',
			// 127.0.0.1:5173 LISTEN — another port
			'   2: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 333 1 0000000000000000 100 0 0 10 0',
			'',
		].join('\n')

		expect(listeningInodes(table, 3000)).toEqual(['111'])
	})

	it('reads IPv6 tables', () => {
		const table = [
			TCP_HEADER,
			'   0: 00000000000000000000000001000000:0BB8 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 444 1 0000000000000000 100 0 0 10 0',
		].join('\n')

		expect(listeningInodes(table, 3000)).toEqual(['444'])
	})

	it('skips a listener with no inode (a socket in teardown)', () => {
		const table = `${TCP_HEADER}\n   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 0 1`

		expect(listeningInodes(table, 3000)).toEqual([])
	})

	it('returns nothing for an empty table', () => {
		expect(listeningInodes('', 3000)).toEqual([])
	})
})

describe('socketInode', () => {
	it('reads a socket link', () => {
		expect(socketInode('socket:[12345]')).toBe('12345')
	})

	it('ignores other links', () => {
		expect(socketInode('/dev/null')).toBeUndefined()
		expect(socketInode('pipe:[12345]')).toBeUndefined()
	})
})

describe('parseCmdline', () => {
	it('joins NUL-separated argv', () => {
		expect(parseCmdline('node\0server.js\0--port\x003000\0')).toBe('node server.js --port 3000')
	})

	it('returns empty for a kernel thread', () => {
		expect(parseCmdline('')).toBe('')
	})
})

describe('parseStatPgid', () => {
	it('reads the pgrp field', () => {
		expect(parseStatPgid('4123 (node) S 4100 4090 4090 0 -1 4194560')).toBe(4090)
	})

	it('survives a comm containing spaces and parentheses', () => {
		expect(parseStatPgid('4123 (my (weird) proc) S 4100 4090 4090 0')).toBe(4090)
	})

	it('returns undefined for a malformed line', () => {
		expect(parseStatPgid('')).toBeUndefined()
		expect(parseStatPgid('4123 (node) S')).toBeUndefined()
	})
})

describe('parsePsPgidCommand', () => {
	it('splits the group from the command line', () => {
		expect(parsePsPgidCommand('  4090 node /app/node_modules/.bin/next dev\n')).toEqual({
			pgid: 4090,
			command: 'node /app/node_modules/.bin/next dev',
		})
	})

	it('keeps the raw text when there is no leading group', () => {
		expect(parsePsPgidCommand('node\n')).toEqual({ command: 'node' })
	})
})

describe('parseLsof', () => {
	it('reads the first process', () => {
		expect(parseLsof('p4123\ncnode\nf23\nn127.0.0.1:3000\np999\ncother\n')).toEqual({
			pid: 4123,
			command: 'node',
		})
	})

	it('returns a pid without a command line when lsof omits it', () => {
		expect(parseLsof('p4123\nf23\n')).toEqual({ pid: 4123, command: '' })
	})

	it('stops at the next process if the first has no command', () => {
		expect(parseLsof('p4123\np999\ncother\n')).toEqual({ pid: 4123, command: '' })
	})

	it('returns undefined when nothing listens', () => {
		expect(parseLsof('')).toBeUndefined()
		expect(parseLsof('pnot-a-pid\n')).toBeUndefined()
	})
})

describe('parseNetstatListener', () => {
	const NETSTAT = [
		'',
		'Active Connections',
		'',
		'  Proto  Local Address          Foreign Address        State           PID',
		'  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1012',
		'  TCP    127.0.0.1:3000         127.0.0.1:52144        ESTABLISHED     7777',
		'  TCP    127.0.0.1:52144        127.0.0.1:3000         ESTABLISHED     8888',
		'  TCP    [::1]:3000             [::]:0                 LISTENING       4123',
		'  TCP    0.0.0.0:30000          0.0.0.0:0              LISTENING       5555',
		'  UDP    0.0.0.0:3000           *:*                                    6666',
	].join('\r\n')

	it('finds the listening pid, ignoring connections and UDP on the same port', () => {
		expect(parseNetstatListener(NETSTAT, 3000)).toBe(4123)
	})

	it('matches the port exactly, not by prefix', () => {
		expect(parseNetstatListener(NETSTAT, 30000)).toBe(5555)

		expect(parseNetstatListener(NETSTAT, 300)).toBeUndefined()
	})

	it('recognizes a listener by its foreign address, whatever the state is called', () => {
		const german = '  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN         4123'

		expect(parseNetstatListener(german, 3000)).toBe(4123)
	})

	it('returns undefined when nothing listens', () => {
		expect(parseNetstatListener('', 3000)).toBeUndefined()

		expect(parseNetstatListener(NETSTAT, 4000)).toBeUndefined()
	})
})

describe('parseTasklistImage', () => {
	it('reads the image name from the CSV row', () => {
		expect(parseTasklistImage('"node.exe","4123","Console","1","45,000 K"\r\n')).toBe('node.exe')
	})

	it('is empty when tasklist finds no such process', () => {
		expect(
			parseTasklistImage('INFO: No tasks are running which match the specified criteria.\r\n'),
		).toBe('')
	})
})

describe('addressInUsePort', () => {
	it.each([
		['Error: listen EADDRINUSE: address already in use :::3000', 3000],
		['Error: listen EADDRINUSE: address already in use 127.0.0.1:4000', 4000],
		["  code: 'EADDRINUSE', errno: -98, syscall: 'listen', address: '::', port: 3000", 3000],
		['error: Failed to start server. Is port 3000 in use?', 3000],
		['12:30:45 Port 8080 is already in use', 8080],
		['OSError: [Errno 98] Address already in use: 0.0.0.0:8000', 8000],
	])('reads %j', (line, port) => {
		expect(addressInUsePort(line)).toBe(port)
	})

	it.each([
		'Port 5173 is in use, trying another one...',
		'Local: http://localhost:3000/',
		'the variable is in use',
		'EADDRINUSE',
		'Port 70000 is already in use',
	])('ignores %j', (line) => {
		expect(addressInUsePort(line)).toBeUndefined()
	})
})
