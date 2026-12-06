/**
 * HistoryTab — the deliveries that reached the person's own devices, newest first, paged with a cursor.
 * `nc.listHistory` serves only rows addressed to a notifier the caller owns; nothing here filters for
 * ownership, the hub does.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useCapClient, useKitTheme } from '@dominevo/viewer-kit'
import {
  appendHistory,
  errorText,
  historyHasMore,
  type NcHistoryCursor,
  HISTORY_PAGE_SIZE,
  historyTone,
  NcHistoryAnswerSchema,
  nextHistoryCursor,
  type NcHistoryEntry,
} from './nc-model.js'
import { callNcAction } from './nc-api.js'
import {
  ActionButton,
  Block,
  BlockSkeleton,
  CardRow,
  Muted,
  Pill,
  Primary,
  ReadWarning,
  SectionRoot,
} from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function HistoryTab(): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const client = useCapClient()
  const [entries, setEntries] = useState<readonly NcHistoryEntry[] | undefined>(undefined)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    async (cursor: NcHistoryCursor | undefined): Promise<void> => {
      setBusy(true)
      try {
        const answer = await callNcAction(
          client,
          'nc.listHistory',
          { limit: HISTORY_PAGE_SIZE, ...(cursor !== undefined ? cursor : {}) },
          NcHistoryAnswerSchema,
        )
        setEntries((held) =>
          cursor === undefined ? answer.entries : appendHistory(held ?? [], answer.entries),
        )
        setMore(historyHasMore(answer.entries, answer.truncated === true))
        setError(null)
      } catch (err) {
        setError(errorText(err))
      } finally {
        setBusy(false)
      }
    },
    [client],
  )

  useEffect(() => {
    void load(undefined)
  }, [load])

  const title = t('app.sections.history')
  if (error !== null && entries === undefined) {
    return (
      <SectionRoot title={title}>
        <ReadWarning
          title={t('app.history.loadFailed')}
          message={error}
          onRetry={() => void load(undefined)}
        />
      </SectionRoot>
    )
  }
  if (entries === undefined) {
    return (
      <SectionRoot title={title}>
        <BlockSkeleton />
      </SectionRoot>
    )
  }

  return (
    <SectionRoot title={title}>
      <View style={styles.stack}>
        <Block title={t('app.history.title')}>
          {entries.length === 0 ? (
            <CardRow first>
              <Muted text={t('app.history.none')} />
            </CardRow>
          ) : (
            entries.map((e, i) => (
              <CardRow key={e.id} first={i === 0}>
                <View style={styles.grow}>
                  <Primary text={e.title ?? e.ruleName} />
                  {e.body !== undefined ? (
                    <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>{e.body}</Text>
                  ) : null}
                  <Text style={[styles.meta, { color: colors.foregroundSubtle }]}>
                    {e.ruleName} · {new Date(e.createdAt).toLocaleString()}
                  </Text>
                  {e.error !== undefined ? (
                    <Text style={[styles.meta, { color: colors.dangerFill }]}>{e.error}</Text>
                  ) : null}
                </View>
                <Pill label={t(`app.history.status.${e.status}`)} tone={historyTone(e.status)} />
              </CardRow>
            ))
          )}
        </Block>
        {error !== null ? <Muted text={error} /> : null}
        {more ? (
          <ActionButton
            label={t('app.history.more')}
            disabled={busy}
            onPress={() => void load(nextHistoryCursor(entries))}
          />
        ) : null}
      </View>
    </SectionRoot>
  )
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.xl },
  grow: { flex: 1, gap: SPACING.sm },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
