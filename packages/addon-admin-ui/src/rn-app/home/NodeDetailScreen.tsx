/**
 * NodeDetailScreen — one node: its server version, its load, its machine, its runners, and the two
 * actions an operator takes from a phone (restart, update the server). A pushed screen: the section
 * selector is hidden and Back returns to Home.
 */
import React from 'react'
import {
  DataListRow,
  EmptyState,
  KeyValueCard,
  Section,
  StatTile,
  StatusPill,
  type KeyValueItem,
} from '@dominevo/viewer-kit'
import {
  Note,
  ReadGate,
  Screen,
  ScreenBody,
  TileRow,
  TileSlot,
  rowTone,
  usePushedScreen,
  useRefreshAction,
} from '../shared/AdminUi.js'
import { bytesQuantity, bytesText, durationText, wholePercent } from '../shared/format.js'
import { known } from '../shared/read-model.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { NodeActions } from './NodeActions.js'
import { useNodeServerStatus, type HomeData } from './home-api.js'
import {
  nodeStatus,
  runnerCheckProblems,
  runnerStatus,
  serverUpdateStatus,
} from './health-model.js'
import type { NodeProcess, RunnerCheck, ServerStatus, TopologyNode } from './home-schemas.js'
import { isJobRunning } from './update-job-model.js'
import { useNodeUpdateJob } from './use-node-update-job.js'
import { BAR_GLYPH, FIELD_GLYPH, GLYPH, STAT_GLYPH } from '../shared/glyphs.js'

export interface NodeDetailScreenProps {
  readonly nodeId: string
  readonly data: HomeData
  readonly onBack: () => void
}

const BYTES_PER_MB = 1024 * 1024
const ADDONS_SHOWN = 3

function serverItems(status: ServerStatus, t: Translate): readonly KeyValueItem[] {
  const items: KeyValueItem[] = [
    {
      key: 'running',
      label: t('home.node.runningVersion'),
      value: status.runningVersion,
      mono: true,
      icon: FIELD_GLYPH.version,
    },
    {
      key: 'latest',
      label: t('home.node.latestVersion'),
      value: status.latestVersion,
      mono: true,
      icon: FIELD_GLYPH.latestVersion,
    },
  ]
  if (status.pendingVersion !== null) {
    items.push({
      key: 'staged',
      label: t('home.node.stagedVersion'),
      value: status.pendingVersion,
      mono: true,
      icon: FIELD_GLYPH.stagedVersion,
    })
  }
  return items
}

function machineItems(node: TopologyNode, t: Translate): readonly KeyValueItem[] {
  return [
    {
      key: 'hostname',
      label: t('home.node.hostname'),
      value: node.hostname,
      mono: true,
      icon: FIELD_GLYPH.hostname,
    },
    {
      key: 'platform',
      label: t('home.node.platform'),
      value: `${node.platform} ${node.arch}`,
      icon: FIELD_GLYPH.platform,
    },
    {
      key: 'cpu',
      label: t('home.node.cpuModel'),
      value: node.cpuModel,
      icon: FIELD_GLYPH.cpu,
    },
    {
      key: 'addresses',
      label: t('home.node.addresses'),
      value: node.localIps.join(', '),
      mono: true,
      icon: FIELD_GLYPH.addresses,
    },
  ]
}

function runnerSubtitle(process: NodeProcess, t: Translate): string | undefined {
  if (process.addonIds.length === 0) return undefined
  const shown = process.addonIds.slice(0, ADDONS_SHOWN).join(', ')
  const more = process.addonIds.length - ADDONS_SHOWN
  return more > 0 ? t('home.node.addonsMore', { shown, count: more }) : shown
}

function RunnerRows({ node }: { readonly node: TopologyNode }): React.JSX.Element {
  const t = useAdminT()
  if (node.processes.length === 0) {
    return (
      <EmptyState
        icon={BAR_GLYPH.runners}
        title={t('home.node.noRunnersTitle')}
        body={t('home.node.noRunnersBody')}
      />
    )
  }
  return (
    <Section title={t('home.node.runners')}>
      {node.processes.map((process) => {
        const status = runnerStatus(process.state)
        const cpu = wholePercent(process.cpuPercent)
        return (
          <DataListRow
            key={`${String(process.pid)}-${process.name}`}
            title={process.name}
            subtitle={runnerSubtitle(process, t)}
            thumbnail={{ glyph: GLYPH.runner }}
            values={[
              t('home.nodes.cpuValue', { value: cpu === null ? '' : `${String(cpu)} %` }),
              bytesText(process.memoryRssBytes) ?? '',
              durationText(process.uptimeSeconds) ?? '',
            ].filter((v) => v !== '')}
            status={rowTone(status)}
            statusLabel={status === 'unknown' ? process.state : t(`home.status.${status}`)}
          />
        )
      })}
    </Section>
  )
}

/** The runners the node's own boot check says are not running, with the reason a refusal gave. */
function BootCheck({ check }: { readonly check: RunnerCheck }): React.JSX.Element | null {
  const t = useAdminT()
  const names = runnerCheckProblems(check)
  if (names.length === 0) return null
  const reasons = new Map(check.refused.map((r) => [r.runnerId, r.reason]))
  return (
    <Section title={t('home.node.notRunning')}>
      {names.map((name) => (
        <DataListRow
          key={name}
          title={name}
          subtitle={reasons.get(name)}
          titleLines={2}
          thumbnail={{ glyph: GLYPH.problem }}
          status={rowTone('failed')}
          statusLabel={t('home.status.failed')}
        />
      ))}
    </Section>
  )
}

export function NodeDetailScreen({
  nodeId,
  data,
  onBack,
}: NodeDetailScreenProps): React.JSX.Element {
  const t = useAdminT()
  usePushedScreen(onBack)

  const directory = known(data.directory.state)
  const node = directory?.nodes.find((n) => n.id === nodeId) ?? null
  const online = node?.isOnline === true
  const routedId = node !== null && node.isHub ? null : nodeId
  const update = useNodeUpdateJob(routedId)
  const status = useNodeServerStatus(routedId, online, isJobRunning(update.job))
  const detail = known(data.topology.state)?.find((n) => n.id === nodeId) ?? null
  const refresh = useRefreshAction(() => {
    data.reloadAll()
    status.reload()
  })

  if (data.directory.state.status !== 'ready') {
    return (
      <Screen title={t('home.node.title')} onBack={onBack} actions={[refresh]}>
        <ScreenBody>
          <ReadGate read={data.directory} label={t('home.nodes.title')} skeletons={3}>
            {() => null}
          </ReadGate>
        </ScreenBody>
      </Screen>
    )
  }
  if (node === null) {
    return (
      <Screen title={t('home.node.title')} onBack={onBack}>
        <ScreenBody>
          <EmptyState
            icon={BAR_GLYPH.nodes}
            title={t('home.node.goneTitle')}
            body={t('home.node.goneBody')}
            action={{ label: t('home.node.backToNodes'), onPress: onBack }}
          />
        </ScreenBody>
      </Screen>
    )
  }

  const serverStatus = known(status.state)
  const pill =
    serverStatus !== null && serverUpdateStatus(serverStatus) === 'updating'
      ? 'updating'
      : nodeStatus(node, detail)
  return (
    <Screen
      title={node.name}
      subtitle={node.isHub ? t('home.nodes.hub') : undefined}
      onBack={onBack}
      actions={[refresh]}
    >
      <ScreenBody>
        <StatusPill status={isJobRunning(update.job) ? 'updating' : pill} />
        {online ? (
          <ReadGate read={status} label={t('home.node.server')} compact>
            {(s) => (
              <>
                <KeyValueCard title={t('home.node.server')} items={serverItems(s, t)} />
                {s.runners === null ? null : <BootCheck check={s.runners} />}
                <NodeActions
                  nodeName={node.name}
                  routedId={routedId}
                  status={s}
                  update={update}
                  onDone={status.reload}
                />
              </>
            )}
          </ReadGate>
        ) : (
          <Note>{t('home.node.offline')}</Note>
        )}
        <ReadGate read={data.topology} label={t('home.node.machine')} compact skeletons={2}>
          {(nodes) => {
            const found = nodes.find((n) => n.id === nodeId)
            if (found === undefined) return <Note>{t('home.node.noMachine')}</Note>
            const memory = bytesQuantity(found.memoryMB * BYTES_PER_MB)
            return (
              <>
                {found.isOnline ? (
                  <TileRow>
                    <TileSlot>
                      <StatTile
                        label={t('home.node.cpu')}
                        icon={STAT_GLYPH.cpu}
                        value={wholePercent(found.cpuPercent)}
                        unit="%"
                      />
                    </TileSlot>
                    <TileSlot>
                      <StatTile
                        label={t('home.node.memory')}
                        icon={STAT_GLYPH.memory}
                        value={wholePercent(found.memoryPercent)}
                        unit="%"
                      />
                    </TileSlot>
                    <TileSlot>
                      <StatTile
                        label={t('home.node.cores')}
                        value={found.cpuCores}
                        icon={STAT_GLYPH.cores}
                      />
                    </TileSlot>
                    <TileSlot>
                      <StatTile
                        label={t('home.node.memoryTotal')}
                        icon={STAT_GLYPH.memory}
                        value={memory?.value}
                        unit={memory?.unit}
                      />
                    </TileSlot>
                  </TileRow>
                ) : null}
                <KeyValueCard title={t('home.node.machine')} items={machineItems(found, t)} />
                {found.isOnline ? <RunnerRows node={found} /> : null}
              </>
            )
          }}
        </ReadGate>
      </ScreenBody>
    </Screen>
  )
}
