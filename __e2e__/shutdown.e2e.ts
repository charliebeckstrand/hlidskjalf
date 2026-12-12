import { describe, expect, it } from 'vitest'
import { KILL_GRACE_MS } from '../src/store/constants.js'
import { type Session, start, until } from './harness.js'

const APPS = [{ name: 'alpha' }, { name: 'beta' }, { name: 'gamma' }]

const posix = process.platform !== 'win32'

async function expectCleanExit(session: Session, alive: () => number[]) {
	const { exitCode } = await session.exited

	expect(exitCode).toBe(0)

	// Graceful shutdown waits for each child group to close, but a killed server can linger a
	// moment as an unreaped orphan; give the OS a beat before calling it a leak.
	await until(() => alive().length === 0, 'every dev server to exit', 2000)

	expect(session.onPrimaryScreen()).toBe(true)
}

describe('shutdown', () => {
	it('q stops every server and exits 0', async () => {
		const { fixture, session } = await start(APPS)

		expect(fixture.alive()).toHaveLength(3)

		session.press('q')

		await expectCleanExit(session, fixture.alive)
	})

	it('Ctrl+C stops every server and exits 0', async () => {
		const { fixture, session } = await start(APPS)

		session.press('ctrlC')

		await expectCleanExit(session, fixture.alive)
	})

	it.runIf(posix)('a closed terminal (SIGHUP) stops every server', async () => {
		const { fixture, session } = await start(APPS)

		session.hangUp()

		await session.exited

		await until(() => fixture.alive().length === 0, 'every dev server to exit', 2000)
	})

	it.runIf(posix)(
		'SIGKILLs a server that ignores SIGTERM after the grace period',
		async () => {
			const { fixture, session } = await start([
				{ name: 'alpha' },
				{ name: 'stuck', stubborn: true },
			])

			const began = Date.now()

			session.press('q')

			await expectCleanExit(session, fixture.alive)

			// The stubborn server held shutdown open until the escalation, not past it.
			expect(Date.now() - began).toBeGreaterThanOrEqual(KILL_GRACE_MS - 500)

			expect(Date.now() - began).toBeLessThan(KILL_GRACE_MS + 3000)
		},
		20_000,
	)

	it.runIf(posix)('a second q force-kills a server that ignores SIGTERM', async () => {
		const { fixture, session } = await start([{ name: 'stuck', stubborn: true }])

		const began = Date.now()

		session.press('q')

		// Let the first quit's SIGTERM land before forcing.
		await until(() => fixture.ignoredSigterm('stuck'), 'the SIGTERM to reach the server')

		expect(fixture.alive('stuck')).toHaveLength(1)

		session.press('q')

		await expectCleanExit(session, fixture.alive)

		expect(Date.now() - began).toBeLessThan(KILL_GRACE_MS)
	})
})
