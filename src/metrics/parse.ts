/**
 * Pure parsers and maths for per-workspace CPU/memory sampling. Free of side effects
 * so they can be unit-tested without spawning processes or reading /proc; the poll
 * loop that drives them lives in {@link ./meter.ts}.
 */

import { clamp } from '../utilities.js'

/** Parse a base-10 integer, flooring a malformed value to `fallback` (default 0). */
function parseIntOr(raw: string, fallback = 0): number {
	const value = Number.parseInt(raw, 10)

	return Number.isNaN(value) ? fallback : value
}

/** Collect a root pid and all its (transitive) descendants from a parent→children map. */
export function collectDescendants(rootPid: number, children: Map<number, number[]>): number[] {
	const result: number[] = []

	// A real /proc/ps tree is acyclic (one ppid per pid), but guard anyway: a cyclic or
	// diamond `children` map would otherwise loop forever, hanging the poll. Skipping
	// already-seen pids also keeps a pid from being double-counted in the meter's totals.
	const seen = new Set<number>()

	const stack = [rootPid]

	while (stack.length > 0) {
		const pid = stack.pop() as number

		if (seen.has(pid)) continue

		seen.add(pid)

		result.push(pid)

		const kids = children.get(pid)

		// Push children one at a time, not via spread: spread passes each child as an
		// argument and throws RangeError on a pathologically wide tree.
		if (kids) {
			for (const kid of kids) stack.push(kid)
		}
	}
	return result
}

export interface PsStat {
	/** Cumulative CPU time in USER_HZ ticks (100/s). */
	cputimeTicks: number
	rss: number
}

/**
 * Parse a `ps` cumulative CPU time field (`[[dd-]hh:]mm:ss[.frac]`) into USER_HZ
 * ticks, so it diffs against the same unit as `/proc` utime+stime. Returns 0 for an
 * empty or malformed value.
 */
export function parseCpuTime(raw: string): number {
	let rest = raw.trim()

	if (!rest) return 0

	let days = 0

	const dash = rest.indexOf('-')

	if (dash !== -1) {
		days = Number.parseInt(rest.slice(0, dash), 10)

		if (Number.isNaN(days)) return 0

		rest = rest.slice(dash + 1)
	}

	const parts = rest.split(':')

	let seconds = 0

	let multiplier = 1

	// Walk colon-separated fields right-to-left (seconds, minutes, hours).
	for (let i = parts.length - 1; i >= 0; i--) {
		const value = Number.parseFloat(parts[i] as string)

		if (Number.isNaN(value)) return 0

		seconds += value * multiplier

		multiplier *= 60
	}

	seconds += days * 86_400

	return Math.round(seconds * 100)
}

/** Parse `ps -eo pid,ppid,time,rss` output into parent→children and pid→stat maps. */
export function parsePsOutput(output: string): {
	children: Map<number, number[]>
	stats: Map<number, PsStat>
} {
	const children = new Map<number, number[]>()

	const stats = new Map<number, PsStat>()

	for (const line of output.trim().split('\n').slice(1)) {
		const parts = line.trim().split(/\s+/)

		// Past this guard fields 0–3 exist, hence the casts below.
		if (parts.length < 4) continue

		const pid = Number.parseInt(parts[0] as string, 10)

		const ppid = Number.parseInt(parts[1] as string, 10)

		const cputimeTicks = parseCpuTime(parts[2] as string)

		if (Number.isNaN(pid) || Number.isNaN(ppid)) continue

		stats.set(pid, { cputimeTicks, rss: parseIntOr(parts[3] as string) * 1024 })

		let kids = children.get(ppid)

		if (!kids) {
			kids = []

			children.set(ppid, kids)
		}

		kids.push(pid)
	}

	return { children, stats }
}

/** `Win32_Process` CPU times are in 100 ns units; a USER_HZ tick is 10 ms. */
const WIN32_UNITS_PER_TICK = 100_000

/**
 * Parse the Windows process table's `pid ppid cpu100ns workingSetBytes` rows into the same
 * parent→children and pid→stat maps as {@link parsePsOutput}, with CPU time converted to USER_HZ
 * ticks so the shared CPU maths applies. Working set is the closest Windows analogue to RSS.
 */
export function parseWin32Processes(output: string): {
	children: Map<number, number[]>
	stats: Map<number, PsStat>
} {
	const children = new Map<number, number[]>()

	const stats = new Map<number, PsStat>()

	for (const line of output.split('\n')) {
		const parts = line.trim().split(/\s+/)

		// Past this guard fields 0–3 exist, hence the casts below.
		if (parts.length < 4) continue

		const pid = Number.parseInt(parts[0] as string, 10)

		const ppid = Number.parseInt(parts[1] as string, 10)

		if (Number.isNaN(pid) || Number.isNaN(ppid)) continue

		// The System Idle Process is pid 0 and lists itself as its own parent; linking it would
		// make it its own child.
		if (pid === ppid) continue

		stats.set(pid, {
			cputimeTicks: parseIntOr(parts[2] as string) / WIN32_UNITS_PER_TICK,
			rss: parseIntOr(parts[3] as string),
		})

		let kids = children.get(ppid)

		if (!kids) {
			kids = []

			children.set(ppid, kids)
		}

		kids.push(pid)
	}

	return { children, stats }
}

/**
 * Sum the positive per-PID CPU-tick deltas between two snapshots. A PID absent from
 * `prev` (one that appeared since the last sample) contributes nothing, so a tree
 * that grows between samples doesn't dump a child's since-birth ticks into a single
 * interval. A PID whose ticks went backwards (PID reuse) is likewise ignored.
 */
export function sumTickDeltas(
	prev: Map<number, number> | undefined,
	curr: Map<number, number>,
): number {
	if (!prev) return 0

	let delta = 0

	for (const [pid, ticks] of curr) {
		const before = prev.get(pid)

		if (before !== undefined && ticks > before) delta += ticks - before
	}

	return delta
}

export interface ProcStat {
	ppid: number
	utime: number
	stime: number
	rss: number
}

/**
 * Parse `/proc/<pid>/stat` into parent pid, CPU ticks, and RSS (bytes). Returns null
 * when the line is malformed or the parent pid can't be determined.
 */
export function parseProcStat(content: string, pageSize = 4096): ProcStat | null {
	// The comm field (field 2) is wrapped in parens and may contain spaces/parens, so
	// split after the final ')'.
	const closeParen = content.lastIndexOf(')')

	if (closeParen === -1) return null

	const fields = content.slice(closeParen + 2).split(' ')

	const ppid = Number.parseInt(fields[1] ?? '', 10)

	// A short stat line (a zombie racing collection, a truncated read) leaves the CPU/RSS
	// fields absent. parseIntOr floors each to 0 so a NaN can't reach the meter, where summed
	// ticks feed sumTickDeltas and summed RSS feeds a workspace total.
	const utime = parseIntOr(fields[11] ?? '')

	const stime = parseIntOr(fields[12] ?? '')

	const rss = parseIntOr(fields[21] ?? '') * pageSize

	if (Number.isNaN(ppid)) return null

	return { ppid, utime, stime, rss }
}

/**
 * Convert a CPU-tick delta over an elapsed window into a percentage of one core, as `top`
 * and Activity Monitor report it: a single-threaded server pegging its core reads 100%, and
 * a tree spread across cores can read past it, up to `numCpus × 100`. `ticksPerSec` is the
 * kernel's USER_HZ, conventionally 100. A negative delta (PID reuse) floors at 0. The upper
 * clamp absorbs a window that runs a touch short of the ticks accrued against it — timer
 * jitter near the meter's sub-second sample floor, or whole-tick granularity over a brief
 * interval — which would otherwise report more than every core could deliver.
 */
export function cpuPercentFromTicks(
	tickDelta: number,
	elapsedMs: number,
	numCpus: number,
	ticksPerSec = 100,
): number {
	if (elapsedMs <= 0 || numCpus <= 0) return 0

	const elapsedSec = elapsedMs / 1000

	const percent = (tickDelta / ticksPerSec / elapsedSec) * 100

	return clamp(percent, 0, numCpus * 100)
}
