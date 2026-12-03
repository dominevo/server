import type { IScopedLogger } from '@dominevo/types'

/** What the egress runtime logs through: the addon's scoped logger, narrowed. */
export type EgressLogger = Pick<IScopedLogger, 'debug' | 'info' | 'warn' | 'error'>
