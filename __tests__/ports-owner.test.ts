import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { findListener } from '../src/ports/owner.js'

let server: Server | undefined

afterEach(async () => {
	await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))

	server = undefined
})

function listen(): Promise<number> {
	return new Promise((resolve, reject) => {
		server = createServer()

		server.once('error', reject)

		server.listen(0, '127.0.0.1', () => {
			const address = server?.address()

			resolve(typeof address === 'object' && address ? address.port : 0)
		})
	})
}

// Against the real OS: this test process is the listener. Linux reads /proc, macOS runs lsof,
// Windows runs netstat and tasklist, and reports no process group.
describe.runIf(['linux', 'darwin', 'win32'].includes(process.platform))('findListener', () => {
	it('finds this process listening on a port', async () => {
		const port = await listen()

		const listener = await findListener(port)

		expect(listener?.pid).toBe(process.pid)

		expect(listener?.pgid).toBeTypeOf(process.platform === 'win32' ? 'undefined' : 'number')

		expect(listener?.command).toContain('node')
	})

	it('returns undefined for a port nothing listens on', async () => {
		const port = await listen()

		await new Promise<void>((resolve) => server?.close(() => resolve()))

		server = undefined

		expect(await findListener(port)).toBeUndefined()
	})
})
