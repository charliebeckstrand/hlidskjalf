import { describe, expect, it } from 'vitest'
import { createLogRing } from '../src/logs/index.js'

const fill = (capacity: number, count: number) => {
	const ring = createLogRing(capacity)

	for (let i = 0; i < count; i++) ring.push(`line ${i}`)

	return ring
}

describe('createLogRing', () => {
	it('rejects a capacity that is not a positive integer', () => {
		expect(() => createLogRing(0)).toThrow(RangeError)

		expect(() => createLogRing(2.5)).toThrow(RangeError)
	})

	it('holds every line below capacity, oldest first', () => {
		const ring = fill(5, 3)

		expect(ring.size).toBe(3)

		expect(ring.total).toBe(3)

		expect(ring.toArray()).toEqual(['line 0', 'line 1', 'line 2'])
	})

	it('evicts the oldest lines once full, holding exactly the capacity', () => {
		const ring = fill(5, 12)

		expect(ring.size).toBe(5)

		expect(ring.total).toBe(12)

		expect(ring.toArray()).toEqual(['line 7', 'line 8', 'line 9', 'line 10', 'line 11'])
	})

	it('slices relative to the oldest held line across the wrap point', () => {
		const ring = fill(5, 12)

		expect(ring.slice(1, 3)).toEqual(['line 8', 'line 9'])

		expect(ring.slice(3)).toEqual(['line 10', 'line 11'])

		expect(ring.slice(-2)).toEqual(['line 10', 'line 11'])
	})

	it('clamps out-of-range slice bounds like Array.prototype.slice', () => {
		const ring = fill(5, 3)

		expect(ring.slice(-10, 99)).toEqual(['line 0', 'line 1', 'line 2'])

		expect(ring.slice(2, 1)).toEqual([])
	})

	it('bumps the revision on every push and clear', () => {
		const ring = fill(3, 0)

		const before = ring.revision

		ring.push('a')

		expect(ring.revision).toBe(before + 1)

		ring.clear()

		expect(ring.revision).toBe(before + 2)
	})

	it('empties on clear without resetting the running total', () => {
		const ring = fill(5, 12)

		ring.clear()

		expect(ring.size).toBe(0)

		expect(ring.toArray()).toEqual([])

		expect(ring.total).toBe(12)

		ring.push('after')

		expect(ring.toArray()).toEqual(['after'])

		expect(ring.total).toBe(13)
	})
})
