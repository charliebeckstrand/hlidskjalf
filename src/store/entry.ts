import { createLogRing, MAX_LOGS } from '../logs/index.js'
import { clearTimer } from '../timers.js'
import type { Workspace } from '../types.js'
import { escalateKill, isRunning, killTree } from './children.js'
import type { StoreContext, WorkspaceEntry } from './types.js'

export function createEntry(workspace: Workspace): WorkspaceEntry {
	return {
		process: { workspace, status: 'pending', logs: createLogRing(MAX_LOGS) },
		child: null,
		restartTimer: null,
		startupTimer: null,
		lastGoodStatus: null,
		errorLineAt: null,
		restartRetries: 0,
		lastOutputAt: 0,
		intentionalExit: false,
		teardownStarted: false,
		onClose: null,
		pausedFrom: null,
		seenPort: null,
		portCheck: 0,
		portRetryTimer: null,
	}
}

/** Append an internal hlidskjalf status line to a process's (bounded) log buffer. */
export function note(entry: WorkspaceEntry, message: string): void {
	entry.process.logs.push(`[hlidskjalf] ${message}`)
}

/** Run `fn` against the named entry, or do nothing if no such entry is tracked. */
export function withEntry(
	ctx: StoreContext,
	name: string,
	fn: (entry: WorkspaceEntry) => void,
): void {
	const entry = ctx.entries.get(name)

	if (!entry) return

	fn(entry)
}

export function clearTimers(entry: WorkspaceEntry): void {
	entry.restartTimer = clearTimer(entry.restartTimer)

	entry.startupTimer = clearTimer(entry.startupTimer)

	cancelPortCheck(entry)
}

/**
 * Drop any port check in flight or scheduled, and the conflict it found. Every action that
 * clears timers (stop, restart, kill, pause, removal, shutdown) also ends a `conflict` hold:
 * the user took over, or the store is tearing the process down.
 */
export function cancelPortCheck(entry: WorkspaceEntry): void {
	entry.portCheck += 1

	entry.portRetryTimer = clearTimer(entry.portRetryTimer)

	entry.process.conflict = undefined
}

/**
 * Kill a live child and run `onClosed` once it exits, escalating to SIGKILL if it lingers.
 * Re-calling during a pending teardown swaps in the latest `onClosed` instead of stacking
 * a second `close` listener — without that, a rapid stop/restart fires two handlers and
 * spawns duplicate servers. If the child is already gone, `onClosed` runs synchronously.
 * `signal` is the initial termination signal (SIGTERM default, SIGKILL for a force-kill);
 * a lingering child escalates to SIGKILL after the grace period regardless.
 */
export function beginTeardown(
	entry: WorkspaceEntry,
	onClosed: () => void,
	signal: NodeJS.Signals = 'SIGTERM',
): void {
	entry.intentionalExit = true

	const { child } = entry

	if (!isRunning(child)) {
		// The child has already exited. If a prior teardown's close handler is still pending —
		// the direct child reported its exit but `close` hasn't fired because a surviving
		// grandchild holds the stdio pipes — hand that handler the latest action instead of
		// running one now. A synchronous respawn here would be clobbered when the pending
		// handler fires (it nulls `entry.child` and runs its own action), leaking the child
		// this call spawned and re-running a stale action. Let the single close handler win.
		if (entry.teardownStarted) {
			entry.onClose = onClosed

			return
		}

		entry.child = null

		entry.pausedFrom = null

		onClosed()

		return
	}

	// A SIGSTOP'd child ignores SIGTERM until continued, so wake it first; otherwise the
	// terminate only lands after the SIGKILL grace period elapses.
	if (entry.pausedFrom !== null) {
		killTree(child, 'SIGCONT')

		entry.pausedFrom = null
	}

	// Latest request wins; the single close handler below reads this at close.
	entry.onClose = onClosed

	if (!entry.teardownStarted) {
		entry.teardownStarted = true

		const escalate = escalateKill(child)

		child.on('close', () => {
			clearTimeout(escalate)

			entry.child = null

			entry.teardownStarted = false

			const action = entry.onClose

			entry.onClose = null

			action?.()
		})
	}

	killTree(child, signal)
}
