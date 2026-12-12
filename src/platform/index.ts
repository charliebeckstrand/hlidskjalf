/**
 * Operating-system differences in how processes are launched and torn down, so the store
 * can stay platform-neutral. {@link ./process.ts} builds spawn invocations (a `.cmd` shim on
 * Windows needs `cmd.exe`) and kills whole process trees (a negative-pid group signal on
 * POSIX, `taskkill /T` on Windows). Every function reads `process.platform` when called, so a
 * test can pin the platform it exercises.
 */

export {
	type Invocation,
	isWindows,
	killTreeByPid,
	killTreeByPidSync,
	ownGroupOptions,
	resolveInvocation,
	supportsSuspend,
	system32,
} from './process.js'
