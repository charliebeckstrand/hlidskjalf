import { basename } from 'node:path'
import { sanitizeForDisplay, stripAnsi } from '../logs/index.js'
import { findListener, isPortInUse, type Listener } from '../ports/index.js'
import { createUnrefTimer } from '../timers.js'
import type { PortConflict } from '../types.js'
import { isRunning } from './children.js'
import { PORT_RETRY_MS } from './constants.js'
import { note } from './entry.js'
import { setStatus } from './status.js'
import type { StoreContext, WorkspaceEntry } from './types.js'

/**
 * The port to check before starting a workspace: a config override, else the port its `dev`
 * script or dotenv files pin, else the one it reported earlier this session. Undefined when
 * none is known, or config opts the workspace out with `false`.
 */
export function resolvePort(ctx: StoreContext, entry: WorkspaceEntry): number | undefined {
	const { workspace } = entry.process

	const override = ctx.ports[workspace.name]

	if (override === false) return undefined

	return override ?? workspace.port ?? entry.seenPort ?? undefined
}

/**
 * Another tracked workspace whose live process wants `port`. Caught by name rather than by
 * probing: two workspaces started together both find the port free, and the later one would
 * only learn otherwise by crashing on the bind.
 */
function siblingOn(ctx: StoreContext, entry: WorkspaceEntry, port: number): string | undefined {
	for (const [name, other] of ctx.entries) {
		if (other !== entry && isRunning(other.child) && resolvePort(ctx, other) === port) return name
	}

	return undefined
}

/**
 * Who holds a port, for the row (`holder`) and the log (`detail`). A listener in one of the
 * process groups we spawned is ours: a sibling workspace, or a group still draining after a
 * stop. The command line came from another process, so it is scrubbed before display.
 */
function describeListener(
	ctx: StoreContext,
	listener: Listener | undefined,
): { holder?: string; detail: string } {
	if (!listener) return { detail: 'another process' }

	if (listener.pgid !== undefined) {
		for (const [name, entry] of ctx.entries) {
			if (entry.child?.pid === listener.pgid) {
				return { holder: `workspace ${name}`, detail: `workspace ${name}` }
			}
		}

		for (const group of ctx.groups) {
			if (group.pid === listener.pgid) {
				return { holder: 'exiting process', detail: 'a process hlidskjalf is stopping' }
			}
		}
	}

	const command = sanitizeForDisplay(stripAnsi(listener.command))

	// split() always yields at least one element.
	const program = basename(command.split(' ')[0] as string) || 'process'

	return {
		holder: `${program} (pid ${listener.pid})`,
		detail: `${command || program} (pid ${listener.pid})`,
	}
}

/**
 * Check a workspace's port before it starts. Returns false when there is no port to check,
 * so the caller starts it now. Otherwise the check owns the start: it calls `launch` once the
 * port is free, and until then holds the workspace in `conflict`, re-checking every
 * {@link PORT_RETRY_MS}. Cancelled by `cancelPortCheck`, which every user action and teardown
 * reaches through `clearTimers`.
 */
export function holdForPort(ctx: StoreContext, entry: WorkspaceEntry, launch: () => void): boolean {
	if (resolvePort(ctx, entry) === undefined) return false

	entry.portCheck += 1

	void checkPort(ctx, entry, entry.portCheck, launch)

	return true
}

async function checkPort(
	ctx: StoreContext,
	entry: WorkspaceEntry,
	check: number,
	launch: () => void,
): Promise<void> {
	const { name } = entry.process.workspace

	// Anything may happen while a probe is out: a stop or restart (which bumps the check), a
	// removal, shutdown, or a start-anyway that already spawned.
	const current = () =>
		!ctx.stopping &&
		ctx.entries.get(name) === entry &&
		entry.portCheck === check &&
		!isRunning(entry.child)

	// Re-resolved on every retry: a rediscovery can change or drop the declared port.
	const port = resolvePort(ctx, entry)

	const busy = port !== undefined && (await isPortInUse(port))

	if (!current()) return

	const sibling = port === undefined ? undefined : siblingOn(ctx, entry, port)

	if (port === undefined || (!busy && sibling === undefined)) {
		if (entry.process.conflict) note(entry, `port ${entry.process.conflict.port} is free, starting`)

		entry.process.conflict = undefined

		launch()

		return
	}

	const prior = entry.process.conflict

	// Look the holder up only when the conflict is new or moved to another port: the lookup
	// scans every process's fds on Linux, too heavy to repeat on each retry.
	if (prior?.port !== port || (sibling !== undefined && prior.holder !== `workspace ${sibling}`)) {
		const listener = sibling === undefined ? await findListener(port) : undefined

		if (!current()) return

		const { holder, detail } =
			sibling === undefined
				? describeListener(ctx, listener)
				: { holder: `workspace ${sibling}`, detail: `workspace ${sibling}` }

		const conflict: PortConflict = holder === undefined ? { port } : { port, holder }

		entry.process.conflict = conflict

		note(entry, `port ${port} is in use by ${detail}; waiting for it to free`)
	}

	setStatus(ctx, name, 'conflict')

	entry.portRetryTimer = createUnrefTimer(PORT_RETRY_MS, () => {
		entry.portRetryTimer = null

		void checkPort(ctx, entry, check, launch)
	})
}
