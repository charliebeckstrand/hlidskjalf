/**
 * Pure parsers for port resolution and listener lookup. Free of side effects so they can be
 * unit-tested without reading `.env` files, `/proc` or running `lsof`; the I/O that feeds them
 * lives in {@link ./declared.ts} and {@link ./owner.ts}.
 */

/** A TCP listener holding a port, as far as the OS lets us see it. */
export interface Listener {
	pid: number
	/**
	 * Process group, so the store can tell its own dev servers (each leads a group) from a
	 * stranger's. Undefined where the OS won't say.
	 */
	pgid?: number
	/** Command line, or the bare command name where only that is available. Untrusted. */
	command: string
}

/** Parse a decimal port, or undefined unless it is a whole number in 1–65535. */
export function parsePort(raw: string): number | undefined {
	if (!/^\d{1,5}$/.test(raw)) return undefined

	const port = Number.parseInt(raw, 10)

	return port >= 1 && port <= 65535 ? port : undefined
}

// `--port 3000`, `--port=3000`, `-p 3000`, `-p3000`, and a `PORT=3000` env prefix. The value
// must be numeric, so `tsc -p tsconfig.json` or `--port $PORT` never match. The leading
// boundary keeps `--inspect-port`/`--hmr-port` and `VITE_PORT=` from matching.
const SCRIPT_PORT =
	/(?:^|[\s;&|(])(?:--port[=\s]\s*|-p\s*|PORT=)['"]?(\d{1,5})(?=['"]?(?:$|[\s;&|)]))/

/** The port a `dev` script pins on its command line, if any. */
export function portFromScript(script: string): number | undefined {
	const match = SCRIPT_PORT.exec(script)

	return match?.[1] === undefined ? undefined : parsePort(match[1])
}

// `PORT=3000`, `export PORT=3000`, optionally quoted, with an optional trailing comment.
const ENV_PORT = /^\s*(?:export\s+)?PORT\s*=\s*(['"]?)(\d{1,5})\1\s*(?:#.*)?$/m

/** The `PORT` a dotenv file sets, if any. No other key is read. */
export function portFromEnv(text: string): number | undefined {
	const match = ENV_PORT.exec(text)

	return match?.[2] === undefined ? undefined : parsePort(match[2])
}

// TCP_LISTEN in the `st` column of /proc/net/tcp{,6}.
const TCP_LISTEN = '0A'

/**
 * Socket inodes listening on `port` in a `/proc/net/tcp` or `/proc/net/tcp6` table. Columns:
 * `sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode`, where the local
 * address ends in `:<port in hex>`.
 */
export function listeningInodes(table: string, port: number): string[] {
	const hexPort = port.toString(16).toUpperCase().padStart(4, '0')

	const inodes: string[] = []

	for (const line of table.split('\n')) {
		const fields = line.trim().split(/\s+/)

		const local = fields[1]

		const state = fields[3]

		const inode = fields[9]

		if (!local || state !== TCP_LISTEN || !inode || inode === '0') continue

		if (local.slice(local.lastIndexOf(':') + 1).toUpperCase() === hexPort) inodes.push(inode)
	}

	return inodes
}

/** Inode of a `/proc/<pid>/fd/<n>` link target such as `socket:[12345]`, or undefined. */
export function socketInode(link: string): string | undefined {
	return /^socket:\[(\d+)\]$/.exec(link)?.[1]
}

/** `/proc/<pid>/cmdline` (NUL-separated argv) as one space-joined line. */
export function parseCmdline(raw: string): string {
	return raw.replace(/\0+$/, '').split('\0').join(' ').trim()
}

/**
 * The first process in `lsof -F pc` output: a `p<pid>` line followed by its `c<command>`
 * line. Other field lines (`f`, `n`, …) are ignored.
 */
export function parseLsof(output: string): Listener | undefined {
	let pid: number | undefined

	for (const line of output.split('\n')) {
		if (line.startsWith('p')) {
			if (pid !== undefined) break

			const parsed = Number.parseInt(line.slice(1), 10)

			if (!Number.isNaN(parsed)) pid = parsed
		} else if (line.startsWith('c') && pid !== undefined) {
			return { pid, command: line.slice(1) }
		}
	}

	return pid === undefined ? undefined : { pid, command: '' }
}

/** The process group (`pgrp`) field of a `/proc/<pid>/stat` line, or undefined if malformed. */
export function parseStatPgid(stat: string): number | undefined {
	// `comm` is parenthesised and may itself contain spaces or `)`, so split after the last `)`:
	// the fields that follow are `state ppid pgrp …`.
	const pgrp = stat
		.slice(stat.lastIndexOf(')') + 1)
		.trim()
		.split(/\s+/)[2]

	return pgrp === undefined || !/^\d+$/.test(pgrp) ? undefined : Number.parseInt(pgrp, 10)
}

/** `ps -o pgid= -o command=` output: the group, then the full command line. */
export function parsePsPgidCommand(output: string): { pgid?: number; command: string } {
	const match = /^\s*(\d+)\s+(.*)$/s.exec(output.trim())

	if (!match) return { command: output.trim() }

	return { pgid: Number.parseInt(match[1] as string, 10), command: (match[2] as string).trim() }
}

/**
 * The pid listening on TCP `port` in `netstat -ano` output, or undefined. Rows read
 * `Proto  Local Address  Foreign Address  State  PID`. The State column is localized
 * (`LISTENING`, `ABHÖREN`, …), so a listener is recognized instead by its unbound foreign
 * address (`0.0.0.0:0` or `[::]:0`), which only a listening TCP socket has. UDP rows carry no
 * state and are skipped by protocol.
 */
export function parseNetstatListener(output: string, port: number): number | undefined {
	for (const line of output.split('\n')) {
		const fields = line.trim().split(/\s+/)

		if (fields.length !== 5 || fields[0]?.toUpperCase() !== 'TCP') continue

		const [, local, foreign, , pid] = fields as [string, string, string, string, string]

		if (foreign !== '0.0.0.0:0' && foreign !== '[::]:0') continue

		if (local.slice(local.lastIndexOf(':') + 1) !== String(port) || !/^\d+$/.test(pid)) continue

		return Number.parseInt(pid, 10)
	}

	return undefined
}

/**
 * The image name in `tasklist /FO CSV /NH` output (`"node.exe","4123","Console",…`), or an
 * empty string when there is no such row: with no match, `tasklist` prints a localized
 * `INFO:` line instead of CSV.
 */
export function parseTasklistImage(output: string): string {
	return /^"([^"]*)","\d+"/m.exec(output.trim())?.[1] ?? ''
}

// A line reporting that a bind failed because the port is taken: Node's `EADDRINUSE`, the
// libuv/OS "address already in use", and wording such as Bun's "Is port 3000 in use?".
const ADDRESS_IN_USE = /EADDRINUSE|address already in use|\bport\b.*\bin use\b/i

// A dev server that moves on to another port by itself (Vite's "Port 5173 is in use, trying
// another one...") hasn't failed, so its line isn't a conflict.
const MOVING_ON = /trying another/i

// Port candidates: `port 3000`, `port: 3000`, or the `:3000` ending an address.
const PORT_CANDIDATE = /(?:\bport\b\s*:?\s*|:)(\d{1,5})\b/gi

/**
 * The port a log line says the process failed to bind because something already holds it,
 * or undefined if the line says no such thing. The last candidate wins, since the address
 * ends the message after any timestamp.
 */
export function addressInUsePort(line: string): number | undefined {
	if (!ADDRESS_IN_USE.test(line) || MOVING_ON.test(line)) return undefined

	let port: number | undefined

	for (const match of line.matchAll(PORT_CANDIDATE)) {
		const candidate = parsePort(match[1] as string)

		if (candidate !== undefined) port = candidate
	}

	return port
}
