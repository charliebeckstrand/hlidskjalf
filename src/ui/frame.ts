import { clearTimer, createUnrefTimer } from '../timers.js'

/**
 * Default spacing between frames: 10 fps. A tailing log is the only thing that changes this
 * often, and ten updates a second is still faster than anyone reads one; keystrokes don't
 * wait on it, since selection and scroll are React state that renders immediately. Each Ink
 * frame re-measures and re-tokenises every styled cell on screen, so halving the rate from
 * 20 fps cut a busy dashboard's CPU by about a third in `pnpm soak`.
 */
export const FRAME_INTERVAL_MS = 100

export interface FrameScheduler {
	/**
	 * Ask for a frame. Cheap enough to call on every store change: repeated requests before
	 * the frame fires collapse into it.
	 */
	request(): void
	/** Receive a call on each frame; the returned function unsubscribes. */
	subscribe(listener: () => void): () => void
	/** Cancel any pending frame; later requests are ignored. */
	stop(): void
}

/**
 * Coalesce change notifications into frames at most `intervalMs` apart. A request after a
 * quiet spell fires on the next macrotask; one during a burst waits out the rest of the
 * interval, so a stream of requests yields a steady frame rate rather than one per request.
 *
 * Every listener runs in the same callback, so React batches the updates they trigger into
 * one render however many subscriptions read the store.
 */
export function createFrameScheduler(intervalMs = FRAME_INTERVAL_MS): FrameScheduler {
	const listeners = new Set<() => void>()

	let timer: ReturnType<typeof setTimeout> | null = null

	let lastFrameAt = Number.NEGATIVE_INFINITY

	let stopped = false

	const fire = () => {
		timer = null

		lastFrameAt = Date.now()

		for (const listener of listeners) listener()
	}

	return {
		request() {
			if (stopped || timer) return

			timer = createUnrefTimer(Math.max(0, intervalMs - (Date.now() - lastFrameAt)), fire)
		},
		subscribe(listener) {
			listeners.add(listener)

			return () => {
				listeners.delete(listener)
			}
		},
		stop() {
			stopped = true

			timer = clearTimer(timer)
		},
	}
}
