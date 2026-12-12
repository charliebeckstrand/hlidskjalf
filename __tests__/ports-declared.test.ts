import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { declaredPort, ENV_FILES } from '../src/ports/declared.js'

const files = new Map<string, string>()

vi.mock('node:fs', () => ({
	readFileSync: (path: string) => {
		const content = files.get(path)

		if (content === undefined) throw new Error('ENOENT')

		return content
	},
}))

beforeEach(() => {
	files.clear()
})

describe('declaredPort', () => {
	it('prefers the dev script over dotenv files', () => {
		files.set(join('/ws', '.env'), 'PORT=4000')

		expect(declaredPort('/ws', 'vite --port 5174')).toBe(5174)
	})

	it('falls back to PORT in a dotenv file', () => {
		files.set(join('/ws', '.env'), 'PORT=4000')

		expect(declaredPort('/ws', 'vite')).toBe(4000)
	})

	it('reads dotenv files in precedence order', () => {
		files.set(join('/ws', '.env'), 'PORT=4000')

		files.set(join('/ws', '.env.development'), 'PORT=4001')

		files.set(join('/ws', '.env.local'), 'PORT=4002')

		expect(declaredPort('/ws', 'vite')).toBe(4002)

		files.set(join('/ws', '.env.development.local'), 'PORT=4003')

		expect(declaredPort('/ws', 'vite')).toBe(4003)
	})

	it('skips a dotenv file without PORT', () => {
		files.set(join('/ws', '.env.local'), 'API_URL=http://localhost:9000')

		files.set(join('/ws', '.env'), 'PORT=4000')

		expect(declaredPort('/ws', 'vite')).toBe(4000)
	})

	it('returns undefined when nothing declares a port', () => {
		expect(declaredPort('/ws', 'vite')).toBeUndefined()
	})

	it('checks the Vite/Next dotenv files, most specific first', () => {
		expect(ENV_FILES[0]).toBe('.env.development.local')

		expect(ENV_FILES.at(-1)).toBe('.env')
	})
})
