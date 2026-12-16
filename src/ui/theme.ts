/**
 * Colour palette and status glyphs. No Ink/React imports, so every helper is unit-testable.
 */

import type { Status } from '../types.js'
import { isPlainObject } from '../utilities.js'

/** The slots every theme must fill. Consumers read these by name at render time. */
export interface ColorPalette {
	// Brand: the title, panel headings and loading screen
	accent: string
	// Status
	success: string
	warning: string
	error: string
	pending: string
	// Selection
	highlight: string
	// Text
	muted: string
	dim: string
	separator: string
	// Misc
	url: string
}

type SharedColors = Pick<
	ColorPalette,
	'success' | 'warning' | 'error' | 'pending' | 'highlight' | 'muted' | 'dim' | 'separator'
>

/**
 * Neutral slots shared verbatim by every theme: greys, the frost-white highlight, and the
 * pending tone. One source of truth, spread into each palette so they can't drift apart;
 * per-theme personality lives in the accent/status colours below.
 */
const SHARED: SharedColors = {
	success: '#15FA5A',
	warning: '#FACC15',
	error: '#F87171',
	pending: '#8D93A0',
	highlight: '#faf9f6',
	muted: '#8D93A0',
	dim: '#6B7280',
	separator: '#353940',
}

/**
 * Built-in palettes, named for the realms of Norse cosmology (fitting for a tool named
 * after Odin's all-seeing high seat). `success`/`warning`/`error` stay green/amber/red
 * across every theme so a status glyph never misreads; personality lives in the accent
 * colours, with neutral slots pulled from {@link SHARED}.
 */
export const themes = {
	// Default — electric purples, sky blues, and starlight whites.
	bifrost: {
		accent: '#BEC7F9',
		url: '#BEC7F9',
		...SHARED,
	},
	// Ice — glacial blues, frost-white highlights.
	niflheim: {
		accent: '#82C8FA',
		url: '#82C8FA',
		...SHARED,
	},
	// Fire — molten oranges, ember golds, lime success.
	muspelheim: {
		accent: '#FCBB8D',
		url: '#FCBB8D',
		...SHARED,
	},
	// Realm of the Vanir and Freyja — blossom pinks.
	vanaheim: {
		accent: '#F9A8D4',
		url: '#F9A8D4',
		...SHARED,
	},
} as const satisfies Record<string, ColorPalette>

/** Selectable theme names — the keys of {@link themes}. */
export type ThemeName = keyof typeof themes

/**
 * A custom theme, as `#rgb` or `#rrggbb` hex. Every key is optional: whatever is left out
 * keeps the default theme's colour.
 */
export interface ThemeOptions {
	/** The title, panel headings and loading screen. */
	accent?: string
	/** Workspace URLs. Defaults to `accent` when that's set. */
	url?: string
	/** Running workspaces (`watching`) and the header's status dot. */
	success?: string
	/** `building`, `idle`, `paused` and `conflict`, plus high memory. */
	warning?: string
	/** `error` and `timeout`, plus very high CPU or memory. */
	error?: string
	/** `pending` and `stopped`. */
	pending?: string
}

/** The keys {@link ThemeOptions} accepts. */
export const THEME_OPTION_KEYS = [
	'accent',
	'url',
	'success',
	'warning',
	'error',
	'pending',
] as const

/** A preset name or a custom palette — what `--theme` and the config's `theme` resolve to. */
export type Theme = ThemeName | ThemeOptions

/**
 * Elemental aliases for the realm names: `--theme=ice` resolves to `niflheim`
 * (`fire`→`muspelheim`, `bloom`→`vanaheim`). Accepted anywhere a theme name is — both the
 * CLI flag and the persisted config flow through {@link parseTheme}.
 */
export const THEME_ALIASES = {
	ice: 'niflheim',
	fire: 'muspelheim',
	bloom: 'vanaheim',
} as const satisfies Record<string, ThemeName>

/** The palette used when none is configured. */
export const DEFAULT_THEME: ThemeName = 'bifrost'

/**
 * Narrow an untrusted value to a known theme name, resolving an elemental alias
 * ({@link THEME_ALIASES}) to its canonical realm, or `undefined` if it's neither.
 */
export function parseTheme(value: unknown): ThemeName | undefined {
	if (typeof value !== 'string') return undefined

	if (value in themes) return value as ThemeName

	return value in THEME_ALIASES ? THEME_ALIASES[value as keyof typeof THEME_ALIASES] : undefined
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** Normalize `#rgb` / `#rrggbb` to upper-case `#RRGGBB`, or `undefined` if it isn't hex. */
function parseHex(value: unknown): string | undefined {
	if (typeof value !== 'string' || !HEX.test(value)) return undefined

	const digits = value.slice(1).toUpperCase()

	return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
}

/** {@link parseThemeOptions}'s result: the colours that survived and the keys it dropped. */
export interface ParsedThemeOptions {
	options: ThemeOptions
	/** Keys dropped for being unknown or not a hex colour, in source order. */
	invalid: string[]
}

/**
 * Narrow an untrusted value to {@link ThemeOptions}, key by key: a known
 * {@link THEME_OPTION_KEYS} key with a hex value is kept as `#RRGGBB`; anything else is
 * listed in `invalid` so the caller can warn, and the rest of the theme still applies.
 * `undefined` if the value isn't a plain object.
 */
export function parseThemeOptions(value: unknown): ParsedThemeOptions | undefined {
	if (!isPlainObject(value)) return undefined

	const options: ThemeOptions = {}

	const invalid: string[] = []

	for (const [key, raw] of Object.entries(value)) {
		const hex = (THEME_OPTION_KEYS as readonly string[]).includes(key) ? parseHex(raw) : undefined

		if (hex) options[key as keyof ThemeOptions] = hex
		else invalid.push(key)
	}

	return { options, invalid }
}

/**
 * The full palette for a preset name or custom options. Custom options start from the default
 * theme; a custom `accent` also colours URLs unless `url` is set.
 */
export function resolvePalette(theme: Theme): ColorPalette {
	if (typeof theme === 'string') return themes[theme]

	const base = themes[DEFAULT_THEME]

	const { accent, url, ...status } = theme

	return {
		...base,
		...(accent && { accent, url: accent }),
		...(url && { url }),
		...status,
	}
}

/**
 * The active palette. A live binding: importers see whatever {@link setTheme} last set.
 * The dashboard picks a theme once at boot before the first render, so render-time reads
 * of `colors.*` always resolve to the chosen palette.
 */
export let colors: ColorPalette = themes[DEFAULT_THEME]

/** Build the status → glyph map for a palette. */
function buildStatusDisplay(
	c: ColorPalette,
): Record<Status, { color: string; label: string; glyph: string }> {
	// Glyphs stay within ● / ○ / ✖: the half-circle and pause glyphs render from an oversized
	// fallback font that breaks the baseline. Colour and label carry the rest of the state.
	return {
		pending: { color: c.pending, label: 'pending', glyph: '○' },
		building: { color: c.warning, label: 'building', glyph: '○' },
		watching: { color: c.success, label: 'watching', glyph: '●' },
		ready: { color: c.success, label: 'watching', glyph: '●' },
		error: { color: c.error, label: 'error', glyph: '✖' },
		stopped: { color: c.pending, label: 'stopped', glyph: '○' },
		idle: { color: c.warning, label: 'idle', glyph: '○' },
		paused: { color: c.warning, label: 'paused', glyph: '○' },
		timeout: { color: c.error, label: 'timeout', glyph: '✖' },
		conflict: { color: c.warning, label: 'conflict', glyph: '✖' },
	}
}

/** Status → colour/label/glyph for the active palette. Rebuilt by {@link setTheme}. */
export let statusDisplay = buildStatusDisplay(colors)

/** Switch the active palette. Call once at startup before rendering. */
export function setTheme(theme: Theme): void {
	colors = resolvePalette(theme)

	statusDisplay = buildStatusDisplay(colors)
}
