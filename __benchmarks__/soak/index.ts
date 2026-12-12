/**
 * Soak harness: runs the built bin against a fake monorepo of noisy dev servers inside a
 * pseudo-terminal and reports its memory, CPU and terminal output. Unlike the tinybench
 * suites, it measures the whole pipeline — child stdio, the store, React, Ink and the
 * terminal write — which is where per-line costs multiply.
 *
 *   pnpm build && pnpm soak [scenario…] [--seconds=40] [--runs=3] [--bin=dist/index.js]
 *
 * Each run discards its first WARMUP_S seconds (startup, first render), then takes RSS at the
 * end and the peak heap, mean CPU, median p99 event-loop delay and terminal bytes per second
 * across the rest. The table shows the median across runs. Needs `script(1)` for the pty.
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

type Shape = 'steady' | 'burst' | 'long'

interface App {
	rate: number
	shape: Shape
}

interface Scenario {
	summary: string
	apps: App[]
}

const SHAPES: Shape[] = ['steady', 'burst', 'long']

const uniform = (count: number, rate: number): App[] =>
	Array.from({ length: count }, (_, i) => ({ rate, shape: SHAPES[i % 3] as Shape }))

/** The first app sorts first, so it is the one the dashboard selects and tails. */
const SCENARIOS: Record<string, Scenario> = {
	idle: { summary: '6 apps, no output after ready', apps: uniform(6, 0) },
	quiet: { summary: '6 apps × 20 lines/s', apps: uniform(6, 20) },
	noisy: { summary: '6 apps × 200 lines/s', apps: uniform(6, 200) },
	mixed: {
		summary: 'selected app idle, 5 others × 200 lines/s',
		apps: [{ rate: 0, shape: 'steady' }, ...uniform(5, 200)],
	},
	long: {
		summary: '6 apps × 50 lines/s, a 3 KB line every 40th',
		apps: Array.from({ length: 6 }, () => ({ rate: 50, shape: 'long' as const })),
	},
}

const WARMUP_S = 8

const COLUMNS = 140

const ROWS = 40

interface Sample {
	t: number
	rss: number
	heapUsed: number
	cpuMs: number
	lagP99Ms: number
}

interface Result {
	rssEndMb: number
	rssPeakMb: number
	heapPeakMb: number
	cpuPct: number
	lagP99Ms: number
	ttyKbPerS: number
}

const here = import.meta.dirname

function makeRepo(scenario: Scenario): string {
	const root = mkdtempSync(join(tmpdir(), 'hlidskjalf-soak-'))

	writeFileSync(join(root, 'package.json'), '{"name":"soak-root","private":true}\n')

	writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n')

	const server = join(here, 'server.ts')

	scenario.apps.forEach(({ rate, shape }, i) => {
		const name = `app${String(i + 1).padStart(2, '0')}`

		const dir = join(root, 'apps', name)

		mkdirSync(dir, { recursive: true })

		const dev = `node ${JSON.stringify(server)} ${4100 + i} ${rate} ${shape}`

		writeFileSync(
			join(dir, 'package.json'),
			JSON.stringify({ name, version: '0.0.0', scripts: { dev } }),
		)
	})

	return root
}

const median = (values: number[]): number => {
	const sorted = [...values].sort((a, b) => a - b)

	const mid = Math.floor(sorted.length / 2)

	return sorted.length % 2
		? (sorted[mid] as number)
		: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

function summarize(samplesFile: string, ttyFile: string): Result {
	const samples: Sample[] = readFileSync(samplesFile, 'utf8')
		.trim()
		.split('\n')
		.map((l) => JSON.parse(l) as Sample)
		.filter((s) => s.t > WARMUP_S)

	if (samples.length === 0) throw new Error('no samples after warmup: did the bin start?')

	const first = samples[0] as Sample

	const last = samples[samples.length - 1] as Sample

	const mb = (bytes: number) => bytes / 1e6

	return {
		rssEndMb: mb(last.rss),
		rssPeakMb: mb(Math.max(...samples.map((s) => s.rss))),
		heapPeakMb: mb(Math.max(...samples.map((s) => s.heapUsed))),
		cpuPct: samples.reduce((sum, s) => sum + s.cpuMs, 0) / samples.length / 10,
		lagP99Ms: median(samples.map((s) => s.lagP99Ms)),
		// The pty log holds the whole run; scale by the full duration, warmup included.
		ttyKbPerS: statSync(ttyFile).size / 1024 / Math.max(1, last.t - first.t + WARMUP_S),
	}
}

function runOnce(
	bin: string,
	repo: string,
	seconds: number,
	outDir: string,
	id: string,
): Promise<Result> {
	const samples = join(outDir, `${id}.jsonl`)

	const tty = join(outDir, `${id}.tty`)

	const node = `node --import ${JSON.stringify(join(here, 'probe.ts'))} ${JSON.stringify(bin)}`

	const command = `stty cols ${COLUMNS} rows ${ROWS}; exec ${node}`

	// util-linux and BSD script(1) take their arguments in different orders.
	const args =
		process.platform === 'linux' ? ['-qfc', command, tty] : ['-q', tty, 'sh', '-c', command]

	return new Promise((done, fail) => {
		const child = spawn('script', args, {
			cwd: repo,
			stdio: 'ignore',
			detached: true,
			env: { ...process.env, HLIDSKJALF_SOAK_OUT: samples },
		})

		child.on('error', fail)

		// Closing the pty hangs up hlidskjalf, whose SIGHUP handler shuts its children down.
		const timer = setTimeout(() => {
			if (child.pid) process.kill(-child.pid, 'SIGTERM')
		}, seconds * 1000)

		child.on('exit', () => {
			clearTimeout(timer)

			// Give the graceful shutdown a moment to reap the dev servers before the next run.
			setTimeout(() => {
				try {
					done(summarize(samples, tty))
				} catch (err) {
					fail(err)
				}
			}, 1500)
		})
	})
}

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		seconds: { type: 'string', default: '40' },
		runs: { type: 'string', default: '3' },
		bin: { type: 'string', default: 'dist/index.js' },
		out: { type: 'string' },
	},
})

const names = positionals.length > 0 ? positionals : Object.keys(SCENARIOS)

const unknown = names.filter((n) => !(n in SCENARIOS))

if (unknown.length > 0) {
	console.error(
		`Unknown scenario(s): ${unknown.join(', ')}. Available: ${Object.keys(SCENARIOS).join(', ')}`,
	)

	process.exit(1)
}

const bin = resolve(values.bin)

const seconds = Number(values.seconds)

const runs = Number(values.runs)

const outDir = values.out
	? resolve(values.out)
	: mkdtempSync(join(tmpdir(), 'hlidskjalf-soak-out-'))

mkdirSync(outDir, { recursive: true })

const rows: Record<string, string>[] = []

for (const name of names) {
	const scenario = SCENARIOS[name] as Scenario

	const repo = makeRepo(scenario)

	const results: Result[] = []

	try {
		for (let i = 0; i < runs; i++) {
			process.stderr.write(`${name} run ${i + 1}/${runs}…\n`)

			results.push(await runOnce(bin, repo, seconds, outDir, `${name}-${i + 1}`))
		}
	} finally {
		rmSync(repo, { recursive: true, force: true })
	}

	const pick = (key: keyof Result, digits = 1) => median(results.map((r) => r[key])).toFixed(digits)

	rows.push({
		scenario: name,
		load: scenario.summary,
		'RSS end (MB)': pick('rssEndMb'),
		'RSS peak (MB)': pick('rssPeakMb'),
		'heap peak (MB)': pick('heapPeakMb'),
		'CPU (%)': pick('cpuPct'),
		'loop p99 (ms)': pick('lagP99Ms', 0),
		'tty (KB/s)': pick('ttyKbPerS'),
	})
}

console.table(rows)

console.error(`Raw samples: ${outDir}`)
