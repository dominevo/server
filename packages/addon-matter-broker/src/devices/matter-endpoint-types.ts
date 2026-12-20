import type { IDeviceRuntimeState } from '@dominevo/types'

/** What the behaviour needs from the device that mounts it. */
export interface MatterBehaviorHost {
  readonly id: number
  readonly stableId: string
  readonly runtimeState: IDeviceRuntimeState
  online: boolean
  markOnline(online: boolean): void
}

/** The endpoint facts a mount hands the behaviour: persisted row and the parent's current derivation. */
export interface MatterBehaviorFacts {
  readonly persisted: MatterBehaviorPersisted
  readonly derived?: MatterEndpointDerivedFacts | undefined
}

/** The endpoint fields the behaviour reads from a persisted row. */
export interface MatterBehaviorPersisted {
  readonly brokerId: string
  readonly nodeId: string
  readonly endpointId: number
  readonly deviceTypeIds: readonly number[]
  readonly lockUnbolting?: boolean | undefined
  readonly powerSourceEndpointId?: number | undefined
  readonly capabilities: readonly string[]
}

/**
 * What the parent node derives for a child from its CURRENT endpoint entries,
 * handed to the constructor by the spec factory. Overrides the child's own
 * (possibly older) persisted config.
 */
export interface MatterEndpointDerivedFacts {
  readonly capabilities: readonly string[]
  readonly lockUnbolting?: boolean | undefined
  readonly powerSourceEndpointId?: number | undefined
}
