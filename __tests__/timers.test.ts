import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearTimer, createUnrefTimer, every } from '../src/timers.js'

describe('createUnrefTimer', () => {
	afterEach(() => vi.useRealTimers())

	it('fires once after the delay', () => {
		vi.useFakeTimers()

		const fn = vi.fn()

		createUnrefTimer(1000, fn)

		vi.advanceTimersByTime(999)

		expect(fn).not.toHaveBeenCalled()

		vi.advanceTimersByTime(1)

		expect(fn).toHaveBeenCalledTimes(1)
	})

	it('returns a handle the caller can clear before it fires', () => {
		vi.useFakeTimers()

		const fn = vi.fn()

		clearTimeout(createUnrefTimer(1000, fn))

		vi.advanceTimersByTime(2000)

		expect(fn).not.toHaveBeenCalled()
	})
})

describe('clearTimer', () => {
	afterEach(() => vi.useRealTimers())

	it('cancels a pending timer and returns null', () => {
		vi.useFakeTimers()

		const fn = vi.fn()

		const handle = clearTimer(createUnrefTimer(1000, fn))

		expect(handle).toBeNull()

		vi.advanceTimersByTime(2000)

		expect(fn).not.toHaveBeenCalled()
	})

	it('is a no-op on a null handle', () => {
		expect(clearTimer(null)).toBeNull()
	})
})

describe('every', () => {
	afterEach(() => vi.useRealTimers())

	it('runs on an interval until cancelled', () => {
		vi.useFakeTimers()

		const fn = vi.fn()

		const stop = every(1000, fn)

		vi.advanceTimersByTime(3000)

		expect(fn).toHaveBeenCalledTimes(3)

		stop()

		vi.advanceTimersByTime(3000)

		expect(fn).toHaveBeenCalledTimes(3)
	})
})
