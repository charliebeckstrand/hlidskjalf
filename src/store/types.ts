import type { ChildProcess } from 'node:child_process'
import type { Heartbeat } from '../health/index.js'
import type { LogView } from '../logs/index.js'
import type { Meter } from '../metrics/index.js'
import type { ProcessRow, SortOrder, Status, WorkspaceProcess } from '../types.js'
import type { Watcher } from '../watcher.js'

export interface WorkspaceEntry {
	process: WorkspaceProcess
	child: ChildProcess | null
	restartTimer: ReturnType<typeof setTimeout> | null
	startupTimer: ReturnType<typeof setTimeout> | null
	lastGoodStatus: Status | null
	/** When the latest error line arrived, while a log line holds the process in `error`. */
	errorLineAt: number | null
	restartRetries: number
	lastOutputAt: number
	/** Set when stop/restart deliberately kills the child, so its close isn't a crash. */
	intentionalExit: boolean
	/** True while a deliberate kill is in flight, so a second stop/restart doesn't stack a close handler. */
	teardownStarted: boolean
	/** Action to run once the in-flight teardown's child closes. The latest request wins. */
	onClose: (() => void) | null
	/** Status held before a SIGSTOP pause, to restore on resume; null when not paused. */
	pausedFrom: Status | null
	/** The port the process last reported, by URL or by failing to bind it; null until then. */
	seenPort: number | null
	/**
	 * Generation of the port check in flight. Bumped to cancel one: a check that finds it
	 * changed when its probe resolves drops its result.
	 */
	portCheck: number
	/** Re-check while held in `conflict`. */
	portRetryTimer: ReturnType<typeof setTimeout> | null
}

export interface Store {
	/**
	 * The dashboard rows in display order, for `useSyncExternalStore`. Immutable: the array
	 * and each row keep their identity until something they show changes, so log output
	 * alone never produces a new snapshot.
	 */
	getSnapshot(): readonly ProcessRow[]
	/**
	 * A process's scrollback. The view reads `revision` to learn whether it changed, then
	 * slices out the visible window; the lines are never copied per change.
	 */
	getLog(name: string): LogView | undefined
	/**
	 * Called synchronously on every change, log lines included, so a chatty process calls it
	 * hundreds of times a second. Keep listeners to setting a flag or arming a timer.
	 */
	subscribe(listener: () => void): () => void
	/** Discover, register, and begin spawning. Resolves false if no workspaces matched. */
	start(): Promise<boolean>
	shutdown(): Promise<void>
	/** Synchronously SIGKILL every child group — a last-resort backstop for a process exit. */
	killAllSync(): void
	stopProcess(name: string): void
	restartProcess(name: string): void
	/** Freeze a running process with SIGSTOP — its child stays alive but consumes no CPU. */
	pauseProcess(name: string): void
	/** Resume a paused process with SIGCONT, restoring the status it held before pausing. */
	resumeProcess(name: string): void
	/** Force-kill a process immediately (SIGKILL), skipping the SIGTERM grace period; no restart. */
	killProcess(name: string): void
	/** Start a process held in `conflict` without waiting for its port to free. */
	startAnyway(name: string): void
	clearLogs(name: string): void
}

/**
 * Shared mutable state behind a {@link Store}. Each concern module (lifecycle, spawn,
 * control, reconcile, status, snapshot) operates over this context rather than a class
 * instance, splitting the store across small files while keeping one source of truth they
 * all read and mutate.
 */
export interface StoreContext {
	entries: Map<string, WorkspaceEntry>
	/** Display order of workspace names; the snapshot is built from this. */
	order: string[]
	listeners: Set<() => void>
	snapshot: readonly ProcessRow[]
	dirty: boolean

	/**
	 * Every dev child we've spawned whose stdio hasn't closed yet — the process groups we own.
	 * Membership outlives the entry (a removed workspace still draining) and the leader's own
	 * exit (a wrapper that exited while its server keeps the pipes open), so shutdown and the
	 * exit backstop reach every group that can still hold a port.
	 */
	groups: Set<ChildProcess>
	pendingRebuilds: Set<ChildProcess>
	heartbeat: Heartbeat | null
	meter: Meter | null
	watcher: Watcher | null
	stopping: boolean

	readonly root: string
	readonly sortOrder: SortOrder
	readonly filter?: string[]
	readonly metricsEnabled: boolean
	readonly watchEnabled: boolean
	/** Port overrides from config; `false` skips the check for that workspace. */
	readonly ports: Readonly<Record<string, number | false>>
}
