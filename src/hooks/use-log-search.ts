import { useInput } from 'ink'
import { useEffect, useRef, useState } from 'react'
import { createMatchIndex, type LogView, type SearchState, stepMatch } from '../logs/index.js'
import { useRawModeSupported } from './use-raw-mode-supported.js'

export interface LogSearch {
	/** Sequence numbers of the matching held lines, oldest first. */
	matches: readonly number[]
	/** Sequence number of the match n/N last moved to, if it's still held. */
	current: number | undefined
	/** 1-based position of `current` among `matches`, or 0 when there's none. */
	position: number
}

/**
 * Tracks the selected ring's matches for the active query and moves between them: Enter on
 * the prompt goes to the newest match, `n` to the next newer one and `N` to the next older,
 * wrapping. Moving only scrolls when the match is off screen (see `revealLine`).
 *
 * The index syncs during render, which the log panel only does when the ring's revision moved
 * or the query changed, so heavy output costs one substring test per new line and an unset
 * query costs nothing.
 */
export function useLogSearch(
	log: LogView | undefined,
	selectionKey: string,
	search: SearchState,
	reveal: (index: number) => void,
): LogSearch {
	const [index] = useState(createMatchIndex)

	const matches = index.sync(log, search.query, selectionKey)

	const [current, setCurrent] = useState<number | undefined>(undefined)

	const [prevKey, setPrevKey] = useState(selectionKey)

	const [prevQuery, setPrevQuery] = useState(search.query)

	// A new query or another process makes the old position meaningless.
	if (selectionKey !== prevKey || search.query !== prevQuery) {
		setPrevKey(selectionKey)

		setPrevQuery(search.query)

		setCurrent(undefined)
	}

	// Several presses read in one chunk arrive as one input (`"nn"`), so step once per key.
	const move = (...directions: Array<1 | -1>) => {
		if (!log) return

		let next = current

		for (const direction of directions) next = stepMatch(matches, next, direction)

		if (next === undefined) return

		setCurrent(next)

		reveal(next - (log.total - log.size))
	}

	// Confirming the prompt lands on the newest match, the one nearest the tail being read.
	const wasEditing = useRef(search.editing)

	// biome-ignore lint/correctness/useExhaustiveDependencies: fires on the prompt closing only; `move` reads this render's matches
	useEffect(() => {
		if (wasEditing.current && !search.editing && search.query !== '') move(-1)

		wasEditing.current = search.editing
	}, [search.editing])

	const isRawModeSupported = useRawModeSupported()

	useInput(
		(input) => {
			// Only a run made entirely of n/N: in a run like `"/n"` the App opens the prompt and
			// the `n` is query text.
			if (input === '' || !/^[nN]+$/.test(input)) return

			move(...Array.from(input, (char) => (char === 'n' ? 1 : -1)))
		},
		{ isActive: isRawModeSupported && log !== undefined && search.query !== '' && !search.editing },
	)

	const held = current !== undefined && log !== undefined && current >= log.total - log.size

	const position = held ? matches.indexOf(current) + 1 : 0

	return { matches, current: held ? current : undefined, position }
}
