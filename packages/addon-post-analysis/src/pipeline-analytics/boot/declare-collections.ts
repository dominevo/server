/**
 * Record-kind and collection declarations. Moved out of
 * `pipeline-analytics/index.ts` verbatim (Plan B, boot extraction): only the
 * visibility of the entry point changed. Every dependency is read through the
 * deps object.
 */

import type { AddonContext, RecordsAccess, SettingsStoreClient } from '@dominevo/types'
import { ncDurableRecordKinds } from '../../notification-center/nc-durable-record-kinds.js'
import { ncRecordKinds } from '../../notification-center/record-kinds.js'
import { declarePipelineAnalyticsBootCollections } from '../pa-boot-declare.js'
import { alarmPanelInstanceRecordKinds } from '../alarm-panel-instances.js'
import { pipelineAnalyticsRecordKinds } from '../record-kinds.js'
import { FaceRescoreStateStore } from '../store/face-rescore-state-store.js'
import { SweepCursorStore } from '../store/sweep-cursor-store.js'
import type { AnalyticsApi } from './boot-types.js'

export interface DeclareCollectionsDeps {
  readonly settingsStore: () => SettingsStoreClient | null
  readonly setSettingsStore: (value: SettingsStoreClient | null) => void
  readonly localOwnNodeId: () => string
  readonly requireRecords: () => RecordsAccess
  readonly faceRescoreState: () => FaceRescoreStateStore | null
  readonly setFaceRescoreState: (value: FaceRescoreStateStore | null) => void
  readonly ctx: () => AddonContext<Record<string, unknown>>
  readonly sweepCursors: () => SweepCursorStore | null
  readonly setSweepCursors: (value: SweepCursorStore | null) => void
}

export class DeclareCollections {
  constructor(protected readonly deps: DeclareCollectionsDeps) {}

  protected get settingsStore(): SettingsStoreClient | null {
    return this.deps.settingsStore()
  }

  protected set settingsStore(value: SettingsStoreClient | null) {
    this.deps.setSettingsStore(value)
  }

  protected localOwnNodeId(): string {
    return this.deps.localOwnNodeId()
  }

  protected requireRecords(): RecordsAccess {
    return this.deps.requireRecords()
  }

  protected get faceRescoreState(): FaceRescoreStateStore | null {
    return this.deps.faceRescoreState()
  }

  protected set faceRescoreState(value: FaceRescoreStateStore | null) {
    this.deps.setFaceRescoreState(value)
  }

  protected get ctx(): AddonContext<Record<string, unknown>> {
    return this.deps.ctx()
  }

  protected get sweepCursors(): SweepCursorStore | null {
    return this.deps.sweepCursors()
  }

  protected set sweepCursors(value: SweepCursorStore | null) {
    this.deps.setSweepCursors(value)
  }

  async declareCollections(api: AnalyticsApi): Promise<void> {
    // Held for the orphan audit, which pages a collection by NAME (the scope
    // list is derived from the classification, not from a store instance).
    this.settingsStore = api.settingsStore
    // Record kinds (D881) are DECLARED by the hub only — same split as addon-ai:
    // declaring from an agent crashed pipeline-analytics on every non-hub node
    // after the phase-2 deploy. Every node USES them (an agent's `ctx.records`
    // reaches the hub's engine), so no role declares a legacy table either.
    const isHub = this.localOwnNodeId() === 'hub'
    if (isHub) {
      const records = this.requireRecords()
      // Declared FIRST and not in the parallel batch: a refused declaration
      // must stop the boot before any other declare races it.
      await records.declare(pipelineAnalyticsRecordKinds)
      await records.declare(alarmPanelInstanceRecordKinds)
      await records.declare(ncRecordKinds)
      await records.declare(ncDurableRecordKinds)
      this.faceRescoreState = FaceRescoreStateStore.of(
        records,
        this.ctx.logger.child('FaceRescoreState'),
      )
      this.sweepCursors = SweepCursorStore.of(records, this.ctx.logger.child('SweepCursors'))
    }
    // The same three tables on every role; every other table is a records kind.
    await declarePipelineAnalyticsBootCollections(api.settingsStore)
  }
}
