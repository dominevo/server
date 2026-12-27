/**
 * The open states of the system notifications as FACTS (planning#1667), for a surface that words
 * them itself. The same sections a state summary is made of, so what a widget shows and what a
 * summary says are one ledger. Pure: RAM ports only.
 */
import type { NcStandingState } from '@dominevo/types'
import { parseConsumableSubject } from '../alerts/consumable-subject.js'
import type { NcOpenAlert } from '../alerts/open-alert.js'
import type { NcStateItem, NcStateSources } from './state-model.js'

export interface NcStandingStateInput {
  readonly batteryLowPercent: number
  /** `NcDeviceAlerts.openEpisodes`: `null` while the ledger has not been read. */
  readonly alerts: readonly NcOpenAlert[] | null
  readonly sources: NcStateSources
  readonly nowMs: number
}

export function standingStateOf(input: NcStandingStateInput): NcStandingState {
  const { alerts, nowMs } = input
  const read = (section: 'nodes' | 'addon-updates' | 'updates'): readonly NcStateItem[] | null => {
    const answer = input.sources.read(section, nowMs)
    return answer.answered ? answer.items : null
  }
  const nodes = read('nodes')
  const addonUpdates = read('addon-updates')
  const otherUpdates = read('updates')
  return {
    batteryLowPercent: input.batteryLowPercent,
    batteries: alerts === null ? null : batteriesOf(alerts),
    consumables: alerts === null ? null : consumablesOf(alerts),
    nodesDown:
      nodes === null
        ? null
        : nodes.flatMap(({ subject, since }) =>
            subject.kind === 'node-offline' && subject.nodeId !== undefined
              ? [{ nodeId: subject.nodeId, since: since ?? null }]
              : [],
          ),
    updates:
      addonUpdates === null || otherUpdates === null
        ? null
        : [...otherUpdates, ...addonUpdates].flatMap(updateOf),
  }
}

function batteriesOf(alerts: readonly NcOpenAlert[]): { deviceId: number; since: number }[] {
  return alerts.flatMap(({ family, subject, since }) =>
    family === 'battery' && subject.deviceId !== undefined
      ? [{ deviceId: subject.deviceId, since }]
      : [],
  )
}

function consumablesOf(
  alerts: readonly NcOpenAlert[],
): { deviceId: number; key: string; thresholdPercent: number; since: number }[] {
  return alerts.flatMap(({ subject, since }) => {
    const parts = parseConsumableSubject(subject.subject)
    if (parts === null) return []
    const { deviceId, key, thresholdPercent } = parts
    return [{ deviceId, key, thresholdPercent, since }]
  })
}

function updateOf({ update, since }: NcStateItem): {
  name: string
  nodeId: string
  version: string | null
  failed: boolean
  since: number | null
}[] {
  if (update === undefined) return []
  return [
    {
      name: update.displayName ?? update.packageName,
      nodeId: update.nodeId,
      version: update.toVersion ?? null,
      failed: update.outcome === 'failed',
      since: since ?? null,
    },
  ]
}
