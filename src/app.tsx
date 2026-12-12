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
			if (key.ctrl && input === 'c') {
				stop()

				return
			}

			// The open search prompt captures every key, so `q`, `?` and the action keys type
			// into the query instead of acting. A chunk of several keys appends whole.
			if (search.editing) {
				if (key.escape) setSearch({ query: '', editing: false })
				else if (key.return) setSearch((s) => ({ ...s, editing: false }))
				else if (key.backspace || key.delete) {
					setSearch((s) => ({ ...s, query: s.query.slice(0, -1) }))
				} else if (key.ctrl && input === 'u') setSearch((s) => ({ ...s, query: '' }))
				else if (!key.ctrl && !key.meta) {
					setSearch((s) => ({ ...s, query: appendQuery(s.query, input) }))
				}

				return
			}

			if (input === 'q') {
				stop()

				return
			}

			if (input === '?') {
				setShowHelp((open) => !open)

				return
			}

			// While help is open it captures all other input; Esc closes it.
			if (showHelp) {
				if (key.escape) setShowHelp(false)

				return
			}

			if (input === '/') {
				setSearch({ query: '', editing: true })

				return
			}

			if (key.escape && search.query !== '') {
				setSearch({ query: '', editing: false })

				return
			}

			if (processes.length === 0) return

			if (key.upArrow || input === 'k') {
				setCursor((i) => Math.max(0, i - 1))

				return
			}

			if (key.downArrow || input === 'j') {
				setCursor((i) => Math.min(processes.length - 1, i + 1))

				return
			}

			const selected = processes[cursor]

			if (!selected) return

			const { name } = selected.workspace

			if (input === 's') {
				if (selected.status === 'stopped') store.restartProcess(name)
				else store.stopProcess(name)
			} else if (input === 'p') {
				if (selected.status === 'paused') store.resumeProcess(name)
				else store.pauseProcess(name)
			} else if (input === 'x') {
				store.killProcess(name)
			} else if (input === 'r') {
				store.restartProcess(name)
			} else if (input === 'f') {
				store.startAnyway(name)
			} else if (input === 'c') {
				store.clearLogs(name)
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
