/**
 * Theme screenshots for the README: runs the built bin in a pseudo-terminal against the fake
 * monorepo in {@link file://./fixture.ts}, once per theme, and renders the settled screen to
 * `docs/screenshots/<theme>.svg`. Every run drives the same keys over the same fixed output,
 * so the images differ only in their theme colours and regenerate byte for byte.
 *
 *   pnpm screenshots [theme…] [--bin=dist/index.js] [--out=docs/screenshots]
 *
 * `pnpm screenshots` builds first. macOS and Linux only: the fixture's bin shims are shell
 * scripts. Needs `pnpm` on PATH (the bin spawns it) and ports 3001, 4000 and 5173 free.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import pty from '@lydell/node-pty'
import xterm from '@xterm/headless'
import { type ThemeName, themes } from '../src/ui/theme.js'
import { makeRepo, SELECTED, WORKSPACES } from './fixture.js'
import { renderSvg } from './svg.js'

const COLUMNS = 92

const ROWS = 24

/** Give up on a capture that hasn't settled by now. */
const TIMEOUT_MS = 20_000

/** The screen counts as settled once the bin has written nothing for this long. */
const QUIET_MS = 750

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function capture(bin: string, repo: string, theme: ThemeName): Promise<string> {
	const term = new xterm.Terminal({ cols: COLUMNS, rows: ROWS, allowProposedApi: true })

	const child = pty.spawn(process.execPath, [bin, `--theme=${theme}`], {
		name: 'xterm-256color',
		cols: COLUMNS,
		rows: ROWS,
		cwd: repo,
		// Truecolour, so the theme's hex values reach the screen unrounded.
		env: { ...process.env, COLORTERM: 'truecolor', FORCE_COLOR: '3' } as Record<string, string>,
	})

	let lastWrite = Date.now()

	let exited = false

	child.onData((data) => {
		lastWrite = Date.now()

		term.write(data)
	})

	child.onExit(() => {
		exited = true
	})

	const screen = () => {
		const buffer = term.buffer.active

		return Array.from({ length: ROWS }, (_, y) => buffer.getLine(y)?.translateToString() ?? '')
	}

	const deadline = Date.now() + TIMEOUT_MS

	async function until(what: string, ready: (lines: string[]) => boolean): Promise<void> {
		while (!(ready(screen()) && Date.now() - lastWrite >= QUIET_MS)) {
			if (exited) throw new Error(`bin exited waiting for ${what}:\n${screen().join('\n')}`)

			if (Date.now() > deadline)
				throw new Error(`timed out waiting for ${what}:\n${screen().join('\n')}`)

			await sleep(50)
		}
	}

	const marked = (lines: string[]) => lines.find((line) => line.startsWith(' ▸ '))

	const selected = (lines: string[]) => marked(lines)?.startsWith(` ▸ ${SELECTED} `) === true

	try {
		await until('every workspace to start', (lines) => {
			return lines.filter((line) => line.includes('● watching')).length === WORKSPACES.length
		})

		// Walk the selection down to the workspace whose logs the image shows.
		for (let i = 0; i < WORKSPACES.length && !selected(screen()); i++) {
			const before = marked(screen())

			child.write('j')

			await until('the selection to move', (lines) => marked(lines) !== before)
		}

		if (!selected(screen())) throw new Error(`could not select ${SELECTED}`)

		// Trailing blank rows would only pad the image.
		const lines = screen()

		let used = lines.length

		while (used > 0 && lines[used - 1]?.trim() === '') used--

		return renderSvg(term.buffer.active, COLUMNS, used)
	} finally {
		// Closing the pty hangs up hlidskjalf, whose SIGHUP handler stops the dev servers.
		child.kill('SIGHUP')

		while (!exited) await sleep(50)

		term.dispose()
	}
}

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		bin: { type: 'string', default: 'dist/index.js' },
		out: { type: 'string', default: 'docs/screenshots' },
	},
})

const names = (positionals.length > 0 ? positionals : Object.keys(themes)) as ThemeName[]

for (const name of names) {
	if (!(name in themes)) throw new Error(`unknown theme: ${name}`)
}

const bin = resolve(values.bin)

const out = resolve(values.out)

mkdirSync(out, { recursive: true })

const repo = makeRepo()

try {
	for (const theme of names) {
		const svg = await capture(bin, repo, theme)

		const file = join(out, `${theme}.svg`)

		writeFileSync(file, svg)

		console.log(`${theme}: ${file} (${(svg.length / 1024).toFixed(1)} KB)`)

		// Let the stopped dev servers release their ports before the next run binds them.
		await sleep(500)
	}
} finally {
	rmSync(repo, { recursive: true, force: true })
}
