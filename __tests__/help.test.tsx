import { cleanup, render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

const realPlatform = process.platform

function pinPlatform(platform: NodeJS.Platform): void {
	Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

/** The help overlay as a fresh import: its bindings are fixed when the module loads. */
async function renderHelp(platform: NodeJS.Platform): Promise<string> {
	pinPlatform(platform)

	vi.resetModules()

	const { Help } = await import('../src/views/chrome/help.js')

	return render(<Help title="Test" />).lastFrame() ?? ''
}

afterEach(() => {
	cleanup()

	pinPlatform(realPlatform)
})

describe('Help', () => {
	it('lists pause where a process tree can be suspended', async () => {
		expect(await renderHelp('linux')).toContain('Pause / resume workspace')
	})

	it('leaves pause out on Windows, which cannot suspend a process tree', async () => {
		const frame = await renderHelp('win32')

		expect(frame).not.toContain('Pause / resume workspace')

		expect(frame).toContain('Kill workspace')
	})
})
