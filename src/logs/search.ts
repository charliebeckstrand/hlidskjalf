/**
 * Log search: which held lines of a ring match a query, and where each match falls within a
 * line. Pure apart from the incremental index, which only caches what it has already scanned.
 *
 * Matching runs on the line with its ANSI styling stripped, and is case-insensitive unless the
 * query holds an uppercase letter (smart case), so `error` finds `Error` but `Error` doesn't
 * find `error`.
 */

import { stripAnsi } from './parse.js'
import type { LogView } from './ring.js'

/** A query compiled once per keystroke rather than once per line. */
export interface Needle {
	/** The text to find, lowercased when the match is case-insensitive. */
	text: string
	caseSensitive: boolean
}

export function compileNeedle(query: string): Needle | undefined {
	if (query === '') return undefined

	const caseSensitive = query !== query.toLowerCase()

	return { text: caseSensitive ? query : query.toLowerCase(), caseSensitive }
}

/** The line as matching sees it: unstyled, and lowercased for a case-insensitive needle. */
const haystack = (line: string, needle: Needle): string => {
	const plain = stripAnsi(line)

	return needle.caseSensitive ? plain : plain.toLowerCase()
}

export function lineMatches(line: string, needle: Needle): boolean {
	return haystack(line, needle).includes(needle.text)
}

/** A run of a line's unstyled text, flagged when it's part of a match. */
export interface Segment {
	text: string
	match: boolean
}

/**
 * Split a line's unstyled text into matched and unmatched runs, left to right, with
 * non-overlapping matches. A line with no match comes back as one unmatched segment.
 */
export function highlightSegments(line: string, needle: Needle): Segment[] {
	const plain = stripAnsi(line)

	const hay = needle.caseSensitive ? plain : plain.toLowerCase()

	const segments: Segment[] = []

	let from = 0

	for (let at = hay.indexOf(needle.text); at !== -1; at = hay.indexOf(needle.text, from)) {
		if (at > from) segments.push({ text: plain.slice(from, at), match: false })

		from = at + needle.text.length

		segments.push({ text: plain.slice(at, from), match: true })
	}

	if (from < plain.length || segments.length === 0) {
		segments.push({ text: plain.slice(from), match: false })
	}

	return segments
}

/**
 * The sequence numbers (see `LogRing.total`) of a ring's matching lines, kept up to date
 * incrementally. Every frame the selected ring changes, the log panel syncs this index; a
 * sync scans only the lines pushed since the last one and drops the ones evicted or cleared
 * since, so a search costs one substring test per new line however busy the process is.
 */
export interface MatchIndex {
	/**
	 * Bring the index up to date with `log` and `query`, and return the matching sequence
	 * numbers, oldest first. A changed query or a different `key` (another process) rescans the
	 * held lines. The array is replaced, not mutated, whenever its contents change, so its
	 * identity is a change marker.
	 */
	sync(log: LogView | undefined, query: string, key: string): readonly number[]
}

const NONE: readonly number[] = []

export function createMatchIndex(): MatchIndex {
	let matches: readonly number[] = NONE

	let scanned = 0

	let query = ''

	let key = ''

	return {
		sync(log, nextQuery, nextKey) {
			if (nextQuery !== query || nextKey !== key) {
				query = nextQuery

				key = nextKey

				matches = NONE

				scanned = 0
			}

			const needle = compileNeedle(query)

			if (!log || !needle) {
				matches = NONE

				return matches
			}

			// The ring holds exactly the lines numbered [total - size, total): anything older was
			// evicted or cleared, and a clear never reuses a number. So eviction, a clear and a
			// clear followed by fresh output all reduce to the same two steps.
			const oldest = log.total - log.size

			let kept = matches

			if (kept.length > 0 && (kept[0] as number) < oldest) {
				kept = kept.filter((seq) => seq >= oldest)
			}

			const from = Math.max(scanned, oldest)

			const added: number[] = []

			if (from < log.total) {
				const lines = log.slice(from - oldest)

				for (let i = 0; i < lines.length; i++) {
					if (lineMatches(lines[i] as string, needle)) added.push(from + i)
				}
			}

			scanned = log.total

			if (added.length > 0) kept = kept.concat(added)

			matches = kept

			return matches
		},
	}
}

/**
 * The match to move to from `current`: the next newer one for `direction` 1, the next older
 * for -1, wrapping at either end. With no current match (or one that has scrolled out of the
 * ring), forward starts from the oldest and backward from the newest.
 */
export function stepMatch(
	matches: readonly number[],
	current: number | undefined,
	direction: 1 | -1,
): number | undefined {
	if (matches.length === 0) return undefined

	const first = matches[0] as number

	const last = matches[matches.length - 1] as number

	if (current === undefined) return direction === 1 ? first : last

	if (direction === 1) {
		for (const seq of matches) if (seq > current) return seq

		return first
	}

	for (let i = matches.length - 1; i >= 0; i--) {
		const seq = matches[i] as number

		if (seq < current) return seq
	}

	return last
}

/** Longest query the prompt accepts; a paste beyond it is cut, not rejected. */
export const MAX_QUERY_LENGTH = 200

// biome-ignore lint/suspicious/noControlCharactersInRegex: control bytes can't be part of a query
const QUERY_CONTROLS = /[\x00-\x1f\x7f]/g

/**
 * Add typed or pasted input to a query. Input can be a whole stdin chunk (a paste, or keys
 * read together), so control bytes such as a pasted newline are dropped rather than kept as
 * invisible query text that could never match.
 */
export function appendQuery(query: string, input: string): string {
	return (query + input.replace(QUERY_CONTROLS, '')).slice(0, MAX_QUERY_LENGTH)
}

/** The search the user has typed: owned by the app, read by the log panel. */
export interface SearchState {
	query: string
	/** True while the `/` prompt is open and capturing keys. */
	editing: boolean
}
