/**
 * Scrollback viewport maths. Pure, so the scroll policy can be unit-tested and benchmarked
 * without a render; the lines themselves live in a {@link ./ring.ts | LogRing}.
 */

import { clamp } from '../utilities.js'

/** Log lines retained per process for display scrollback. */
export const MAX_LOGS = 1000

export interface LogWindow {
	/** Inclusive start index into the log buffer. */
	start: number
	/** Exclusive end index into the buffer. */
	end: number
	/** Largest valid scroll offset for the given buffer and viewport. */
	maxScroll: number
}

/**
 * Reconcile a scroll offset (lines above the tail) for the same process when new lines
 * arrive or the buffer shrinks. `prevAppended`/`appended` are the ring's running line counts
 * and `size` the lines it holds now. A follow-mode viewport (offset 0) stays following. A
 * scrolled-up viewport moves up by the lines appended since, so it keeps the same lines in
 * view, and is then clamped within the held lines: a cleared buffer drops back to follow mode
 * rather than stranding above the new bottom, and a full ring pins it at the oldest line.
 */
export function reconcileScroll(
	scroll: number,
	prevAppended: number,
	appended: number,
	size: number,
	height: number,
): number {
	if (scroll <= 0) return scroll

	const shifted = scroll + Math.max(0, appended - prevAppended)

	return Math.min(shifted, Math.max(0, size - height))
}

/**
 * Resolve the slice visible in a viewport of `height` lines, given a `scroll` offset
 * measured in lines above the tail. `scroll` 0 shows the newest `height` lines
 * (follow mode); larger values page back. Offsets are clamped to the buffer, so a
 * caller can pass an over-large value ("jump to top") without knowing the line count.
 */
export function visibleLogRange(total: number, height: number, scroll: number): LogWindow {
	const maxScroll = Math.max(0, total - height)

	const clamped = clamp(scroll, 0, maxScroll)

	const end = total - clamped

	const start = Math.max(0, end - height)

	return { start, end, maxScroll }
}

/**
 * The scroll offset that brings the line at `index` (counted from the oldest held line) into a
 * viewport of `height`. A line already in view leaves `scroll` as it is, so a visible match
 * doesn't knock a following viewport out of follow mode; otherwise the line lands mid-panel,
 * with context on both sides, clamped to the buffer.
 */
export function revealLine(index: number, size: number, height: number, scroll: number): number {
	const { start, end, maxScroll } = visibleLogRange(size, height, scroll)

	if (index >= start && index < end) return clamp(scroll, 0, maxScroll)

	const below = Math.floor((height - 1) / 2)

	return clamp(size - (index + 1 + below), 0, maxScroll)
}
