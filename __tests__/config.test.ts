import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineConfig, loadConfig } from '../src/config/index.js'

const CONFIG_SRC = fileURLToPath(new URL('../src/config/index.ts', import.meta.url))

describe('defineConfig', () => {
	it('returns its argument unchanged (identity helper)', () => {
		const cfg = { order: 'run', metrics: true } as const
		expect(defineConfig(cfg)).toBe(cfg)
	})
})

describe('loadConfig', () => {
	let tmpDir: string

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'hlidskjalf-config-'))

		// Several cases expect validation warnings; silence them to keep output clean.
		vi.spyOn(console, 'error').mockImplementation(() => {})
	})

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true })
		vi.restoreAllMocks()
	})

	const write = (name: string, contents: string) => fs.writeFileSync(join(tmpDir, name), contents)

	it('returns an empty config when nothing is present', async () => {
		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('reads the package.json "hlidskjalf" key and ignores a keyless or broken file', async () => {
		write('package.json', JSON.stringify({ hlidskjalf: { order: 'run', metrics: true } }))

		expect(await loadConfig(tmpDir)).toEqual({ order: 'run', metrics: true })

		write('package.json', JSON.stringify({ name: 'root' }))

		expect(await loadConfig(tmpDir)).toEqual({})

		write('package.json', '{ not valid json')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('ignores a hlidskjalf key that is not an object', async () => {
		write('package.json', JSON.stringify({ hlidskjalf: 'not-an-object' }))

		const err = vi.spyOn(console, 'error').mockImplementation(() => {})

		expect(await loadConfig(tmpDir)).toEqual({})

		expect(err).toHaveBeenCalled()
	})

	it('reads the default export of hlidskjalf.config.ts', async () => {
		write('hlidskjalf.config.ts', 'export default { order: "run", title: "Mine", watch: false }')

		expect(await loadConfig(tmpDir)).toEqual({ order: 'run', title: 'Mine', watch: false })
	})

	it('supports defineConfig imported from the package entry', async () => {
		write(
			'hlidskjalf.config.ts',
			`import { defineConfig } from ${JSON.stringify(CONFIG_SRC)}\n` +
				'export default defineConfig({ metrics: true })',
		)

		expect(await loadConfig(tmpDir)).toEqual({ metrics: true })
	})

	it('lets the config file override the package.json key, merging the rest', async () => {
		write('package.json', JSON.stringify({ hlidskjalf: { order: 'run', metrics: true } }))

		write('hlidskjalf.config.ts', 'export default { order: "alphabetical" }')

		expect(await loadConfig(tmpDir)).toEqual({ order: 'alphabetical', metrics: true })
	})

	// Each case uses a fresh tmpDir: the dynamic import caches on the config file's path,
	// so a reused path would serve a stale module.
	it('drops fields with the wrong type or out-of-range values', async () => {
		write(
			'hlidskjalf.config.ts',
			'export default { order: "sideways", metrics: "yes", title: 5, watch: 1 }',
		)

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('keeps a known theme name', async () => {
		write('hlidskjalf.config.ts', 'export default { theme: "niflheim" }')

		expect(await loadConfig(tmpDir)).toEqual({ theme: 'niflheim' })
	})

	it('drops an unknown theme name with a warning', async () => {
		write('hlidskjalf.config.ts', 'export default { theme: "yggdrasil" }')

		expect(await loadConfig(tmpDir)).toEqual({})

		expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Ignoring theme'))
	})

	it('keeps custom theme colours, normalized to #RRGGBB', async () => {
		write('hlidskjalf.config.ts', 'export default { theme: { accent: "#e11", url: "#fecdd3" } }')

		expect(await loadConfig(tmpDir)).toEqual({ theme: { accent: '#EE1111', url: '#FECDD3' } })
	})

	it('drops only the malformed or unknown custom theme keys, each with a warning', async () => {
		write(
			'hlidskjalf.config.ts',
			'export default { theme: { accent: "#e11", url: "blue", accentBright: "#000" } }',
		)

		expect(await loadConfig(tmpDir)).toEqual({ theme: { accent: '#EE1111' } })

		expect(console.error).toHaveBeenCalledTimes(2)

		expect(console.error).toHaveBeenCalledWith(
			'Ignoring theme.url in hlidskjalf.config.ts: expected a #rgb or #rrggbb hex colour.',
		)

		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining(
				'Ignoring theme.accentBright in hlidskjalf.config.ts: expected one of accent, url',
			),
		)
	})

	it('drops a custom theme whose every key is bad', async () => {
		for (const theme of ['{ accent: "red" }', '{ success: 3 }', '{ accentBright: "#000" }']) {
			write('hlidskjalf.config.ts', `export default { theme: ${theme} }`)

			expect(await loadConfig(tmpDir)).toEqual({})
		}
	})

	it('lets an all-bad custom theme fall back to the package.json theme', async () => {
		write('package.json', JSON.stringify({ hlidskjalf: { theme: 'niflheim' } }))

		write('hlidskjalf.config.ts', 'export default { theme: { accent: "red" } }')

		expect(await loadConfig(tmpDir)).toEqual({ theme: 'niflheim' })
	})

	it('keeps an empty custom theme', async () => {
		write('hlidskjalf.config.ts', 'export default { theme: {} }')

		expect(await loadConfig(tmpDir)).toEqual({ theme: {} })
	})

	it('strips terminal escapes from a dropped theme key in its warning', async () => {
		write('package.json', JSON.stringify({ hlidskjalf: { theme: { '\u001b[2Jx': '#fff' } } }))

		expect(await loadConfig(tmpDir)).toEqual({})

		expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Ignoring theme.'))

		expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('\u001b'))
	})

	it('keeps valid port entries and drops the rest', async () => {
		write(
			'hlidskjalf.config.ts',
			'export default { ports: { web: 3000, docs: false, api: "4000", "Bad Name": 1, big: 70000, half: 1.5, off: true } }',
		)

		expect(await loadConfig(tmpDir)).toEqual({ ports: { web: 3000, docs: false } })
	})

	it('drops a ports value that is not an object', async () => {
		write('hlidskjalf.config.ts', 'export default { ports: [3000] }')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('drops a ports object none of whose entries is valid', async () => {
		write('hlidskjalf.config.ts', 'export default { ports: { "Bad Name": 3000, web: 0 } }')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('keeps only valid filter entries', async () => {
		write('hlidskjalf.config.ts', 'export default { filter: ["web", "api...", "Bad Name", 42] }')

		expect(await loadConfig(tmpDir)).toEqual({ filter: ['web', 'api...'] })
	})

	it('drops a non-array filter', async () => {
		write('hlidskjalf.config.ts', 'export default { filter: "web" }')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('drops a filter whose every entry is invalid', async () => {
		write('hlidskjalf.config.ts', 'export default { filter: ["Bad Name", 42] }')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('ignores a package.json whose top-level value is not an object', async () => {
		write('package.json', '"just a string"')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	// The package.json key is pure JSON (no code execution), so a hostile title there
	// must not smuggle terminal escapes into the header that renders it raw.
	it('strips terminal escapes from a title in the package.json key', async () => {
		write(
			'package.json',
			JSON.stringify({ hlidskjalf: { title: 'My\x1b]0;pwned\x07App\x1b[2J\x07' } }),
		)

		expect(await loadConfig(tmpDir)).toEqual({ title: 'MyApp' })
	})

	it('ignores a config file that throws on import', async () => {
		write('hlidskjalf.config.ts', 'throw new Error("boom")')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('ignores a config file that throws a non-Error value', async () => {
		write('hlidskjalf.config.ts', 'throw "boom"')

		expect(await loadConfig(tmpDir)).toEqual({})
	})

	it('falls back to named exports when there is no default export', async () => {
		// With no `export default`, the loader validates the module namespace itself, so a
		// config authored with named exports is still honored.
		write('hlidskjalf.config.ts', 'export const order = "run"')

		expect(await loadConfig(tmpDir)).toEqual({ order: 'run' })
	})
})
