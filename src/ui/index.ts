/**
 * Shared presentation layer: colour palette and status glyphs ({@link ./theme.ts}),
 * terminal primitives — OSC 8 hyperlinks, alternate screen ({@link ./terminal.ts}) —
 * value formatters ({@link ./format.ts}), the shared hint string ({@link ./hints.ts}), the
 * spinner glyphs ({@link ./spinner.ts}), and the frame scheduler that paces renders
 * ({@link ./frame.ts}). No Ink/React imports, so every helper is unit-testable.
 */

export { cpuColor, formatConflict, formatCpu, formatMem, memColor } from './format.js'
export { createFrameScheduler, type FrameScheduler } from './frame.js'
export { HINTS } from './hints.js'
export { spinnerGlyph } from './spinner.js'
export { enterAltScreen, hyperlink, truncateEnd } from './terminal.js'
export {
	type ColorPalette,
	colors,
	DEFAULT_THEME,
	parseTheme,
	parseThemeOptions,
	resolvePalette,
	setTheme,
	statusDisplay,
	THEME_ALIASES,
	THEME_OPTION_KEYS,
	type Theme,
	type ThemeName,
	type ThemeOptions,
	themes,
} from './theme.js'
