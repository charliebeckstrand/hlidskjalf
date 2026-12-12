/**
 * React hooks for the dashboard. {@link ./use-log-scroll.ts} drives the log panel's
 * scroll offset, following the tail by default and paging back on PgUp/PgDn/Home/End;
 * {@link ./use-log-search.ts} keeps the selected log's search matches and moves between them
 * on n/N;
 * {@link ./use-terminal-size.ts} tracks the live terminal dimensions, re-rendering on
 * resize (debounced until the size settles); {@link ./use-frames.ts} hands the app's frame
 * scheduler to whatever renders from outside React; {@link ./use-spinner-frame.ts} turns
 * the spinner on those frames; {@link ./use-raw-mode-supported.ts} tells key handlers whether stdin can
 * take input at all. They lean on React or Ink hooks, so none is unit-testable without a
 * render; the logic they call lives in pure modules.
 */

export { FramesContext, useFrameSubscribe } from './use-frames.js'
export { type LogScroll, useLogScroll } from './use-log-scroll.js'
export { type LogSearch, useLogSearch } from './use-log-search.js'
export { useRawModeSupported } from './use-raw-mode-supported.js'
export { useSpinnerFrame } from './use-spinner-frame.js'
export { type TerminalSize, useTerminalSize } from './use-terminal-size.js'
