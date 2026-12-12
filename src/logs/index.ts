/**
 * Per-process log handling. {@link ./parse.ts} holds the side-effect-free line
 * parser and sanitizers; {@link ./ring.ts} the fixed-capacity scrollback each process
 * writes into; {@link ./buffer.ts} the scrollback size and viewport maths; {@link ./keys.ts}
 * stable row keys. All are pure and unit-testable without spawning a child.
 */

export {
	type LogWindow,
	MAX_LOGS,
	reconcileScroll,
	visibleLogRange,
} from './buffer.js'
export { type LogRow, logRowKeys } from './keys.js'
export { parseLine, sanitizeForDisplay, stripAnsi } from './parse.js'
export { createLogRing, type LogRing, type LogView } from './ring.js'
