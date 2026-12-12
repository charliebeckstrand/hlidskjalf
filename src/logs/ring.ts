/**
 * Fixed-capacity scrollback for one process. Every line every child prints lands here, so
 * the append is O(1) with no allocation once full: a write overwrites the oldest slot in
 * place instead of growing an array and periodically splicing its front.
 *
 * Each line gets a sequence number (`total` at the time it was pushed). Once a line is
 * evicted the sequence numbers of the survivors don't shift, so the view can key rows by
 * them and keep a scrolled-up viewport anchored to the same lines.
 */

export interface LogRing {
	/** Lines currently held, at most `capacity`. */
	readonly size: number
	/**
	 * Lines ever pushed: the next line's sequence number. A clear doesn't reset it, so a
	 * sequence number never names two different lines.
	 */
	readonly total: number
	/**
	 * Bumped on every push and clear. A cheap change marker for a subscriber that only needs
	 * to know whether to re-read, without comparing contents.
	 */
	readonly revision: number
	push(line: string): void
	clear(): void
	/**
	 * The held lines from `start` (inclusive) to `end` (exclusive), counted from the oldest
	 * held line. Out-of-range bounds are clamped, like `Array.prototype.slice`.
	 */
	slice(start?: number, end?: number): string[]
	/** The held lines, oldest first. */
	toArray(): string[]
}

/** A read-only view of a ring, for code that displays a log but must not write to it. */
export type LogView = Pick<LogRing, 'size' | 'total' | 'revision' | 'slice' | 'toArray'>

export function createLogRing(capacity: number): LogRing {
	if (!Number.isInteger(capacity) || capacity < 1) {
		throw new RangeError(`log capacity must be a positive integer, got ${capacity}`)
	}

	let slots: string[] = []

	// Index of the oldest held line once the ring has wrapped; 0 until then.
	let head = 0

	let total = 0

	let revision = 0

	const clampIndex = (index: number, size: number): number =>
		index < 0 ? Math.max(0, size + index) : Math.min(index, size)

	const ring: LogRing = {
		get size() {
			return slots.length
		},
		get total() {
			return total
		},
		get revision() {
			return revision
		},
		push(line) {
			if (slots.length < capacity) {
				slots.push(line)
			} else {
				slots[head] = line

				head = (head + 1) % capacity
			}

			total++

			revision++
		},
		clear() {
			// A fresh array rather than `length = 0`: the old one may be up to `capacity` slots of
			// backing store, and a cleared buffer shouldn't keep holding it.
			slots = []

			head = 0

			revision++
		},
		slice(start = 0, end = slots.length) {
			const size = slots.length

			const from = clampIndex(start, size)

			const to = clampIndex(end, size)

			const out: string[] = []

			for (let i = from; i < to; i++) out.push(slots[(head + i) % size] as string)

			return out
		},
		toArray() {
			return ring.slice()
		},
	}

	return ring
}
