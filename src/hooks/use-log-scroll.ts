import { useInput } from 'ink'
import { useState } from 'react'
import { reconcileScroll, revealLine, visibleLogRange } from '../logs/index.js'
import { useRawModeSupported } from './use-raw-mode-supported.js'

export interface LogScroll {
	/** Inclusive start index into the log buffer. */
	start: number
	/** Exclusive end index into the buffer. */
	end: number
	/** True when the viewport is pinned to the newest line (follow mode). */
	atBottom: boolean
	/**
	 * Scroll just far enough to show the held line at `index` (counted from the oldest held
	 * line): a line already in view leaves the viewport where it is.
	 */
	reveal(index: number): void
}

/**
 * Drives the log panel's scroll offset, measured in lines above the tail. Offset 0 follows
 * new output; PgUp/PgDn page by a viewport, Home/End jump to the oldest/newest lines.
 * Switching processes (or clearing the buffer) snaps back to follow mode. While paused, the
 * viewport stays anchored to the same lines as fresh output arrives rather than scrolling
 * out from under the reader.
 *
 * `appended` is the ring's running line count (`LogRing.total`) and `size` the lines it
 * holds. They differ once the ring is full: new lines then evict old ones without changing
 * `size`, so only `appended` shows how far to shift a scrolled-up viewport.
 */
export function useLogScroll(
	appended: number,
	size: number,
	height: number,
	selectionKey: string,
	enabled: boolean,
): LogScroll {
	const [scroll, setScroll] = useState(0)

	const [prevKey, setPrevKey] = useState(selectionKey)

	const [prevAppended, setPrevAppended] = useState(appended)

	const [prevSize, setPrevSize] = useState(size)

	// These two render-phase adjustments are mutually exclusive: a process switch changes
	// both selectionKey and the counts in the same render (all derive from the selected
	// process), so the anchor branch must not also run — its shift would compose on the
	// reset's setScroll(0) and land the new process scrolled up instead of following.
	if (selectionKey !== prevKey) {
		// Switching processes snaps back to follow mode. Adopt the new counts too so the anchor
		// branch stays dormant this render.
		setPrevKey(selectionKey)

		setPrevAppended(appended)

		setPrevSize(size)

		setScroll(0)
	} else if (appended !== prevAppended || size !== prevSize) {
		// Same process, new lines or a cleared buffer. A scrolled-up viewport stays anchored to
		// the same lines as output arrives, and clamps back within bounds when the buffer shrinks
		// instead of stranding above the new bottom, where it could never fall back to follow mode.
		setPrevAppended(appended)

		setPrevSize(size)

		const next = reconcileScroll(scroll, prevAppended, appended, size, height)

		if (next !== scroll) setScroll(next)
	}

	// visibleLogRange owns the bound formula; reuse the value it returns rather than recomputing it.
	const { start, end, maxScroll } = visibleLogRange(size, height, scroll)

	const isRawModeSupported = useRawModeSupported()

	const active = enabled && isRawModeSupported

	// Ink wraps this handler in useEffectEvent, so it always reads the latest committed bound —
	// no ref needed to dodge a stale one.
	useInput(
		(_input, key) => {
			if (key.pageUp) {
				setScroll((s) => Math.min(Math.min(s, maxScroll) + height, maxScroll))
			} else if (key.pageDown) {
				setScroll((s) => Math.max(0, Math.min(s, maxScroll) - height))
			} else if (key.home) {
				setScroll(maxScroll)
			} else if (key.end) {
				setScroll(0)
			}
		},
		{ isActive: active },
	)

	const reveal = (index: number) => setScroll((s) => revealLine(index, size, height, s))

	return { start, end, atBottom: Math.min(scroll, maxScroll) === 0, reveal }
}
