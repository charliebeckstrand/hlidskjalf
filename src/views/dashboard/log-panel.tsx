import { useCallback, useSyncExternalStore } from 'react'
import { useLogScroll } from '../../hooks/index.js'
import type { LogView } from '../../logs/index.js'
import { Log } from './log.js'

interface Props {
	/** The selected process. */
	name: string
	height: number
	subscribe: (listener: () => void) => () => void
	getLog: (name: string) => LogView | undefined
}

/**
 * The selected process's scrollback, subscribed on its own. Its snapshot is the ring's
 * revision, a number, so output from any other process leaves it equal and React skips this
 * panel, and the dashboard around it never re-renders for log output at all. When the
 * revision moves, only the visible window is sliced out of the ring.
 */
export function LogPanel({ name, height, subscribe, getLog }: Props) {
	const revision = useCallback(() => getLog(name)?.revision ?? -1, [getLog, name])

	useSyncExternalStore(subscribe, revision)

	const log = getLog(name)

	const size = log?.size ?? 0

	const scroll = useLogScroll(log?.total ?? 0, size, height, name, log !== undefined)

	return (
		<Log
			lines={log?.slice(scroll.start, scroll.end) ?? []}
			height={height}
			startIndex={(log ? log.total - size : 0) + scroll.start}
			hiddenCount={size - scroll.end}
			atBottom={scroll.atBottom}
		/>
	)
}
