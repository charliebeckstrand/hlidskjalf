import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { isPortInUse } from '../src/ports/probe.js'

let server: Server | undefined

afterEach(async () => {
	await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))

	server = undefined
})

function listen(host: string): Promise<number> {
	return new Promise((resolve, reject) => {
		server = createServer()

		server.once('error', reject)

		server.listen(0, host, () => {
			const address = server?.address()

			resolve(typeof address === 'object' && address ? address.port : 0)
		})
	})
}

describe('isPortInUse', () => {
	it('reports a port with an IPv4 loopback listener as in use', async () => {
		const port = await listen('127.0.0.1')

		expect(await isPortInUse(port)).toBe(true)
	})

	it('reports a free port as free', async () => {
		// Take an ephemeral port, then release it so nothing listens there.
		const port = await listen('127.0.0.1')

		await new Promise<void>((resolve) => server?.close(() => resolve()))

		server = undefined

		expect(await isPortInUse(port)).toBe(false)
	})
})
