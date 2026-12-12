import { describe, expect, it } from 'vitest'
import { safeEnv } from '../src/store/env.js'

describe('safeEnv', () => {
	it('keeps only allowlisted variables and drops secrets', () => {
		const env = safeEnv({
			PATH: '/usr/bin',
			HOME: '/home/me',
			SECRET_TOKEN: 'abc',
			AWS_SECRET_ACCESS_KEY: 'nope',
		})

		expect(env.PATH).toBe('/usr/bin')

		expect(env.HOME).toBe('/home/me')

		expect(env.SECRET_TOKEN).toBeUndefined()

		expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined()
	})

	it('keeps the variables Windows needs to run node and .cmd shims', () => {
		const env = safeEnv({
			SystemRoot: 'C:\\Windows',
			ComSpec: 'C:\\Windows\\System32\\cmd.exe',
			PATHEXT: '.COM;.EXE;.BAT;.CMD',
			APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
			LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
			USERPROFILE: 'C:\\Users\\me',
		})

		expect(Object.keys(env).sort()).toEqual(
			[
				'APPDATA',
				'ComSpec',
				'FORCE_COLOR',
				'LOCALAPPDATA',
				'PATHEXT',
				'SystemRoot',
				'USERPROFILE',
			].sort(),
		)
	})

	it('forces colour output, even with no source', () => {
		expect(safeEnv({}).FORCE_COLOR).toBe('1')

		expect(safeEnv().FORCE_COLOR).toBe('1')
	})
})
