/** The names the previous generator's blocks import that the shared shim does not carry. */
export * from '../generated-block-shim.js'
export { FaultRaisedWatch, readFault } from '../../device-fault.js'
export {
  awaitLockPrincipal,
  lockPrincipalPasses,
  lockPrincipalVarsOf,
} from '../../lock-principal.js'
export { switchRunLimitOf } from '../../../device/switch-run-limits.js'
