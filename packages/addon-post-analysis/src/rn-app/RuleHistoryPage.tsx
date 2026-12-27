/**
 * RuleHistoryPage — one rule's deliveries, newest first, opened from the rule's `⋯` menu (admin).
 *
 * ADMIN ONLY. `getHistory` is admin, and the menu only offers the way in to an admin — but the app can be
 * launched at it, so the page guards itself too, without a call for anyone else. What it SAYS depends on why
 * it did not ask (D315): verdict pending → a skeleton; `not-admin` → the one claim about the role; `unknown`
 * (`auth.me` failed) → an error with a retry, never a role. Pending, failed and empty are three different
 * states: a read that failed never reads as "no deliveries".
 *
 * A row: when, which device, which target, how it ended (and why, for a failure), and the delivery's still
 * when it carried one. A device nothing names is "Device #id" — never "removed", which only an answered read
 * could say.
 */
import React, { useMemo } from 'react'
import { View } from 'react-native'
import {
  DataListRow,
  Section,
  useAuthHeaders,
  useCapClient,
  useHubUrl,
  useKitLanguage,
} from '@dominevo/viewer-kit'
import type { NcHistoryEntry } from '@dominevo/types'
import { AlarmNote, RetryNote } from './AlarmNotes.js'
import { useDeviceFactsByIds } from './alarm-api.js'
import { useAdminVerdict } from './editor/editor-data.js'
import { callNcAction, useNcMe, useNcRead } from './nc-api.js'
import { artifactThumbPath, NcGetArtifactAnswerSchema } from './nc-artifact-thumb.js'
import { targetNameOf } from './nc-model.js'
import { historyTone, type NcCamera, type NcTargetInstance } from './nc-model.js'
import { BlockSkeleton } from './NcUi.js'
import { PushedFrame } from './PushedFrame.js'
import { SPACING } from './nc-tokens.js'
import { useNow } from './use-now.js'
import { useNcT } from './use-nc-t.js'
import { useRuleHistory, useRuleLastRuns } from './rule-history-api.js'
import {
  historyDeviceIds,
  isStateSummaryHistoryRow,
  relativeTimeOf,
} from './form/rule-history-reads.js'
import { deliveryStatusKey, emptyHistoryNote } from './form/rule-last-run.js'

const CLOCK_MS = 60_000

export interface RuleHistoryPageProps {
  readonly ruleId: string
  /** The rule's name as the row knew it; absent on a launch at the rule. */
  readonly name?: string
  readonly cameras: readonly NcCamera[]
  readonly notifiers: readonly NcTargetInstance[]
  readonly onClose: () => void
}

export function RuleHistoryPage(props: RuleHistoryPageProps): React.JSX.Element {
  const t = useNcT()
  const verdict = useAdminVerdict()
  const me = useNcMe()
  const history = useRuleHistory(props.ruleId, verdict === 'admin')
  const lastRuns = useRuleLastRuns(verdict === 'admin')
  const ruleName = props.name ?? history.data?.entries[0]?.ruleName
  const title =
    ruleName !== undefined && ruleName.length > 0
      ? t('v2.nc.rules.history.title', { name: ruleName })
      : t('v2.nc.rules.history.titleFallback')

  const body = ((): React.ReactNode => {
    if (verdict === 'pending') return <BlockSkeleton />
    if (verdict === 'not-admin') return <AlarmNote text={t('v2.nc.rules.history.adminOnly')} />
    if (verdict === 'unknown') {
      return <RetryNote text={t('v2.nc.rules.history.verdictUnknown')} onRetry={me.reload} />
    }
    if (history.data === undefined) {
      if (history.error === null) return <BlockSkeleton />
      return <RetryNote text={t('v2.nc.rules.history.error')} onRetry={history.reload} />
    }
    if (history.data.entries.length === 0) {
      const note = emptyHistoryNote(lastRuns, props.ruleId)
      if (note.state === 'pending') return <BlockSkeleton />
      if (note.state === 'failed') {
        return <RetryNote text={t('v2.nc.rules.history.unread')} onRetry={lastRuns.reload} />
      }
      return <AlarmNote text={t(note.key)} />
    }
    return <HistoryRows {...props} entries={history.data.entries} />
  })()

  return (
    <PushedFrame title={title} testID="nc-rule-history" onClose={props.onClose}>
      {body}
    </PushedFrame>
  )
}

function HistoryRows({
  entries,
  cameras,
  notifiers,
}: RuleHistoryPageProps & { readonly entries: readonly NcHistoryEntry[] }): React.JSX.Element {
  const t = useNcT()
  const now = useNow(CLOCK_MS)
  const ids = useMemo(() => historyDeviceIds(entries), [entries])
  const facts = useDeviceFactsByIds(ids)
  const deviceNames = useMemo(
    () =>
      new Map([
        ...(facts.data ?? []).map((d): readonly [number, string] => [d.id, d.name]),
        // The camera list goes last so an operator's local rename reads here as everywhere else.
        ...cameras.map((c): readonly [number, string] => [c.id, c.name]),
      ]),
    [facts.data, cameras],
  )
  return (
    <Section title={t('v2.nc.rules.history.action')}>
      <View testID="nc-rule-history-rows" style={{ gap: SPACING.sm }}>
        {entries.map((entry) => {
          const device = isStateSummaryHistoryRow(entry)
            ? t('v2.nc.rules.history.stateSummary')
            : (deviceNames.get(entry.deviceId) ??
              t('v2.nc.rules.history.deviceById', { id: entry.deviceId }))
          return (
            <HistoryRow
              key={entry.id}
              entry={entry}
              device={device}
              target={targetNameOf(entry.targetId, notifiers, entry.targetId)}
              now={now}
            />
          )
        })}
      </View>
    </Section>
  )
}

function HistoryRow({
  entry,
  device,
  target,
  now,
}: {
  readonly entry: NcHistoryEntry
  readonly device: string
  readonly target: string
  readonly now: number
}): React.JSX.Element {
  const t = useNcT()
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const artifactId = entry.artifactIds?.[0]
  const artifact = useNcRead(artifactId === undefined ? null : `artifact:${artifactId}`, () =>
    callNcAction(client, 'nc.getArtifact', { artifactId }, NcGetArtifactAnswerSchema),
  )
  const path = artifactThumbPath(artifact.data?.artifact ?? null)
  const uri = path === null ? undefined : hubUrl(path)
  const headers = uri === undefined ? undefined : authHeaders(uri)
  const relative = relativeTimeOf(entry.createdAt, now)
  const when =
    relative === null
      ? new Date(entry.createdAt).toLocaleDateString(language)
      : t(relative.key, relative.count === undefined ? undefined : { count: relative.count })
  const tone = historyTone(entry.status)
  return (
    <DataListRow
      title={device}
      subtitle={`${new Date(entry.createdAt).toLocaleString(language)} · ${when} · ${t('v2.nc.rules.history.target')}: ${target}`}
      thumbnail={{
        glyph: 'bell',
        ...(uri === undefined ? {} : { uri }),
        ...(headers === undefined ? {} : { headers }),
      }}
      status={tone}
      badges={[
        {
          label:
            entry.replacedBy === undefined
              ? t(deliveryStatusKey(entry.status))
              : t('v2.nc.rules.history.replacedBy', { rule: entry.replacedBy.ruleName }),
          tone,
        },
        ...(entry.error === undefined || entry.error === ''
          ? []
          : [{ label: entry.error, tone: 'danger' as const }]),
      ]}
    />
  )
}
