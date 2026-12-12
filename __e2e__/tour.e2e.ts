// TEMPORARY: manual-style tour that prints the screen after each step, for a Windows report.
import { it } from 'vitest'
import { isSelected, isUp, rowOf, start, until } from './harness.js'

const shot = (label: string, screen: string[]) =>
	console.log(`\n===== ${label} (${process.platform}) =====\n${screen.join('\n')}\n===== end =====`)

it('tour', async () => {
	const { fixture, session } = await start(
		[
			{ name: 'alpha', lines: 5 },
			{ name: 'beta', lines: 5 },
			{ name: 'gamma', lines: 5 },
		],
		{ columns: 110, rows: 30 },
	)

	await session.waitFor('alpha line 005')

	shot('dashboard', session.screen())

	console.log('pids', JSON.stringify(fixture.pids()), 'alive', JSON.stringify(fixture.alive()))

	session.press('?')

	shot('help', await session.waitFor('Keybindings'))

	session.press('escape')

	await session.waitFor((s) => !s.some((r) => r.includes('Keybindings')))

	session.press('j')

	shot(
		'beta selected',
		await session.waitFor(
			(s) => isSelected(s, 'beta') && s.some((r) => r.includes('beta line 005')),
		),
	)

	session.press('p')

	await new Promise((r) => setTimeout(r, 500))

	shot('after p', session.screen())

	session.press('r')

	await until(() => fixture.pids('beta').length === 2, 'beta respawn', 15_000)

	shot('after r', await session.waitFor((s) => isUp(rowOf(s, 'beta'))))

	console.log(
		'beta alive after r',
		JSON.stringify(fixture.alive('beta')),
		'of',
		JSON.stringify(fixture.pids('beta')),
	)

	session.press('s')

	shot('after s', await session.waitFor((s) => rowOf(s, 'beta')?.includes('stopped') ?? false))

	await until(() => fixture.alive('beta').length === 0, 'beta exit')

	session.press('k')

	await session.waitFor((s) => isSelected(s, 'alpha'))

	session.press('x')

	shot('after x', await session.waitFor((s) => rowOf(s, 'alpha')?.includes('stopped') ?? false))

	await until(() => fixture.alive('alpha').length === 0, 'alpha exit')

	session.press('q')

	const exit = await session.exited

	await new Promise((r) => setTimeout(r, 1000))

	console.log(
		'exit',
		JSON.stringify(exit),
		'primary',
		session.onPrimaryScreen(),
		'alive after quit',
		JSON.stringify(fixture.alive()),
	)

	shot('after quit', session.screen())
}, 90_000)
