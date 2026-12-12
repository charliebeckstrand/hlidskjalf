/**
 * Unref'd timer primitives shared across layers. A pending timer that outlives a single
 * tick is unref'd so it never keeps the process alive past shutdown. No domain knowledge,
 * so trivially testable.
 */

/**
 * Schedule a timeout and unref it. Returns the handle for the caller to store and later
 * clear with {@link clearTimer}.
 */
export function createUnrefTimer(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
	const timer = setTimeout(fn, ms)

	timer.unref()

	return timer
}

/**
 * Clear a pending timeout if one is armed, returning null so a stored handle is reset in a
 * single step: `entry.restartTimer = clearTimer(entry.restartTimer)`. Safe on a null handle.
 */
export function clearTimer(timer: ReturnType<typeof setTimeout> | null): null {
	if (timer) clearTimeout(timer)

	return null
}

/** Start an unref'd interval and return a canceller. The canceller is idempotent. */
export function every(ms: number, fn: () => void): () => void {
	const timer = setInterval(fn, ms)

	timer.unref()

	return () => clearInterval(timer)
}
