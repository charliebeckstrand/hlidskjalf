/**
 * Preloaded into the hlidskjalf process under test (`node --import`). Once a second it
 * appends a JSON sample — RSS, heap, external memory, CPU time, event-loop utilisation and
 * p99 event-loop delay — to the file named by `HLIDSKJALF_SOAK_OUT`. That variable isn't on
 * the spawn allowlist (`src/store/env.ts`), so the dev servers hlidskjalf starts don't load
 * the probe even though they inherit `NODE_OPTIONS`.
 */

import { appendFileSync } from 'node:fs'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'

const out = process.env.HLIDSKJALF_SOAK_OUT

if (out) {
	const delay = monitorEventLoopDelay({ resolution: 10 })

	delay.enable()

	const start = Date.now()

	let cpu = process.cpuUsage()

	let elu = performance.eventLoopUtilization()

	setInterval(() => {
		const mem = process.memoryUsage()

		const cpuDelta = process.cpuUsage(cpu)

		const eluDelta = performance.eventLoopUtilization(elu)

		cpu = process.cpuUsage()

		elu = performance.eventLoopUtilization()

		const sample = {
			t: (Date.now() - start) / 1000,
			rss: mem.rss,
			heapUsed: mem.heapUsed,
			heapTotal: mem.heapTotal,
			external: mem.external,
			cpuMs: (cpuDelta.user + cpuDelta.system) / 1000,
			elu: eluDelta.utilization,
			lagP99Ms: delay.percentile(99) / 1e6,
		}

		appendFileSync(out, `${JSON.stringify(sample)}\n`)

		delay.reset()
	}, 1000).unref()
}
