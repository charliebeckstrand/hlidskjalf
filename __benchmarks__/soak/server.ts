/**
 * A fake dev server for the soak harness. Each scenario workspace's `dev` script runs this
 * with `node`, which strips the types. It prints a Vite-style ready line, then writes log
 * lines at a target rate in one of three shapes:
 *
 *  - `steady`: one `write` per line, like a logger that flushes per record;
 *  - `burst`: every line of a tick in one `write`, like a buffered logger;
 *  - `long`: steady, plus a ~3 KB line every 40th line (a JSON dump, a minified stack).
 *
 * Lines carry SGR colour and an occasional multi-line error, like real dev output.
 *
 * argv: <port> <linesPerSecond> <shape>
 */

const port = Number(process.argv[2])

const rate = Number(process.argv[3])

const shape = process.argv[4] ?? 'steady'

const TICK_MS = 50

const COLOURS = ['\x1b[32m', '\x1b[33m', '\x1b[36m', '\x1b[90m']

let n = 0

const word = (): string =>
	Math.random()
		.toString(36)
		.slice(2, 5 + Math.floor(Math.random() * 8))

const words = (count: number): string => Array.from({ length: count }, word).join(' ')

function line(): string {
	n++

	if (shape === 'long' && n % 40 === 0) return `\x1b[33mwarn\x1b[0m ${words(400)}`

	if (n % 97 === 0) {
		return `Error: request failed at ${word()}\n    at handler (/src/${word()}.ts:${n}:12)\n    at next (/src/${word()}.ts:${n}:7)`
	}

	const ms = (Math.random() * 50).toFixed(1)

	return `${COLOURS[n % 4]}[${new Date().toISOString()}]\x1b[0m GET /api/${word()}/${word()} 200 ${ms}ms ${words(4 + (n % 12))}`
}

// hlidskjalf kills each dev server's process group on exit, but a harness run that dies hard
// would leave these spinning. Exit once orphaned or once the pipe to hlidskjalf is gone.
const parent = process.ppid

process.stdout.on('error', () => process.exit(0))

setInterval(() => {
	if (process.ppid !== parent) process.exit(0)
}, 1000).unref()

console.log(`  ➜  Local:   http://localhost:${port}/`)

const perTick = Math.round((rate * TICK_MS) / 1000)

if (perTick > 0) {
	setInterval(() => {
		if (shape === 'burst') {
			let chunk = ''

			for (let i = 0; i < perTick; i++) chunk += `${line()}\n`

			process.stdout.write(chunk)
		} else {
			for (let i = 0; i < perTick; i++) process.stdout.write(`${line()}\n`)
		}
	}, TICK_MS)
} else {
	// Idle: stay alive like a server with no traffic.
	setInterval(() => {}, 60_000)
}
