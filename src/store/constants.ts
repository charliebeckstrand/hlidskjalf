/**
 * Quiet spell after a process's last error line beyond which ordinary output counts as
 * evidence it recovered, reverting it from `error` to its last good status. Output sooner
 * than this is the error's own continuation (a stack trace), not recovery.
 */
export const ERROR_RECOVERY_MS = 5000

/** Unexpected exits to auto-restart through (with backoff) before giving up on `error`. */
export const MAX_RESTART_RETRIES = 3

/**
 * Base delay before the first auto-restart after an unexpected exit; doubles on each
 * further attempt (exponential backoff).
 */
export const RESTART_DELAY_MS = 1000

/** Gap between port checks while a process waits in `conflict` for its port to free. */
export const PORT_RETRY_MS = 2000

/** How long a spawned process has to reach `ready`/`watching` before it's marked `timeout`. */
export const STARTUP_TIMEOUT_MS = 120_000

/**
 * Byte ceiling on the line-reassembly buffer: a newline-less run past this is flushed
 * whole, so a child that never emits a newline can't buffer without bound.
 */
export const MAX_BUFFER_SIZE = 65_536

/** Longest a single output line is parsed for status and URL; longer lines are cut first. */
export const MAX_LINE_LENGTH = 8192

/**
 * Longest a line is kept in the scrollback. The log panel truncates every line to the
 * terminal's width, so text past a few hundred columns is never seen, yet Ink's text caches
 * key on the whole line and hold thousands of them. Cutting stored lines here bounds both the
 * scrollback and those caches; 2048 leaves room for colour codes on a very wide terminal.
 */
export const MAX_LOG_LINE_LENGTH = 2048

/** Grace period after SIGTERM before a lingering child is force-killed with SIGKILL. */
export const KILL_GRACE_MS = 5000
