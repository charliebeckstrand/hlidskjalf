import type { ChildProcess } from 'node:child_process'
import { isWindows, killTreeByPid, killTreeByPidSync } from '../platform/index.js'
import { createUnrefTimer } from '../timers.js'
import { KILL_GRACE_MS } from './constants.js'

/** Whether a child is still running: exists and the OS hasn't reported it exiting. */
export function isRunning(child: ChildProcess | null | undefined): child is ChildProcess {
	return !!child && child.exitCode === null && child.signalCode === null
}

/**
 * Whether `child`'s pid still names its tree. A POSIX process-group id stays reserved while
 * any member lives, so signalling `-pid` after the leader exits still reaches the survivors.
 * Windows reuses a pid as soon as the process is gone, so a tree kill keyed on an exited
 * child's pid could take down an unrelated program; only a live root is safe to target.
 */
function pidNamesTree(child: ChildProcess): boolean {
	return child.pid !== undefined && (!isWindows() || isRunning(child))
}

/**
 * Terminate a dev child and everything it spawned. Dev processes run in their own tree
 * (see `spawn`), killed as a unit; without that, `pnpm`'s grandchild (the real server) is
 * orphaned and keeps holding its port. Falls back to the bare child if the tree is already
 * gone.
 */
export function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
	if (pidNamesTree(child) && killTreeByPid(child.pid as number, signal)) return

	try {
		child.kill(signal)
	} catch {
		// Already dead.
	}
}

/**
 * {@link killTree} with `SIGKILL`, finished before returning: for a `process.on('exit')`
 * handler, where an asynchronous `taskkill` would never run.
 */
export function killTreeSync(child: ChildProcess): void {
	if (pidNamesTree(child) && killTreeByPidSync(child.pid as number)) return

	try {
		child.kill('SIGKILL')
	} catch {
		// Already dead.
	}
}

/**
 * Arm a force-kill: SIGKILL the group if it hasn't fully closed within the grace period
 * after its SIGTERM. Returns the unref'd timer for the caller to cancel.
 *
 * The caller cancels this timer on the child's `close` event, so if it ever fires the group
 * still hasn't finished exiting — and completion is keyed on `close` (stdio drain), not on
 * the direct child's exit. A dev toolchain whose `pnpm` wrapper exits by code while the real
 * server it spawned keeps the inherited pipes open leaves `child.exitCode` set but the group
 * alive; gating on `exitCode === null` would skip the SIGKILL, so `close` would never fire
 * and teardown/shutdown would wait forever. Force-kill the whole group unconditionally.
 */
export function escalateKill(child: ChildProcess): ReturnType<typeof setTimeout> {
	return createUnrefTimer(KILL_GRACE_MS, () => {
		killTree(child, 'SIGKILL')

		// Windows can't reach a survivor whose root already exited (see pidNamesTree), and its
		// open pipes would hold `close` back forever. Drop our ends so `close` fires; a survivor
		// writing to them then fails with EPIPE.
		if (isWindows()) {
			child.stdout?.destroy()
			child.stderr?.destroy()
		}
	})
}
