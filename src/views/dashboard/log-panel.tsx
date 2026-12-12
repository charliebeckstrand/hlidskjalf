import { useCallback, useSyncExternalStore } from 'react'
import { useFrameSubscribe, useLogScroll, useLogSearch } from '../../hooks/index.js'
import type { LogView, SearchState } from '../../logs/index.js'
import { Log } from './log.js'

interface Props {
	/** The selected process. */
	name: string
	height: number
	getLog: (name: string) => LogView | undefined
	search: SearchState
}

/**
 * The selected process's scrollback, subscribed on its own. Its snapshot is the ring's
 * revision, a number, so output from any other process leaves it equal and React skips this
 * panel, and the dashboard around it never re-renders for log output at all. When the
 * revision moves, only the visible window is sliced out of the ring, and an active search
 * scans only the lines added since the last frame.
 */
export function LogPanel({ name, height, getLog, search }: Props) {
	const revision = useCallback(() => getLog(name)?.revision ?? -1, [getLog, name])

	useSyncExternalStore(useFrameSubscribe(), revision)

	const log = getLog(name)

	const size = log?.size ?? 0

	const scroll = useLogScroll(log?.total ?? 0, size, height, name, log !== undefined)

	const found = useLogSearch(log, name, search, scroll.reveal)

	return (
		<Log
			lines={log?.slice(scroll.start, scroll.end) ?? []}
			height={height}
			startIndex={(log ? log.total - size : 0) + scroll.start}
			hiddenCount={size - scroll.end}
			atBottom={scroll.atBottom}
			query={search.query}
			editing={search.editing}
			current={found.current}
			position={found.position}
			matchCount={found.matches.length}
		/>
	)
}
