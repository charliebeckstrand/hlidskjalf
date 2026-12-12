import { createContext, useContext } from 'react'
import type { FrameScheduler } from '../ui/index.js'

/**
 * The app's frame scheduler. Every subscription that renders from outside React (store rows,
 * the selected log, the spinner) wakes on its frames, so React renders at most once a frame.
 * Null outside the app, for a view rendered on its own in a test.
 */
export const FramesContext = createContext<FrameScheduler | null>(null)

/** The app's frame scheduler, or null when rendered outside the app. */
export function useFrames(): FrameScheduler | null {
	return useContext(FramesContext)
}

const noSubscription = () => () => {}

/**
 * Subscribe-to-frames for `useSyncExternalStore`. Outside the app nothing wakes it, so the
 * snapshot is read once at render.
 */
export function useFrameSubscribe(): (listener: () => void) => () => void {
	return useFrames()?.subscribe ?? noSubscription
}
