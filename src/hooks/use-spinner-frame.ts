import { useEffect, useSyncExternalStore } from 'react'
import { spinnerGlyph } from '../ui/index.js'
import { useFrameSubscribe, useFrames } from './use-frames.js'

/**
 * The current spinner glyph. While mounted, it holds the frame scheduler animating, so the
 * spinner turns in the same frames as store changes rather than on a clock of its own and
 * costs no extra renders. Every spinner reads the same frame count, so they stay in phase.
 * Outside the app it shows the first glyph, still.
 */
export function useSpinnerFrame(): string {
	const frames = useFrames()

	useEffect(() => frames?.animate(), [frames])

	const step = useSyncExternalStore(useFrameSubscribe(), () => frames?.frame() ?? 0)

	return spinnerGlyph(step)
}
