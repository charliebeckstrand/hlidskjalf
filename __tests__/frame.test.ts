import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameScheduler } from '../src/ui/index.js'

beforeEach(() => {
	vi.useFakeTimers()
})

afterEach(() => {
	vi.useRealTimers()
})

describe('createFrameScheduler', () => {
	it('fires the first request on the next macrotask', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		frames.request()

		expect(listener).not.toHaveBeenCalled()

		vi.advanceTimersByTime(0)

		expect(listener).toHaveBeenCalledTimes(1)
	})

	it('collapses a burst of requests into one frame', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		for (let i = 0; i < 500; i++) frames.request()

		vi.advanceTimersByTime(0)

		expect(listener).toHaveBeenCalledTimes(1)
	})

	it('spaces frames at least the interval apart under a steady stream', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		// A request every 5 ms for one second: 200 requests.
		for (let t = 0; t < 1000; t += 5) {
			frames.request()

			vi.advanceTimersByTime(5)
		}

		expect(listener.mock.calls.length).toBeGreaterThanOrEqual(19)

		expect(listener.mock.calls.length).toBeLessThanOrEqual(21)
	})

	it('wakes every subscriber in the same frame', () => {
		const frames = createFrameScheduler(50)

		const order: string[] = []

		frames.subscribe(() => order.push('rows'))
		frames.subscribe(() => order.push('log'))

		frames.request()

		vi.advanceTimersByTime(0)

		expect(order).toEqual(['rows', 'log'])
	})

	it('does nothing without a request, and stops calling an unsubscribed listener', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		const unsubscribe = frames.subscribe(listener)

		vi.advanceTimersByTime(1000)

		expect(listener).not.toHaveBeenCalled()

		unsubscribe()

		frames.request()

		vi.advanceTimersByTime(100)

		expect(listener).not.toHaveBeenCalled()
	})

	it('drops a pending frame and later requests once stopped', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		frames.request()

		frames.stop()

		frames.request()

		vi.advanceTimersByTime(1000)

		expect(listener).not.toHaveBeenCalled()
	})

	it('counts fired frames and holds the count between them', () => {
		const frames = createFrameScheduler(50)

		expect(frames.frame()).toBe(0)

		frames.request()

		vi.advanceTimersByTime(0)

		expect(frames.frame()).toBe(1)

		vi.advanceTimersByTime(500)

		expect(frames.frame()).toBe(1)
	})

	it('keeps frames coming at the interval while an animation is held', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		const release = frames.animate()

		vi.advanceTimersByTime(0)

		expect(listener).toHaveBeenCalledTimes(1)

		vi.advanceTimersByTime(200)

		expect(listener).toHaveBeenCalledTimes(5)

		release()

		vi.advanceTimersByTime(50)

		const settled = listener.mock.calls.length

		vi.advanceTimersByTime(500)

		expect(listener).toHaveBeenCalledTimes(settled)
	})

	it('merges requests into the animation frames rather than adding frames', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		const release = frames.animate()

		vi.advanceTimersByTime(0)

		for (let i = 0; i < 10; i++) {
			frames.request()

			vi.advanceTimersByTime(10)
		}

		// 100 ms of requests every 10 ms still yields one frame per 50 ms interval.
		expect(listener).toHaveBeenCalledTimes(3)

		release()
	})

	it('animates while any hold remains, and ignores a repeated release', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		const a = frames.animate()

		const b = frames.animate()

		vi.advanceTimersByTime(0)

		a()

		a()

		vi.advanceTimersByTime(100)

		expect(listener).toHaveBeenCalledTimes(3)

		b()

		vi.advanceTimersByTime(50)

		const settled = listener.mock.calls.length

		vi.advanceTimersByTime(500)

		expect(listener).toHaveBeenCalledTimes(settled)
	})

	it('stops animating once stopped', () => {
		const frames = createFrameScheduler(50)

		const listener = vi.fn()

		frames.subscribe(listener)

		frames.animate()

		vi.advanceTimersByTime(0)

		frames.stop()

		vi.advanceTimersByTime(500)

		expect(listener).toHaveBeenCalledTimes(1)
	})
})
