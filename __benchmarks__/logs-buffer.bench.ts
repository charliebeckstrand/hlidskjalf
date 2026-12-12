import { Bench } from 'tinybench'

import { createLogRing, MAX_LOGS, visibleLogRange } from '../src/logs/index.js'
import { LOG_LINES } from './fixtures.js'

/**
 * Every line every child emits is pushed into its process's scrollback. A long-running dev
 * server fills it within seconds, so the steady state (appending into a full buffer) is what
 * matters.
 *
 * The previous buffer was an array trimmed by a front `splice` once it passed twice the cap,
 * O(1) amortized but with a periodic O(n) shift and up to 2× the cap held. `spliceAppend`
 * reproduces it as a baseline so the ring's win shows in the same run.
 */
function spliceAppend(logs: string[], line: string): void {
	logs.push(line)

	if (logs.length > MAX_LOGS * 2) logs.splice(0, logs.length - MAX_LOGS)
}

export function logsBufferSuite(): Bench {
	const bench = new Bench({ name: 'logs — per-line scrollback append', time: 500 })

	const line = LOG_LINES.plain

	// Prefill to capacity to measure steady-state appends, not the initial fill.
	const ring = createLogRing(MAX_LOGS)

	for (let i = 0; i < MAX_LOGS; i++) ring.push(line)

	const spliced = Array.from({ length: MAX_LOGS }, () => line)

	bench
		.add('LogRing.push (full ring)', () => {
			ring.push(line)
		})
		.add('array push + batch splice (previous)', () => {
			spliceAppend(spliced, line)
		})
		// The log panel reads its visible window out of the ring on every render.
		.add('LogRing.slice: 40-line tail window', () => {
			ring.slice(MAX_LOGS - 40, MAX_LOGS)
		})
		// visibleLogRange resolves the slice to draw on every render of the log panel.
		.add('visibleLogRange: follow mode (tail)', () => {
			visibleLogRange(MAX_LOGS, 40, 0)
		})
		.add('visibleLogRange: paged back, clamped', () => {
			visibleLogRange(MAX_LOGS, 40, 10_000)
		})

	return bench
}
