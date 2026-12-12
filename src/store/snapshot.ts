import type { LogView } from '../logs/index.js'
import type { ProcessRow, WorkspaceProcess } from '../types.js'
import type { StoreContext } from './types.js'

export function subscribe(ctx: StoreContext, listener: () => void): () => void {
	ctx.listeners.add(listener)

	return () => ctx.listeners.delete(listener)
}

/** Whether a row still shows exactly what the live process holds. */
function rowMatches(row: ProcessRow, proc: WorkspaceProcess): boolean {
	return (
		row.workspace === proc.workspace &&
		row.status === proc.status &&
		row.url === proc.url &&
		row.conflict === proc.conflict &&
		row.metrics?.cpu === proc.metrics?.cpu &&
		row.metrics?.mem === proc.metrics?.mem
	)
}

/**
 * The rows in display order. Rebuilt only after `markChanged`; a log line alone leaves the
 * array, and every row in it, the same object. A rebuild reuses the previous row for any
 * process whose shown fields didn't change, so the array changes identity but untouched rows
 * don't, and the view can skip them by reference.
 */
export function getSnapshot(ctx: StoreContext): readonly ProcessRow[] {
	if (!ctx.dirty) return ctx.snapshot

	const previous = new Map(ctx.snapshot.map((row) => [row.workspace.name, row]))

	const rows: ProcessRow[] = []

	for (const name of ctx.order) {
		const proc = ctx.entries.get(name)?.process

		if (!proc) continue

		const prior = previous.get(name)

		rows.push(
			prior && rowMatches(prior, proc)
				? prior
				: {
						workspace: proc.workspace,
						status: proc.status,
						url: proc.url,
						conflict: proc.conflict,
						metrics: proc.metrics,
					},
		)
	}

	const unchanged =
		rows.length === ctx.snapshot.length && rows.every((row, i) => row === ctx.snapshot[i])

	if (!unchanged) ctx.snapshot = rows

	ctx.dirty = false

	return ctx.snapshot
}

/** The named process's scrollback, read-only, or undefined if no such process is tracked. */
export function getLog(ctx: StoreContext, name: string): LogView | undefined {
	return ctx.entries.get(name)?.process.logs
}

function notify(ctx: StoreContext): void {
	for (const listener of ctx.listeners) listener()
}

/**
 * Something a row shows changed (status, URL, metrics, membership or order): mark the rows
 * stale and notify subscribers (React + internal waiters).
 */
export function markChanged(ctx: StoreContext): void {
	ctx.dirty = true

	notify(ctx)
}

/**
 * Only a process's log changed. The ring's own revision already records that, so the rows
 * stay valid; subscribers are still notified so the log view can re-read.
 */
export function markLogChanged(ctx: StoreContext): void {
	notify(ctx)
}
