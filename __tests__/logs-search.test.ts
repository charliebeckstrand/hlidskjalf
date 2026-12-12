import { describe, expect, it } from 'vitest'
import {
	appendQuery,
	compileNeedle,
	createLogRing,
	createMatchIndex,
	highlightSegments,
	lineMatches,
	MAX_QUERY_LENGTH,
	stepMatch,
} from '../src/logs/index.js'

const needle = (query: string) => {
	const compiled = compileNeedle(query)

	if (!compiled) throw new Error('empty query')

	return compiled
}

describe('compileNeedle', () => {
	it('has nothing to find for an empty query', () => {
		expect(compileNeedle('')).toBeUndefined()
	})

	it('is case-insensitive for a lowercase query and case-sensitive once it has a capital', () => {
		expect(compileNeedle('error')).toEqual({ text: 'error', caseSensitive: false })

		expect(compileNeedle('Error')).toEqual({ text: 'Error', caseSensitive: true })
	})
})

describe('lineMatches', () => {
	it('applies smart case', () => {
		expect(lineMatches('TypeError: boom', needle('error'))).toBe(true)

		expect(lineMatches('an error happened', needle('Error'))).toBe(false)

		expect(lineMatches('TypeError: boom', needle('Error'))).toBe(true)
	})

	it('matches the unstyled text, not the escapes between the letters', () => {
		const styled = '\x1b[31mer\x1b[0mror'

		expect(lineMatches(styled, needle('error'))).toBe(true)

		expect(lineMatches(styled, needle('31m'))).toBe(false)
	})
})

describe('highlightSegments', () => {
	it('matches case-sensitively once the query has a capital', () => {
		expect(highlightSegments('aXbxc', needle('X'))).toEqual([
			{ text: 'a', match: false },
			{ text: 'X', match: true },
			{ text: 'bxc', match: false },
		])
	})

	it('splits around every non-overlapping match', () => {
		expect(highlightSegments('aXbxc', needle('x'))).toEqual([
			{ text: 'a', match: false },
			{ text: 'X', match: true },
			{ text: 'b', match: false },
			{ text: 'x', match: true },
			{ text: 'c', match: false },
		])

		expect(highlightSegments('aaaa', needle('aa'))).toEqual([
			{ text: 'aa', match: true },
			{ text: 'aa', match: true },
		])
	})

	it('keeps the original case and drops styling', () => {
		expect(highlightSegments('\x1b[1mGET\x1b[0m /api', needle('get'))).toEqual([
			{ text: 'GET', match: true },
			{ text: ' /api', match: false },
		])
	})

	it('returns a line with no match as one plain segment', () => {
		expect(highlightSegments('hello', needle('zz'))).toEqual([{ text: 'hello', match: false }])

		expect(highlightSegments('', needle('zz'))).toEqual([{ text: '', match: false }])
	})
})

describe('createMatchIndex', () => {
	const fill = (ring: ReturnType<typeof createLogRing>, ...lines: string[]) => {
		for (const line of lines) ring.push(line)
	}

	it('finds the held matches by sequence number', () => {
		const ring = createLogRing(10)

		fill(ring, 'ok', 'err 1', 'ok', 'err 2')

		expect(createMatchIndex().sync(ring, 'err', 'a')).toEqual([1, 3])
	})

	it('scans only the lines added since the last sync', () => {
		const ring = createLogRing(10)

		fill(ring, 'err 0', 'ok')

		let sliced = 0

		const view = {
			get size() {
				return ring.size
			},
			get total() {
				return ring.total
			},
			get revision() {
				return ring.revision
			},
			slice(start?: number, end?: number) {
				const out = ring.slice(start, end)

				sliced += out.length

				return out
			},
		}

		const index = createMatchIndex()

		expect(index.sync(view, 'err', 'a')).toEqual([0])

		expect(sliced).toBe(2)

		fill(ring, 'err 2')

		expect(index.sync(view, 'err', 'a')).toEqual([0, 2])

		expect(sliced).toBe(3)

		// Nothing new: no scan, and the same array back.
		const before = index.sync(view, 'err', 'a')

		expect(index.sync(view, 'err', 'a')).toBe(before)

		expect(sliced).toBe(3)
	})

	it('drops matches the ring evicts', () => {
		const ring = createLogRing(3)

		fill(ring, 'err 0', 'ok', 'err 2')

		const index = createMatchIndex()

		expect(index.sync(ring, 'err', 'a')).toEqual([0, 2])

		fill(ring, 'ok', 'err 4')

		expect(index.sync(ring, 'err', 'a')).toEqual([2, 4])
	})

	it('forgets cleared lines, including a clear followed by fresh output', () => {
		const ring = createLogRing(10)

		fill(ring, 'err 0', 'err 1')

		const index = createMatchIndex()

		expect(index.sync(ring, 'err', 'a')).toEqual([0, 1])

		ring.clear()

		expect(index.sync(ring, 'err', 'a')).toEqual([])

		fill(ring, 'err 2')

		ring.clear()

		fill(ring, 'ok', 'err 4')

		expect(index.sync(ring, 'err', 'a')).toEqual([4])
	})

	it('rescans on a new query or another process', () => {
		const alpha = createLogRing(10)

		const beta = createLogRing(10)

		fill(alpha, 'warn', 'err')

		fill(beta, 'err', 'err', 'warn')

		const index = createMatchIndex()

		expect(index.sync(alpha, 'err', 'alpha')).toEqual([1])

		expect(index.sync(alpha, 'warn', 'alpha')).toEqual([0])

		expect(index.sync(beta, 'warn', 'beta')).toEqual([2])
	})

	it('holds nothing without a query or a log', () => {
		const ring = createLogRing(10)

		fill(ring, 'err')

		const index = createMatchIndex()

		expect(index.sync(ring, '', 'a')).toEqual([])

		expect(index.sync(undefined, 'err', 'a')).toEqual([])
	})
})

describe('stepMatch', () => {
	const matches = [3, 7, 12]

	it('has nowhere to go without matches', () => {
		expect(stepMatch([], undefined, 1)).toBeUndefined()

		expect(stepMatch([], 5, -1)).toBeUndefined()
	})

	it('starts at the oldest going forward and the newest going back', () => {
		expect(stepMatch(matches, undefined, 1)).toBe(3)

		expect(stepMatch(matches, undefined, -1)).toBe(12)
	})

	it('moves to the neighbouring match and wraps at either end', () => {
		expect(stepMatch(matches, 7, 1)).toBe(12)

		expect(stepMatch(matches, 7, -1)).toBe(3)

		expect(stepMatch(matches, 12, 1)).toBe(3)

		expect(stepMatch(matches, 3, -1)).toBe(12)
	})

	it('steps from a current match that has since been evicted', () => {
		expect(stepMatch(matches, 1, 1)).toBe(3)

		expect(stepMatch(matches, 1, -1)).toBe(12)
	})
})

describe('appendQuery', () => {
	it('appends typed and pasted text', () => {
		expect(appendQuery('er', 'r')).toBe('err')

		expect(appendQuery('', 'GET /api')).toBe('GET /api')
	})

	it('drops control bytes from a pasted chunk', () => {
		expect(appendQuery('a', 'b\r\nc\x1b\t')).toBe('abc')
	})

	it('caps the query length', () => {
		expect(appendQuery('', 'x'.repeat(MAX_QUERY_LENGTH + 50))).toHaveLength(MAX_QUERY_LENGTH)
	})
})
