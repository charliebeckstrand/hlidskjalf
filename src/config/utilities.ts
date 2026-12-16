/**
 * Loader internals for {@link ./index.ts}: the file-name table, the untrusted-input
 * validator, and the two config sources (a `hlidskjalf` package.json key and a dedicated
 * config file). Kept apart from the public surface so the entry stays a thin contract.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { sanitizeForDisplay } from '../logs/index.js'
import { parsePort } from '../ports/index.js'
import {
	parseTheme,
	parseThemeOptions,
	THEME_ALIASES,
	THEME_OPTION_KEYS,
	themes,
} from '../ui/index.js'
import { isPlainObject } from '../utilities.js'
import { isValidPackageName, normalizeFilters } from '../workspaces.js'
import type { Config } from './types.js'

/**
 * Config file names tried in order, highest priority first. The `.ts` form is the
 * documented default; Node strips its types on import (>=22.18), so no build step is
 * needed. `.mjs`/`.js` are accepted for projects that prefer plain JS.
 */
const CONFIG_FILES = ['hlidskjalf.config.ts', 'hlidskjalf.config.mjs', 'hlidskjalf.config.js']

/** package.json key that may hold the same config inline. */
const PACKAGE_JSON_KEY = 'hlidskjalf'

const THEME_EXPECTED = `expected one of ${[...Object.keys(themes), ...Object.keys(THEME_ALIASES)].join(', ')}, or an object of hex colours (${THEME_OPTION_KEYS.join(', ')})`

/**
 * Coerce an untrusted object into a validated Config, silently dropping any field with
 * the wrong type or an out-of-range value. Returns only the surviving keys so merging
 * stays additive.
 */
function validate(raw: unknown, source: string): Config {
	if (!isPlainObject(raw)) {
		console.error(`Ignoring ${source}: expected a config object.`)

		return {}
	}

	const config: Config = {}

	if (Array.isArray(raw.filter)) {
		const strings = raw.filter.filter((v): v is string => typeof v === 'string')

		const filter = normalizeFilters(strings)

		if (filter.length) config.filter = filter
	}

	if (raw.order === 'run' || raw.order === 'alphabetical') config.order = raw.order

	// A title from an untrusted package.json key (pure JSON, no code execution) is
	// still rendered raw in the header — strip terminal escapes before it gets there.
	if (typeof raw.title === 'string') config.title = sanitizeForDisplay(raw.title)

	if (typeof raw.metrics === 'boolean') config.metrics = raw.metrics

	if (typeof raw.watch === 'boolean') config.watch = raw.watch

	if (raw.theme !== undefined) {
		const theme = validateTheme(raw.theme, source)

		if (theme) config.theme = theme
	}

	const ports = validatePorts(raw.ports)

	if (ports) config.ports = ports

	return config
}

/**
 * A preset name, or a custom theme validated key by key: each unknown or non-hex key is
 * dropped with its own warning and the rest still applies. Undefined (with a warning) when
 * the value is neither, or when every custom key was dropped.
 */
function validateTheme(raw: unknown, source: string): Config['theme'] {
	const name = parseTheme(raw)

	if (name) return name

	const parsed = parseThemeOptions(raw)

	if (!parsed) {
		console.error(`Ignoring theme in ${source}: ${THEME_EXPECTED}.`)

		return undefined
	}

	for (const key of parsed.invalid) {
		const reason = (THEME_OPTION_KEYS as readonly string[]).includes(key)
			? 'expected a #rgb or #rrggbb hex colour'
			: `expected one of ${THEME_OPTION_KEYS.join(', ')}`

		console.error(`Ignoring theme.${sanitizeForDisplay(key)} in ${source}: ${reason}.`)
	}

	// Every key bad: nothing of the theme survives, so don't let an empty object override a
	// lower-priority source's theme.
	if (parsed.invalid.length > 0 && Object.keys(parsed.options).length === 0) return undefined

	return parsed.options
}

/**
 * Keep the `ports` entries whose key is a valid package name and whose value is a port
 * (1–65535) or `false`. Undefined when none survive.
 */
function validatePorts(raw: unknown): Record<string, number | false> | undefined {
	if (!isPlainObject(raw)) return undefined

	const ports: Record<string, number | false> = {}

	for (const [name, value] of Object.entries(raw)) {
		if (!isValidPackageName(name)) continue

		if (value === false) ports[name] = false
		else if (Number.isInteger(value) && parsePort(String(value)) !== undefined) {
			ports[name] = value as number
		}
	}

	return Object.keys(ports).length > 0 ? ports : undefined
}

/** Read and validate the `hlidskjalf` key from the root package.json, if present. */
export function fromPackageJson(root: string): Config {
	const path = join(root, 'package.json')

	if (!existsSync(path)) return {}

	let parsed: unknown

	try {
		parsed = JSON.parse(readFileSync(path, 'utf-8'))
	} catch {
		return {}
	}

	if (!isPlainObject(parsed)) return {}

	const key = parsed[PACKAGE_JSON_KEY]

	if (key === undefined) return {}

	return validate(key, `package.json "${PACKAGE_JSON_KEY}" key`)
}

/** Import the first config file that exists and validate its default export. */
export async function fromConfigFile(root: string): Promise<Config> {
	for (const name of CONFIG_FILES) {
		const path = join(root, name)

		if (!existsSync(path)) continue

		try {
			const mod = (await import(pathToFileURL(path).href)) as { default?: unknown }

			return validate(mod.default ?? mod, name)
		} catch (err) {
			console.error(`Ignoring ${name}: ${err instanceof Error ? err.message : 'failed to load'}`)

			return {}
		}
	}

	return {}
}
