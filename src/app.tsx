import { useApp, useInput, useStdin } from 'ink'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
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

	// Piped or redirected stdin (CI, `hlidskjalf < /dev/null`, no PTY) can't enter raw mode;
	// an unconditional useInput would throw at mount and crash the app. Gate every key handler
	// on support so the dashboard still renders read-only instead. Ink reports support as
	// `stdin.isTTY`, which is undefined (not false) on redirected stdin, and `useInput` treats an
	// undefined `isActive` as active — so coerce it.
	const isRawModeSupported = useStdin().isRawModeSupported === true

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
			if (input === 'q' || (key.ctrl && input === 'c')) {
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
			} else if (input === 'c') {
				store.clearLogs(name)
			}
		},
		{ isActive: isRawModeSupported },
	)

	if (phase === 'loading') return <Loading title={options.title} />

	if (showHelp) return <Help title={options.title} />

	return (
		<Dashboard
			processes={processes}
			subscribe={frames.subscribe}
			getLog={store.getLog}
			selectedIndex={cursor}
			title={options.title}
			showMetrics={options.showMetrics}
		/>
	)
}
