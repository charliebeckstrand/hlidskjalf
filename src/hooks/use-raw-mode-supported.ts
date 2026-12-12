import { useStdin } from 'ink'

/**
 * Whether stdin can enter raw mode, which every `useInput` needs. Piped or redirected stdin
 * (CI, `hlidskjalf < /dev/null`, no PTY) can't, and an unconditional `useInput` there throws
 * at mount and crashes the app, so key handlers gate `isActive` on this and the dashboard
 * renders read-only instead. Ink reports support as `stdin.isTTY`, which is undefined rather
 * than false on redirected stdin, and `useInput` treats an undefined `isActive` as active, so
 * the result is coerced to a boolean.
 */
export function useRawModeSupported(): boolean {
	return useStdin().isRawModeSupported === true
}
