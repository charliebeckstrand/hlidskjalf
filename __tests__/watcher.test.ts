import fs, { watch } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Watcher, watchWorkspaces } from '../src/watcher.js'

// Wrap fs.watch with a spy that delegates to the real implementation: the integration
// tests below still observe real filesystem events, while the containment test can assert
// which paths a watcher was actually placed on.
vi.mock('node:fs', async (importActual) => {
	const actual = await importActual<typeof import('node:fs')>()

	return { ...actual, default: actual, watch: vi.fn(actual.watch) }
})

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('watchWorkspaces', () => {
	let tmpDir: string

	let watcher: Watcher | null = null

	beforeEach(() => {
		vi.clearAllMocks()

		tmpDir = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'hlidskjalf-watch-'))

		fs.mkdirSync(join(tmpDir, 'packages'))
	})

	afterEach(() => {
		watcher?.close()

		watcher = null

		fs.rmSync(tmpDir, { recursive: true, force: true })
	})

	function createWorkspace(name: string): void {
		const dir = join(tmpDir, 'packages', name)

		fs.mkdirSync(dir, { recursive: true })

		fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, scripts: { dev: 'x' } }))
	}

	/** Resolves on the next debounced change, or rejects if none arrives in time. */
	function tracker() {
		let count = 0

		let resolve: (() => void) | null = null

		return {
			onChange() {
				count += 1

				resolve?.()

				resolve = null
			},
			next: (ms = 3000) =>
				new Promise<void>((res, rej) => {
					resolve = res

					setTimeout(() => rej(new Error('no change within timeout')), ms).unref()
				}),
			get count() {
				return count
			},
		}
	}

	it('fires when a workspace package.json is added', async () => {
		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		const pending = t.next()

		createWorkspace('web')

		await expect(pending).resolves.toBeUndefined()
	})

	it('fires when an existing workspace package.json changes', async () => {
		createWorkspace('web')

		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		const pending = t.next()

		fs.writeFileSync(
			join(tmpDir, 'packages', 'web', 'package.json'),
			JSON.stringify({ name: 'web', scripts: { dev: 'y' } }),
		)

		await expect(pending).resolves.toBeUndefined()
	})

	it('drops a child watcher when its workspace dir is removed', async () => {
		createWorkspace('web')

		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		// Removing the dir fires the parent watcher, which re-syncs children and must close and
		// forget the watcher on the now-gone dir.
		fs.rmSync(join(tmpDir, 'packages', 'web'), { recursive: true, force: true })

		await expect(t.next()).resolves.toBeUndefined()

		// Re-create the same dir and write its package.json. A stale watcher left on the old
		// inode would not see this; a correctly re-synced one fires again.
		createWorkspace('web')

		await expect(t.next()).resolves.toBeUndefined()
	})

	it('watches a parent dir created after startup', async () => {
		const t = tracker()

		// Only `packages` exists at construction (created in beforeEach); `apps` appears later.
		watcher = watchWorkspaces(tmpDir, t.onChange)

		fs.mkdirSync(join(tmpDir, 'apps'))

		// The root watcher notices the new parent dir and starts watching it.
		await expect(t.next()).resolves.toBeUndefined()

		// A workspace created under the late parent is now observed.
		const dir = join(tmpDir, 'apps', 'web')

		fs.mkdirSync(dir)

		fs.writeFileSync(
			join(dir, 'package.json'),
			JSON.stringify({ name: 'web', scripts: { dev: 'x' } }),
		)

		await expect(t.next()).resolves.toBeUndefined()
	})

	it('keeps watching after a parent dir is removed and recreated', async () => {
		createWorkspace('web')

		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		// Remove the whole parent dir; fs.watch binds to the inode, so the old parent watcher is
		// now on a dead inode. The root watcher must notice and re-sync.
		fs.rmSync(join(tmpDir, 'packages'), { recursive: true, force: true })

		await expect(t.next()).resolves.toBeUndefined()

		fs.mkdirSync(join(tmpDir, 'packages'))

		await expect(t.next()).resolves.toBeUndefined()

		// A workspace under the recreated parent is observed — the parent watcher was re-armed on
		// the new inode rather than left silent on the old one.
		createWorkspace('web')

		await expect(t.next()).resolves.toBeUndefined()
	})

	it('re-arms a parent dir replaced before the watcher could observe it gone', async () => {
		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		// Delete and recreate in one go, as a branch switch or `rm -rf && mkdir` does: by the
		// time the root event is handled the parent exists again, on a new inode.
		fs.rmSync(join(tmpDir, 'packages'), { recursive: true, force: true })

		fs.mkdirSync(join(tmpDir, 'packages'))

		await expect(t.next()).resolves.toBeUndefined()

		createWorkspace('web')

		await expect(t.next()).resolves.toBeUndefined()
	})

	it('re-arms a workspace dir replaced before the watcher could observe it gone', async () => {
		createWorkspace('web')

		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		const dir = join(tmpDir, 'packages', 'web')

		fs.rmSync(dir, { recursive: true, force: true })

		fs.mkdirSync(dir)

		await expect(t.next()).resolves.toBeUndefined()

		fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'web', scripts: {} }))

		await expect(t.next()).resolves.toBeUndefined()
	})

	it('watches a workspace dir symlinked to a target inside the root', async () => {
		const target = join(tmpDir, 'vendor', 'ui')

		fs.mkdirSync(target, { recursive: true })

		const link = join(tmpDir, 'packages', 'ui')

		fs.symlinkSync(target, link)

		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		expect(watch).toHaveBeenCalledWith(link, expect.anything())

		const pending = t.next()

		fs.writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'ui', scripts: {} }))

		await expect(pending).resolves.toBeUndefined()
	})

	it('does not watch a workspace dir symlinked outside the root', () => {
		const outside = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'hlidskjalf-outside-'))

		try {
			fs.writeFileSync(
				join(outside, 'package.json'),
				JSON.stringify({ name: 'evil', scripts: { dev: 'x' } }),
			)

			const link = join(tmpDir, 'packages', 'evil')

			fs.symlinkSync(outside, link)

			// A contained symlink alongside proves symlinks are followed, so the out-of-root one is
			// kept out by the containment check rather than by being a symlink.
			const target = join(tmpDir, 'vendor', 'ui')

			fs.mkdirSync(target, { recursive: true })

			const inside = join(tmpDir, 'packages', 'ui')

			fs.symlinkSync(target, inside)

			watcher = watchWorkspaces(tmpDir, () => {})

			// Assert on the watchers placed rather than an event count: macOS fs.watch delivers a
			// benign parent-dir event for a write to a symlink target, so a count would be
			// platform-dependent even though no watcher was ever placed on the link.
			expect(watch).toHaveBeenCalledWith(inside, expect.anything())

			expect(watch).not.toHaveBeenCalledWith(link, expect.anything())
		} finally {
			fs.rmSync(outside, { recursive: true, force: true })
		}
	})

	it('stops firing after close', async () => {
		const t = tracker()

		watcher = watchWorkspaces(tmpDir, t.onChange)

		watcher.close()

		createWorkspace('web')

		await delay(700)

		expect(t.count).toBe(0)
	})
})
