/**
 * Per-process log handling. {@link ./parse.ts} holds the side-effect-free line
 * parser and sanitizers; {@link ./ring.ts} the fixed-capacity scrollback each process
 * writes into; {@link ./buffer.ts} the scrollback size and viewport maths; {@link ./keys.ts}
 * stable row keys; {@link ./search.ts} query matching, highlight runs and the incremental
 * match index. All are pure and unit-testable without spawning a child.
 */

export {
	type LogWindow,
	MAX_LOGS,
	reconcileScroll,
	revealLine,
	visibleLogRange,
} from './buffer.js'
export { type LogRow, logRowKeys } from './keys.js'
export { parseLine, sanitizeForDisplay, stripAnsi } from './parse.js'
export { createLogRing, type LogRing, type LogView } from './ring.js'
export {
	appendQuery,
	compileNeedle,
	createMatchIndex,
	highlightSegments,
	lineMatches,
	MAX_QUERY_LENGTH,
	type MatchIndex,
	type Needle,
	type SearchState,
	type Segment,
	stepMatch,
} from './search.js'
