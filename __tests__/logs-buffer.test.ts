import { describe, expect, it } from 'vitest'
import { reconcileScroll, revealLine, visibleLogRange } from '../src/logs/index.js'

describe('visibleLogRange', () => {
	it('shows the whole buffer when it fits', () => {
		expect(visibleLogRange(3, 10, 0)).toEqual({ start: 0, end: 3, maxScroll: 0 })
	})

	it('follows the newest lines at scroll 0 and pages back by the offset', () => {
		expect(visibleLogRange(100, 10, 0)).toEqual({ start: 90, end: 100, maxScroll: 90 })

		expect(visibleLogRange(100, 10, 25)).toEqual({ start: 65, end: 75, maxScroll: 90 })
	})

	it('clamps over-large and negative offsets', () => {
		expect(visibleLogRange(100, 10, 9999)).toEqual({ start: 0, end: 10, maxScroll: 90 })

		expect(visibleLogRange(100, 10, -5)).toEqual({ start: 90, end: 100, maxScroll: 90 })
	})

	it('handles an empty buffer', () => {
		expect(visibleLogRange(0, 10, 0)).toEqual({ start: 0, end: 0, maxScroll: 0 })
	})
})

describe('reconcileScroll', () => {
	// Arguments: scroll, prevAppended, appended, size, height.
	it('leaves a following viewport (offset 0) following', () => {
		expect(reconcileScroll(0, 60, 120, 120, 10)).toBe(0)

		expect(reconcileScroll(0, 60, 60, 0, 10)).toBe(0)
	})

	it('anchors a scrolled-up viewport to the same lines as the buffer grows', () => {
		// Scrolled 20 above the tail; 12 new lines arrive — follow the tail's shift to stay put.
		expect(reconcileScroll(20, 60, 72, 72, 10)).toBe(32)
	})

	it('keeps anchoring once the ring is full and the size stops changing', () => {
		// 1000 held before and after; the 5 appended lines evicted 5 old ones.
		expect(reconcileScroll(20, 1000, 1005, 1000, 10)).toBe(25)
	})

	it('pins at the oldest line when the anchored lines are evicted', () => {
		expect(reconcileScroll(985, 1000, 1010, 1000, 10)).toBe(990)
	})

	it('clamps a scrolled-up viewport back to follow mode when the buffer is cleared', () => {
		// clearLogs empties the ring without un-counting what was appended.
		expect(reconcileScroll(20, 60, 60, 0, 10)).toBe(0)
	})

	it('clamps to the new maxScroll when the buffer shrinks but is non-empty', () => {
		// size 12, height 10 → maxScroll 2; a stale offset of 20 must clamp to 2, not persist.
		expect(reconcileScroll(20, 60, 62, 12, 10)).toBe(2)
	})

	it('is a no-op when nothing changed', () => {
		expect(reconcileScroll(15, 60, 60, 60, 10)).toBe(15)
	})
})

describe('revealLine', () => {
	// Arguments: index, size, height, scroll.
	it('leaves the viewport alone when the line is already in view', () => {
		expect(revealLine(95, 100, 10, 0)).toBe(0)

		expect(revealLine(70, 100, 10, 25)).toBe(25)
	})

	it('puts an off-screen line mid-panel', () => {
		// Index 50 with 4 lines below it: the window ends at 55, so the offset is 45.
		expect(revealLine(50, 100, 10, 0)).toBe(45)

		expect(visibleLogRange(100, 10, 45)).toEqual({ start: 45, end: 55, maxScroll: 90 })
	})

	it('clamps near either end of the buffer', () => {
		expect(revealLine(1, 100, 10, 0)).toBe(90)

		expect(revealLine(98, 100, 10, 90)).toBe(0)
	})
})
