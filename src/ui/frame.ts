import { clearTimer, createUnrefTimer } from '../timers.js'

/**
 * Default spacing between frames: 10 fps. A tailing log is the only thing that changes this
 * often, and ten updates a second is still faster than anyone reads one; keystrokes don't
 * wait on it, since selection and scroll are React state that renders immediately. Each Ink
 * frame re-measures and re-tokenises every styled cell on screen, so halving the rate from
 * 20 fps cut a busy dashboard's CPU by about a third in `pnpm soak`.
 */
const FRAME_INTERVAL_MS = 100

export interface FrameScheduler {
	/**
	 * Ask for a frame. Cheap enough to call on every store change: repeated requests before
	 * the frame fires collapse into it.
	 */
	request(): void
	/** Receive a call on each frame; the returned function unsubscribes. */
	subscribe(listener: () => void): () => void
	/**
	 * Frames fired so far. Constant between frames, so an animation can derive its step from
	 * it as a `useSyncExternalStore` snapshot.
	 */
	frame(): number
	/**
	 * Keep frames coming at the interval, changes or not, until the returned release is called
	 * (once is enough; later calls do nothing). Holds nest: frames keep coming while any is held.
	 * An animation renders in the same frames as store changes instead of on a clock of its own.
	 */
	animate(): () => void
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

	let count = 0

	let holds = 0

	const request = () => {
		if (stopped || timer) return

		timer = createUnrefTimer(Math.max(0, intervalMs - (Date.now() - lastFrameAt)), fire)
	}

	const fire = () => {
		timer = null

		lastFrameAt = Date.now()

		count++

		for (const listener of listeners) listener()

		if (holds > 0) request()
	}

	return {
		request,
		subscribe(listener) {
			listeners.add(listener)

			return () => {
				listeners.delete(listener)
			}
		},
		frame: () => count,
		animate() {
			holds++

			request()

			let held = true

			return () => {
				if (!held) return

				held = false

				holds--
			}
		},
		stop() {
			stopped = true

			timer = clearTimer(timer)
		},
	}
}
