/**
 * OverviewTab — the cluster at a glance: one verdict, four figures (nodes, runners, storage, updates)
 * and the list of what needs attention. Each figure waits for its own read: a slow or failed one never
 * blanks the others, and never shows as zero.
 */
import React from 'react'
import { DataListRow, Section, StatTile, StatusPill } from '@dominevo/viewer-kit'
import { Note, ReadGate, TileRow, TileSlot, rowTone } from '../shared/AdminUi.js'
import { bytesText } from '../shared/format.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { HomeData } from './home-api.js'
import {
  clusterVerdict,
  nodeCounts,
  pendingUpdates,
  runnerHealth,
  serverUpdateTarget,
  storageHealth,
  type HealthInputs,
} from './health-model.js'
import { GLYPH, STAT_GLYPH } from '../shared/glyphs.js'

export interface OverviewTabProps {
  readonly data: HomeData
  readonly onOpenNode: (nodeId: string) => void
}

const PERCENT = 100

export function OverviewTab({ data, onOpenNode }: OverviewTabProps): React.JSX.Element {
  const t = useAdminT()
  const directory = known(data.directory.state)
  const topology = known(data.topology.state)
  const locations = known(data.locations.state)
  const hubStatus = known(data.hubStatus.state)
  const updates = known(data.updates.state)

  const inputs: HealthInputs = {
    nodes: directory === null ? null : nodeCounts(directory),
    runners: topology === null ? null : runnerHealth(topology),
    storage: locations === null ? null : storageHealth(locations),
  }
  const hubNode = directory?.nodes.find((n) => n.isHub) ?? null
  const serverTarget = hubStatus === null ? null : serverUpdateTarget(hubStatus)
  const pending = updates === null ? null : pendingUpdates(updates)
  const attention =
    (inputs.nodes?.offline.length ?? 0) +
    (inputs.runners?.problems.length ?? 0) +
    (inputs.storage?.pressured.length ?? 0) +
    (serverTarget === null ? 0 : 1) +
    (pending !== null && pending.addons > 0 ? 1 : 0)
  const allKnown =
    Object.values(inputs).every((v) => v !== null) && hubStatus !== null && pending !== null

  return (
    <>
      <StatusPill status={clusterVerdict(inputs)} />
      <TileRow>
        <TileSlot>
          <ReadGate read={data.directory} label={t('home.overview.nodes')} compact>
            {(d) => {
              const counts = nodeCounts(d)
              return (
                <StatTile
                  label={t('home.overview.nodesOnline')}
                  icon={STAT_GLYPH.nodes}
                  value={`${String(counts.online)} / ${String(counts.total)}`}
                />
              )
            }}
          </ReadGate>
        </TileSlot>
        <TileSlot>
          <ReadGate read={data.topology} label={t('home.overview.runners')} compact>
            {(nodes) => {
              const health = runnerHealth(nodes)
              return (
                <StatTile
                  label={t('home.overview.runnersRunning')}
                  icon={STAT_GLYPH.runners}
                  value={`${String(health.running)} / ${String(health.total)}`}
                />
              )
            }}
          </ReadGate>
        </TileSlot>
        <TileSlot>
          <ReadGate read={data.locations} label={t('home.overview.storage')} compact>
            {(list) => {
              const fullest = storageHealth(list).measured[0]
              return (
                <StatTile
                  label={t('home.overview.storageFullest')}
                  icon={STAT_GLYPH.storage}
                  value={fullest === undefined ? null : Math.round(fullest.usedFraction * PERCENT)}
                  unit="%"
                />
              )
            }}
          </ReadGate>
        </TileSlot>
        <TileSlot>
          <ReadGate read={data.updates} label={t('home.overview.updates')} compact>
            {(list) => (
              <StatTile
                label={t('home.overview.addonUpdates')}
                icon={STAT_GLYPH.updates}
                value={pendingUpdates(list).addons}
              />
            )}
          </ReadGate>
        </TileSlot>
      </TileRow>

      {inputs.nodes !== null && !inputs.nodes.complete ? (
        <Note>{t('home.overview.directoryIncomplete')}</Note>
      ) : null}

      {attention === 0 ? (
        allKnown ? (
          <Note>{t('home.overview.nothingToDo')}</Note>
        ) : null
      ) : (
        <Section title={t('home.overview.attention')}>
          {(inputs.nodes?.offline ?? []).map((node) => (
            <DataListRow
              key={`node-${node.id}`}
              title={node.name}
              subtitle={t('home.overview.nodeOffline')}
              thumbnail={{ glyph: GLYPH.node }}
              status={rowTone('offline')}
              statusLabel={t('home.status.offline')}
              onPress={() => onOpenNode(node.id)}
            />
          ))}
          {(inputs.runners?.problems ?? []).map((problem) => (
            <DataListRow
              key={`runner-${problem.nodeId}-${problem.runner}`}
              title={problem.runner}
              thumbnail={{ glyph: GLYPH.runner }}
              subtitle={t('home.overview.runnerProblem', {
                node: problem.nodeName,
                state: problem.state,
              })}
              status={rowTone('failed')}
              statusLabel={t('home.status.failed')}
              onPress={() => onOpenNode(problem.nodeId)}
            />
          ))}
          {(inputs.storage?.pressured ?? []).map((location) => (
            <DataListRow
              key={`storage-${location.id}`}
              title={location.displayName}
              thumbnail={{ glyph: GLYPH.storage }}
              subtitle={t('home.overview.storageFree', {
                free: bytesText(location.availableBytes) ?? '',
              })}
              values={[`${String(Math.round(location.usedFraction * PERCENT))} %`]}
              status={rowTone(location.level === 'critical' ? 'failed' : 'degraded')}
              statusLabel={t(
                location.level === 'critical'
                  ? 'home.overview.storageCritical'
                  : 'home.overview.storagePressure',
              )}
            />
          ))}
          {serverTarget === null || hubNode === null ? null : (
            <DataListRow
              title={t('home.overview.serverUpdate', { version: serverTarget })}
              subtitle={hubNode.name}
              thumbnail={{ glyph: GLYPH.serverUpdate }}
              status={rowTone('updating')}
              statusLabel={t('home.overview.updateAvailable')}
              onPress={() => onOpenNode(hubNode.id)}
            />
          )}
          {pending === null || pending.addons === 0 ? null : (
            <DataListRow
              title={t('home.overview.addonUpdatesPending', {
                count: pending.addons,
              })}
              thumbnail={{ glyph: GLYPH.addonUpdate }}
              subtitle={
                pending.blocked === 0
                  ? undefined
                  : t('home.overview.addonUpdatesBlocked', { count: pending.blocked })
              }
              status={rowTone('updating')}
              statusLabel={t('home.overview.updateAvailable')}
            />
          )}
        </Section>
      )}
    </>
  )
}
