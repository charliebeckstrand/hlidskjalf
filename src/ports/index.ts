/**
 * Port conflict detection. {@link ./declared.ts} resolves the port a workspace declares before
 * it runs (its `dev` script or dotenv `PORT`), {@link ./probe.ts} checks whether something
 * already accepts connections there, and {@link ./owner.ts} finds which process holds it — the
 * one per-OS seam. {@link ./parse.ts} holds the pure parsers behind all three.
 */

export { declaredPort } from './declared.js'
export { findListener } from './owner.js'
export { addressInUsePort, type Listener, parsePort } from './parse.js'
export { isPortInUse } from './probe.js'
