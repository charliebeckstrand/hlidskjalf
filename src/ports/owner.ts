import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'
import { system32 } from '../platform/index.js'
import {
	type Listener,
	listeningInodes,
	parseCmdline,
	parseLsof,
	parseNetstatListener,
	parsePsPgidCommand,
	parseStatPgid,
	parseTasklistImage,
	socketInode,
} from './parse.js'

/** Hard cap on each `lsof`/`ps`/`netstat`/`tasklist` call, so a wedged process table can't stall a preflight. */
const EXEC_TIMEOUT_MS = 3_000

function run(file: string, args: string[]): Promise<string> {
	return new Promise((resolve) => {
		execFile(file, args, { encoding: 'utf8', timeout: EXEC_TIMEOUT_MS }, (_error, stdout) => {
			// `lsof` exits 1 when nothing matches, and a missing binary errors outright; either way
			// whatever it printed (possibly nothing) is the answer. With an encoding set, stdout is
			// a string even on failure.
			resolve(stdout)
		})
	})
}

async function readOr(path: string, fallback: string): Promise<string> {
	try {
		return await readFile(path, 'utf8')
	} catch {
		return fallback
	}
}

/**
 * Linux: match the listening socket's inode in `/proc/net/tcp{,6}` against the fd links of
 * every process we can see. Another user's process can't have its fds read without root, so
 * a port held by, say, a system service comes back undefined rather than misattributed.
 */
async function findListenerLinux(port: number): Promise<Listener | undefined> {
	const tables = await Promise.all([readOr('/proc/net/tcp', ''), readOr('/proc/net/tcp6', '')])

	const inodes = new Set(tables.flatMap((table) => listeningInodes(table, port)))

	if (inodes.size === 0) return undefined

	let entries: string[]

	try {
		entries = await readdir('/proc')
	} catch {
		return undefined
	}

	// Scan pids concurrently: each is a readdir plus a readlink per fd, and a desktop session
	// can hold tens of thousands of fds, so a sequential walk would take most of a second.
	const owners = await Promise.all(
		entries.filter((entry) => /^\d+$/.test(entry)).map((entry) => ownsInode(entry, inodes)),
	)

	const pid = owners.find((owner) => owner !== undefined)

	if (pid === undefined) return undefined

	const command =
		parseCmdline(await readOr(`/proc/${pid}/cmdline`, '')) ||
		(await readOr(`/proc/${pid}/comm`, '')).trim()

	const pgid = parseStatPgid(await readOr(`/proc/${pid}/stat`, ''))

	return { pid: Number.parseInt(pid, 10), pgid, command }
}

/** `pid` if one of its fds is a socket in `inodes`, otherwise undefined. */
async function ownsInode(pid: string, inodes: Set<string>): Promise<string | undefined> {
	let fds: string[]

	try {
		fds = await readdir(`/proc/${pid}/fd`)
	} catch {
		// Not ours to read, or gone.
		return undefined
	}

	for (const fd of fds) {
		try {
			const inode = socketInode(await readlink(`/proc/${pid}/fd/${fd}`))

			if (inode !== undefined && inodes.has(inode)) return pid
		} catch {
			// The fd closed mid-scan.
		}
	}

	return undefined
}

/** macOS: `lsof` for the pid, then `ps` for its process group and full command line. */
async function findListenerLsof(port: number): Promise<Listener | undefined> {
	const listener = parseLsof(await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc']))

	if (!listener) return undefined

	const { pgid, command } = parsePsPgidCommand(
		await run('ps', ['-o', 'pgid=', '-o', 'command=', '-p', String(listener.pid)]),
	)

	return { pid: listener.pid, pgid, command: command || listener.command }
}

/**
 * Windows: `netstat -ano` for the pid, then `tasklist` for its image name. Both resolve from
 * System32 rather than `PATH`. Windows has no process groups, so `pgid` stays undefined and
 * the holder is named by image (`node.exe`) rather than full command line, which only WMI
 * exposes and which costs a PowerShell start-up to read.
 */
async function findListenerNetstat(port: number): Promise<Listener | undefined> {
	const pid = parseNetstatListener(await run(`${system32()}\\NETSTAT.EXE`, ['-ano']), port)

	if (pid === undefined) return undefined

	const image = parseTasklistImage(
		await run(`${system32()}\\tasklist.exe`, ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']),
	)

	return { pid, command: image }
}

/**
 * The process listening on TCP `port`, or undefined when there is none or the OS won't say.
 * The single platform seam for listener lookup: Linux reads `/proc`, macOS asks `lsof`,
 * Windows asks `netstat`, and anything else has no lookup. Never throws.
 */
export async function findListener(port: number): Promise<Listener | undefined> {
	try {
		if (process.platform === 'linux') return await findListenerLinux(port)

		if (process.platform === 'darwin') return await findListenerLsof(port)

		if (process.platform === 'win32') return await findListenerNetstat(port)

		return undefined
	} catch {
		return undefined
	}
}
