import { useApp, useInput } from 'ink'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FramesContext, useRawModeSupported } from './hooks/index.js'
import { appendQuery, type SearchState } from './logs/index.js'
import { createStore } from './store/index.js'
import type { Options } from './types.js'
import { createFrameScheduler } from './ui/index.js'
import { clampIndex } from './utilities.js'
import { Help, Loading } from './views/chrome/index.js'
import { Dashboard } from './views/dashboard/index.js'

interface Props {
	options: Options
}

type Phase = 'loading' | 'running'

export function App({ options }: Props) {
	const { exit } = useApp()

	const isRawModeSupported = useRawModeSupported()

	const [store] = useState(() => createStore(options))

	// Bridge the external store into React at a frame rate, not a line rate. The store
	// notifies on every output line from every process, hundreds a second when a dev server
	// is chatty; each React commit also runs a Yoga layout and an Ink frame that re-measures
	// the whole screen. The scheduler turns any number of notifications into at most one
	// wake per frame, and every subscription below reads the store in that same wake, so
	// React renders once.
	//
	// What it renders is decided by snapshot identity. Rows change only when a status, URL or
	// metric does, and the log panel watches only the selected process's ring revision, so a
	// frame woken by output from an unselected process finds both unchanged and React skips
	// it entirely: no render, layout or terminal write.
	const [frames] = useState(() => createFrameScheduler())

	useEffect(() => {
		const unsubscribe = store.subscribe(frames.request)

		return () => {
			unsubscribe()

			frames.stop()
		}
	}, [store, frames])

	const getSnapshot = useCallback(() => store.getSnapshot(), [store])

	const processes = useSyncExternalStore(frames.subscribe, getSnapshot)

	const [phase, setPhase] = useState<Phase>('loading')

	const [showHelp, setShowHelp] = useState(false)

	const [search, setSearch] = useState<SearchState>({ query: '', editing: false })

	const [cursorState, setCursor] = useState(0)

	const stopping = useRef(false)

	const stop = useCallback(() => {
		if (stopping.current) {
			// A second quit while the graceful shutdown is still draining — a child ignoring
			// SIGTERM through the kill grace, say. Don't keep waiting: synchronously SIGKILL
			// every child group and unmount now.
			store.killAllSync()

			exit()

			return
		}

		stopping.current = true

		store
			.shutdown()
			.catch(() => {})
			.finally(() => exit())
	}, [store, exit])

	useEffect(() => {
		let active = true

		store
			.start()
			.then((started) => {
				if (!active) return

				if (started) {
					setPhase('running')
				} else {
					// The CLI entry prints this after restoring the primary screen; a message written
					// here lands on the alternate buffer and is erased on exit. Exit with an error so
					// the CLI also reports a non-zero status to its caller.
					exit(new Error('No matching workspaces found.'))
				}
			})
			.catch((err) => {
				exit(err instanceof Error ? err : new Error('startup failed'))
			})

		return () => {
			active = false

			void store.shutdown()
		}
	}, [store, exit])

	// Termination-signal wiring is kept out of the lifecycle effect above: a change to `stop`
	// re-binds the handlers here, but can never tear down and restart the store. SIGINT and
	// SIGHUP join SIGTERM so a real Ctrl+C (delivered as a signal when stdin isn't a raw-mode
	// TTY, e.g. piped input) and a closed terminal both shut the store down gracefully instead
	// of letting Node's default handler exit and orphan every detached child group.
	useEffect(() => {
		process.on('SIGTERM', stop)
		process.on('SIGINT', stop)
		process.on('SIGHUP', stop)

		return () => {
			process.off('SIGTERM', stop)
			process.off('SIGINT', stop)
			process.off('SIGHUP', stop)
		}
	}, [stop])

	// Last-resort backstop: if the process is torn down without the graceful shutdown finishing
	// — an uncaught throw, or a fatal signal Node handles by exiting — synchronously SIGKILL
	// every child group from the `exit` hook so a detached dev server isn't left holding its
	// port. The graceful path (and the forced quit above) kill children before this fires; this
	// only catches the routes that skip them.
	useEffect(() => {
		const backstop = () => store.killAllSync()

		process.on('exit', backstop)

		return () => {
			process.off('exit', backstop)
		}
	}, [store])

	// Clamp to the live list length: a removed workspace shrinks the list under a
	// stationary cursor, so the actionable and highlighted indices can't diverge.
	const cursor = clampIndex(cursorState, processes.length)

	useInput(
		(input, key) => {
			// Ink passes a run of printable characters read in one chunk to `useInput` whole, as
			// it would a paste, so keys typed faster than the event loop reads stdin (key repeat,
			// a busy frame, a laggy SSH link) arrive as `"jj"` and match no binding. Treat such a
			// run as its keys in order; the search prompt then appends them one by one, so a paste
			// into it lands whole. Ink already splits escape sequences and Ctrl+C into their own
			// events, so a run never carries them.
			const keys = input.length > 1 && !key.ctrl && !key.meta ? Array.from(input) : [input]

			// Later keys in a run must see the cursor, help and search state earlier ones left,
			// before React re-renders, so track them locally. Statuses stay as this render drew
			// them: in a run like `"ss"`, both keys act on the status the user saw.
			let index = cursor

			let help = showHelp

			let { query, editing } = search

			const updateSearch = (next: SearchState) => {
				;({ query, editing } = next)

				setSearch(next)
			}

			for (const char of keys) {
				if (key.ctrl && char === 'c') {
					stop()

					return
				}

				// The open search prompt captures every key, so `q`, `?` and the action keys type
				// into the query instead of acting.
				if (editing) {
					if (key.escape) updateSearch({ query: '', editing: false })
					else if (key.return) updateSearch({ query, editing: false })
					else if (key.backspace || key.delete) updateSearch({ query: query.slice(0, -1), editing })
					else if (key.ctrl && char === 'u') updateSearch({ query: '', editing })
					else if (!key.ctrl && !key.meta)
						updateSearch({ query: appendQuery(query, char), editing })

					continue
				}

				if (char === 'q') {
					stop()

					return
				}

				if (char === '?') {
					help = !help

					setShowHelp(help)

					continue
				}

				// While help is open it captures all other input; Esc closes it.
				if (help) {
					if (key.escape) {
						help = false

						setShowHelp(false)
					}

					continue
				}

				if (char === '/') {
					updateSearch({ query: '', editing: true })

					continue
				}

				if (key.escape && query !== '') {
					updateSearch({ query: '', editing: false })

					continue
				}

				if (processes.length === 0) continue

				if (key.upArrow || char === 'k') {
					index = Math.max(0, index - 1)

					setCursor(index)

					continue
				}

				if (key.downArrow || char === 'j') {
					index = Math.min(processes.length - 1, index + 1)

					setCursor(index)

					continue
				}

				const selected = processes[index]

				if (!selected) continue

				const { name } = selected.workspace

				if (char === 's') {
					if (selected.status === 'stopped') store.restartProcess(name)
					else store.stopProcess(name)
				} else if (char === 'p') {
					if (selected.status === 'paused') store.resumeProcess(name)
					else store.pauseProcess(name)
				} else if (char === 'x') {
					store.killProcess(name)
				} else if (char === 'r') {
					store.restartProcess(name)
				} else if (char === 'f') {
					store.startAnyway(name)
				} else if (char === 'c') {
					store.clearLogs(name)
				}
			}
		},
		{ isActive: isRawModeSupported },
	)

	return (
		<FramesContext value={frames}>
			{phase === 'loading' ? (
				<Loading title={options.title} />
			) : showHelp ? (
				<Help title={options.title} />
			) : (
				<Dashboard
					processes={processes}
					getLog={store.getLog}
					selectedIndex={cursor}
					title={options.title}
					showMetrics={options.showMetrics}
					search={search}
				/>
			)}
		</FramesContext>
	)
}
