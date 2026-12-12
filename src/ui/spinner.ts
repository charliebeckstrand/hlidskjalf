/** Braille "dots" spinner frames, as in cli-spinners' `dots`. */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const

/**
 * The spinner glyph for animation step `step`, wrapping around the frames. Every spinner on
 * screen reads the same step, so they all stay in phase.
 */
export function spinnerGlyph(step: number): string {
	return SPINNER_FRAMES[step % SPINNER_FRAMES.length] as string
}
