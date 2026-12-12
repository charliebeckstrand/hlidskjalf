import { isWindows, supportsSuspend } from '../platform/index.js'
import { isRunning, killTree } from './children.js'
import { beginTeardown, cancelPortCheck, clearTimers, note, withEntry } from './entry.js'
import { markLogChanged } from './snapshot.js'
import { spawnWorkspace } from './spawn.js'
import { setStatus } from './status.js'
import type { StoreContext } from './types.js'

/**
 * How a teardown is delivered, for the log note: the signal on POSIX; on Windows every stop is
 * a forced `taskkill`, and naming a signal that was never sent would mislead.
 */
function via(signal: 'SIGTERM' | 'SIGKILL'): string {
	return isWindows() ? 'taskkill' : signal
}

export function stopProcess(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		clearTimers(entry)

		const wasLive = isRunning(entry.child)

		beginTeardown(entry, () => {
			entry.restartRetries = 0

			// Only when we actually signalled a live child — beginTeardown runs this synchronously
			// for an already-dead one, where a "stopped" note would be spurious (and the matching
			// "stopping..." note above was likewise skipped).
			if (wasLive) note(entry, 'stopped')

			setStatus(ctx, name, 'stopped')
		})

		if (wasLive) {
			note(entry, `stopping (${via('SIGTERM')})...`)

			markLogChanged(ctx)
		}
	})
}

export function restartProcess(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		const workspace = entry.process.workspace

		const doRestart = () => {
			// Shutdown may have begun while the child was closing; don't respawn into it.
			if (ctx.stopping) return

			entry.restartRetries = 0

			entry.process.url = undefined

			note(entry, 'restarting...')

			spawnWorkspace(ctx, workspace)
		}

		clearTimers(entry)

		const wasLive = isRunning(entry.child)

		beginTeardown(entry, doRestart)

		if (wasLive) {
			note(entry, `stopping for restart (${via('SIGTERM')})...`)

			markLogChanged(ctx)
		}
	})
}

export function pauseProcess(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		// No live child to freeze, or already paused.
		if (!isRunning(entry.child) || entry.pausedFrom !== null) return

		// Say why the key did nothing rather than leave the press unanswered.
		if (!supportsSuspend()) {
			note(entry, "pause isn't supported on Windows")

			markLogChanged(ctx)

			return
		}

		// A startup/error/restart timer firing while the child is suspended would flip the
		// status out from under `paused`.
		clearTimers(entry)

		entry.pausedFrom = entry.process.status

		killTree(entry.child, 'SIGSTOP')

		note(entry, 'paused (SIGSTOP)')

		setStatus(ctx, name, 'paused')
	})
}

export function resumeProcess(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		if (entry.pausedFrom === null) return

		const restore = entry.pausedFrom

		entry.pausedFrom = null

		if (isRunning(entry.child)) killTree(entry.child, 'SIGCONT')

		// Reset the idle clock so the just-woken process isn't probed for a stall it never had.
		entry.lastOutputAt = Date.now()

		note(entry, 'resumed (SIGCONT)')

		setStatus(ctx, name, restore)
	})
}

export function killProcess(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		clearTimers(entry)

		const wasLive = isRunning(entry.child)

		// SIGKILL with no SIGTERM grace, for a wedged process that ignores a polite stop.
		// Like stop, schedules no restart.
		beginTeardown(
			entry,
			() => {
				entry.restartRetries = 0

				if (wasLive) note(entry, 'killed')

				setStatus(ctx, name, 'stopped')
			},
			'SIGKILL',
		)

		if (wasLive) {
			note(entry, `killing (${via('SIGKILL')})...`)

			markLogChanged(ctx)
		}
	})
}

/** Start a process held in `conflict` now, without waiting for its port to free. */
export function startAnyway(ctx: StoreContext, name: string): void {
	if (ctx.stopping) return

	withEntry(ctx, name, (entry) => {
		if (entry.process.status !== 'conflict') return

		cancelPortCheck(entry)

		note(entry, 'starting anyway')

		spawnWorkspace(ctx, entry.process.workspace, { portChecked: true })
	})
}

export function clearLogs(ctx: StoreContext, name: string): void {
	withEntry(ctx, name, (entry) => {
		entry.process.logs.clear()

		markLogChanged(ctx)
	})
}
