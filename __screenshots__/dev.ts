/**
 * A fake dev server for the screenshot fixture. Each fixture workspace's `dev` script runs
 * this with `node`, which strips the types. It prints a fixed, realistic startup log for its
 * profile, listens on its port (so the heartbeat probe finds it reachable), then idles. The
 * output is constant, so every capture shows the same screen.
 *
 * argv: <profile> [port]
 */

import { createServer } from 'node:http'

const profile = process.argv[2] ?? ''

const port = process.argv[3] ? Number(process.argv[3]) : undefined

const green = (s: string) => `\x1b[32m${s}\x1b[39m`

const cyan = (s: string) => `\x1b[36m${s}\x1b[39m`

const dim = (s: string) => `\x1b[2m${s}\x1b[22m`

const bold = (s: string) => `\x1b[1m${s}\x1b[22m`

const PROFILES: Record<string, string[]> = {
	vite: [
		'',
		`  ${bold(green('VITE'))} ${green('v7.1.4')}  ${dim('ready in')} ${bold('412')} ${dim('ms')}`,
		'',
		`  ${green('➜')}  ${bold('Local')}:   ${cyan(`http://localhost:${port}/`)}`,
		`  ${green('➜')}  ${dim('Network: use --host to expose')}`,
		`${dim('09:41:07')} ${cyan(bold('[vite]'))} ${green('hmr update')} ${dim('/src/routes/index.tsx')}`,
		`${dim('09:41:12')} ${cyan(bold('[vite]'))} ${green('hmr update')} ${dim('/src/components/nav.tsx, /src/styles.css')}`,
		`${dim('09:41:30')} ${cyan(bold('[vite]'))} ${green('page reload')} ${dim('src/main.tsx')}`,
	],
	next: [
		`   ${bold('▲ Next.js 16.0.3')} (Turbopack)`,
		`   - Local:        http://localhost:${port}`,
		'',
		` ${green('✓')} Starting...`,
		` ${green('✓')} Ready in 1.2s`,
	],
	api: [
		`${dim('[09:41:05]')} ${green('INFO')}: Server listening at http://127.0.0.1:${port}`,
		`${dim('[09:41:09]')} ${green('INFO')}: GET /health 200 1.8ms`,
	],
	tsup: [
		`${cyan('CLI')} Building entry: src/index.ts`,
		`${cyan('CLI')} Target: es2023`,
		`${cyan('ESM')} dist/index.js     18.42 KB`,
		`${cyan('ESM')} ⚡️ Build success in 96ms`,
		`${cyan('CLI')} Watching for changes in "."`,
	],
	tsdown: [
		`${cyan('ℹ')} tsdown ${dim('v0.23.5')} powered by rolldown`,
		`${cyan('ℹ')} entry: ${cyan('src/index.ts')}`,
		`${cyan('ℹ')} ${dim('dist/')}${bold('index.mjs')}  ${dim('6.81 kB │ gzip: 2.30 kB')}`,
		`${green('✔')} Build complete in ${green('148ms')}`,
		`${cyan('ℹ')} Watching for changes...`,
	],
}

const lines = PROFILES[profile]

if (!lines) {
	console.error(`unknown profile: ${profile}`)

	process.exit(1)
}

// hlidskjalf kills each dev server's process group on exit, but a capture that dies hard
// would leave these running. Exit once orphaned or once the pipe to hlidskjalf is gone.
const parent = process.ppid

process.stdout.on('error', () => process.exit(0))

setInterval(() => {
	if (process.ppid !== parent) process.exit(0)
}, 1000)

const print = () => {
	for (const line of lines) console.log(line)
}

if (port === undefined) {
	print()
} else {
	const server = createServer((_, res) => res.end('ok'))

	server.on('error', (err) => {
		console.error(`port ${port}: ${err.message}`)

		process.exit(1)
	})

	server.listen(port, '127.0.0.1', print)
}
