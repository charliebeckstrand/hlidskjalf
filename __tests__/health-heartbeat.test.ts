import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHeartbeat, type Heartbeat, type Monitored } from '../src/health/index.js'
import type { Status } from '../src/types.js'

function entry(
	status: Status,
	opts: { url?: string; lastOutputAt?: number; lastGoodStatus?: Status | null } = {},
): Monitored {
	return {
		process: { status, url: opts.url },
		lastOutputAt: opts.lastOutputAt ?? 0,
		lastGoodStatus: opts.lastGoodStatus ?? null,
	}
}

/** Resolving fetch with a cancelable body, matching what the real probe drains. */
const reachable = () => vi.fn(async () => ({ body: { cancel: async () => {} } }))

const unreachable = () =>
	vi.fn(async () => {
		throw new Error('unreachable')
	})

let hb: Heartbeat | undefined

afterEach(() => {
	hb?.stop()

	hb = undefined

	vi.useRealTimers()

	vi.restoreAllMocks()

	vi.unstubAllGlobals()
})

function run(entries: Map<string, Monitored>): ReturnType<typeof vi.fn> {
	const setStatus = vi.fn()

	hb = createHeartbeat({ entries: () => entries, setStatus })

	return setStatus
}

describe('createHeartbeat', () => {
	it('restores a reachable idle process to its last good status', async () => {
		vi.useFakeTimers()

		vi.stubGlobal('fetch', reachable())

		const e = entry('idle', { url: 'http://localhost:3000', lastGoodStatus: 'watching' })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).toHaveBeenCalledWith('web', 'watching')

		expect(e.lastOutputAt).toBeGreaterThan(0)
	})

	it('restores a reachable idle process with no recorded good status to ready', async () => {
		vi.useFakeTimers()

		vi.stubGlobal('fetch', reachable())

		// No lastGoodStatus was ever captured, so the restore falls back to `ready`.
		const e = entry('idle', { url: 'http://localhost:3000', lastGoodStatus: null })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).toHaveBeenCalledWith('web', 'ready')
	})

	it('restores the probed process when other workspaces are tracked beside it', async () => {
		vi.useFakeTimers()

		vi.stubGlobal('fetch', reachable())

		const e = entry('idle', { url: 'http://localhost:3001', lastGoodStatus: 'ready' })

		// The probed process is not the first entry, so the in-flight check must match it by
		// name past the others rather than settle on whichever comes first.
		const setStatus = run(
			new Map([
				['api', entry('building')],
				['web', e],
			]),
		)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).toHaveBeenCalledTimes(1)

		expect(setStatus).toHaveBeenCalledWith('web', 'ready')
	})

	it('leaves an unreachable idle process idle', async () => {
		vi.useFakeTimers()

		vi.stubGlobal('fetch', unreachable())

		const e = entry('idle', { url: 'http://localhost:3000', lastGoodStatus: 'watching' })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).not.toHaveBeenCalled()
	})

	it.each(['ready', 'watching'] as const)(
		'keeps a quiet %s process with no URL',
		async (status) => {
			vi.useFakeTimers()

			vi.setSystemTime(1_000_000)

			const fetch = unreachable()

			vi.stubGlobal('fetch', fetch)

			const setStatus = run(new Map([['pkg', entry(status, { lastOutputAt: 1 })]]))

			await vi.advanceTimersByTimeAsync(10_000)

			expect(setStatus).not.toHaveBeenCalled()

			expect(fetch).not.toHaveBeenCalled()
		},
	)

	it('keeps a quiet but reachable ready process and refreshes its activity', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		vi.stubGlobal('fetch', reachable())

		const e = entry('ready', { url: 'http://localhost:3000', lastOutputAt: 1 })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).not.toHaveBeenCalled()

		expect(e.lastOutputAt).toBe(1_010_000)
	})

	it('marks a quiet, unreachable ready process as idle', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		vi.stubGlobal('fetch', unreachable())

		const setStatus = run(
			new Map([['web', entry('ready', { url: 'http://localhost:3000', lastOutputAt: 1 })]]),
		)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(setStatus).toHaveBeenCalledWith('web', 'idle')
	})

	it('does not probe a freshly-active ready process', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		const fetchMock = reachable()

		vi.stubGlobal('fetch', fetchMock)

		run(new Map([['web', entry('ready', { url: 'http://localhost:3000', lastOutputAt: 999_999 })]]))

		await vi.advanceTimersByTimeAsync(10_000)

		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('does not resurrect an idle process that was stopped mid-probe', async () => {
		vi.useFakeTimers()

		let release: () => void = () => {}

		const pending = new Promise<void>((res) => {
			release = res
		})

		// A probe that stays in flight until we release it, so the status can change between
		// the probe call and its resolution.
		vi.stubGlobal(
			'fetch',
			vi.fn(() => pending.then(() => ({ body: { cancel: async () => {} } }))),
		)

		const e = entry('idle', { url: 'http://localhost:3000', lastGoodStatus: 'watching' })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		// The process is stopped while the probe is still awaiting the network.
		e.process.status = 'stopped'

		release()

		await vi.advanceTimersByTimeAsync(0)

		// The guard must see the changed status and refuse to flip it back to running.
		expect(setStatus).not.toHaveBeenCalled()
	})

	it('does not refresh activity for a ready process reachable but stopped mid-probe', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		let release: () => void = () => {}

		const pending = new Promise<void>((res) => {
			release = res
		})

		// A reachable probe held in flight until released, so the status can change between the
		// probe call and its resolution.
		vi.stubGlobal(
			'fetch',
			vi.fn(() => pending.then(() => ({ body: { cancel: async () => {} } }))),
		)

		const e = entry('ready', { url: 'http://localhost:3000', lastOutputAt: 1 })

		run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		// The process is stopped while the probe is still awaiting the network.
		e.process.status = 'stopped'

		release()

		await vi.advanceTimersByTimeAsync(0)

		// A reachable probe normally refreshes lastOutputAt; the status guard prevents touching
		// a process that's no longer running.
		expect(e.lastOutputAt).toBe(1)
	})

	it('does not mark a ready process idle when it changed status mid-probe', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		let reject: () => void = () => {}

		const pending = new Promise<void>((_res, rej) => {
			reject = () => rej(new Error('unreachable'))
		})

		vi.stubGlobal(
			'fetch',
			vi.fn(() => pending),
		)

		const e = entry('ready', { url: 'http://localhost:3000', lastOutputAt: 1 })

		const setStatus = run(new Map([['web', e]]))

		await vi.advanceTimersByTimeAsync(10_000)

		// The process stops while the (about-to-fail) probe is still pending.
		e.process.status = 'stopped'

		reject()

		await vi.advanceTimersByTimeAsync(0)

		// An unreachable probe would normally idle a ready process; the status guard prevents
		// idling something no longer running.
		expect(setStatus).not.toHaveBeenCalled()
	})

	it('stops sweeping after stop()', async () => {
		vi.useFakeTimers()

		vi.setSystemTime(1_000_000)

		const setStatus = run(new Map([['web', entry('ready', { lastOutputAt: 1 })]]))

		hb?.stop()

		await vi.advanceTimersByTimeAsync(30_000)

		expect(setStatus).not.toHaveBeenCalled()
	})

	it('does not act on a workspace replaced while its probe was in flight', async () => {
		vi.useFakeTimers()

		let answer: (value: unknown) => void = () => {}

		vi.stubGlobal(
			'fetch',
			vi.fn(
				() =>
					new Promise((resolve) => {
						answer = resolve
					}),
			),
		)

		const entries = new Map([
			['web', entry('idle', { url: 'http://localhost:3000', lastGoodStatus: 'watching' })],
		])

		const setStatus = run(entries)

		await vi.advanceTimersByTimeAsync(10_000)

		// Removed and re-added under the same name before the probe answers.
		entries.set('web', entry('idle', { url: 'http://localhost:3001' }))

		answer({ body: { cancel: async () => {} } })

		await vi.advanceTimersByTimeAsync(0)

		expect(setStatus).not.toHaveBeenCalled()
	})

	it('does not act on a workspace removed while its probe was in flight', async () => {
		vi.useFakeTimers()

		let fail: (err: Error) => void = () => {}

		vi.stubGlobal(
			'fetch',
			vi.fn(
				() =>
					new Promise((_resolve, reject) => {
						fail = reject
					}),
			),
		)

		const quiet = entry('ready', { url: 'http://localhost:3000', lastOutputAt: 1 })

		const entries = new Map([['web', quiet]])

		const setStatus = run(entries)

		vi.setSystemTime(400_000)

		await vi.advanceTimersByTimeAsync(10_000)

		// The tick already probed; drop the workspace before the failed probe is handled.
		entries.delete('web')

		fail(new Error('refused'))

		await vi.advanceTimersByTimeAsync(0)

		expect(setStatus).not.toHaveBeenCalled()
	})
})
