import type { LogRing } from './logs/index.js'
import type { ThemeName } from './ui/index.js'

export type WorkspaceKind = 'package' | 'app' | 'service'

export type Status =
	| 'pending'
	| 'building'
	| 'watching'
	| 'ready'
	| 'error'
	| 'stopped'
	| 'idle'
	| 'paused'
	| 'timeout'
	| 'conflict'

export interface Workspace {
	name: string
	kind: WorkspaceKind
	deps: string[]
	/** The port its `dev` script or dotenv files pin, if any. See `declaredPort`. */
	port?: number
}

export interface Metrics {
	cpu: number
	mem: number
}

/** A port a workspace needs that something else already holds. Immutable; replaced on change. */
export interface PortConflict {
	port: number
	/** Who holds it, short enough for a table cell (`node (pid 4123)`, `workspace api`). */
	holder?: string
}

/** The store's live, mutable record for one supervised process. */
export interface WorkspaceProcess {
	workspace: Workspace
	status: Status
	url?: string
	/** Set while the process waits in `conflict` for its port to free. */
	conflict?: PortConflict
	logs: LogRing
	metrics?: Metrics
}

/**
 * One dashboard row: an immutable copy of the fields the process table shows. The store
 * hands out a new row object only when one of these fields changes, so a view can compare
 * rows by reference. Logs aren't part of it: log output changes far more often than any
 * row, and it reaches the view separately (`Store.getLog`).
 */
export type ProcessRow = Readonly<Omit<WorkspaceProcess, 'logs'>>

export type SortOrder = 'alphabetical' | 'run'

export interface Options {
	root: string
	filter?: string[]
	order: SortOrder
	title: string
	showMetrics: boolean
	watch: boolean
	theme: ThemeName
	/** Port overrides per workspace name; `false` skips the port check. From config only. */
	ports: Readonly<Record<string, number | false>>
}
