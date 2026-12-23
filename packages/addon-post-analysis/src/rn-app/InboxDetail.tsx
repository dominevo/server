/**
 * InboxDetail — one inbox entry opened (planning#1426): source, sent time, title, the full body, the kit's
 * `MediaGallery` over its files, and a Delivery block with only the facts the hub serves. Header: share,
 * silence this camera, delete. Opening marks the entry read. An entry opened by `delivery:<ref>` is asked of
 * the hub first and has four states: loading, not available (deleted / expired / not theirs), failed with
 * retry, found.
 */
import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  useAuthHeaders,
  useHubUrl,
  useKitTheme,
  useMediaDownload,
  useNotice,
} from '@dominevo/viewer-kit'
import { ActionSheet, ErrorState, SheetIconButton } from './kit24.js'
import { Block, BlockSkeleton, CardRow } from './NcUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useInboxEntryByRef } from './inbox-api.js'
import {
  inboxGalleryItems,
  mediaArtifactIds,
  fileOfGalleryId,
  formatBytes,
  type InboxGalleryFormat,
} from './inbox-gallery.js'
import type { InboxEntry } from './inbox-schemas.js'
import { KitMediaGallery, useShareFile, useShareMedia } from './kit-extras.js'
import { NcAnySchema, SNOOZE_DURATIONS, buildSnoozeInput } from './nc-model.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcSend } from './nc-api.js'
import { useArtifactChecks } from './use-artifact-checks.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

export type InboxOpen = { readonly entry: InboxEntry } | { readonly ref: string }

export interface InboxDetailProps {
  readonly target: InboxOpen
  readonly source: (entry: InboxEntry) => string
  readonly onClose: () => void
  readonly onDelete: (entry: InboxEntry) => unknown
  /** The unread counts may have moved (this entry was marked read). */
  readonly onUnreadChanged: () => void
  readonly markRead: (entry: InboxEntry) => unknown
}

export function InboxDetailSheet(props: InboxDetailProps): React.JSX.Element {
  return 'entry' in props.target ? (
    <EntrySheet {...props} entry={props.target.entry} />
  ) : (
    <RefSheet {...props} reference={props.target.ref} />
  )
}

/** A `delivery:<ref>` launch: the hub is asked, and every answer has its own state. */
function RefSheet({
  reference,
  ...props
}: InboxDetailProps & { readonly reference: string }): React.JSX.Element {
  const t = useNcT()
  const { lookup, retry } = useInboxEntryByRef(reference)
  if (lookup.kind === 'found') return <EntrySheet {...props} entry={lookup.entry} />
  return (
    <SheetFrame
      title={t('app.inbox.detail.title')}
      onClose={props.onClose}
      testID="nc-inbox-detail-ref"
    >
      {lookup.kind === 'loading' ? (
        <View testID="nc-inbox-detail-loading">
          <BlockSkeleton />
        </View>
      ) : lookup.kind === 'missing' ? (
        <EmptyState
          icon="bell-off"
          title={t('app.inbox.detail.notFoundTitle')}
          body={t('app.inbox.detail.notFoundBody')}
          testID="nc-inbox-detail-missing"
        />
      ) : (
        <ErrorState
          title={t('app.inbox.detail.openFailed')}
          body={lookup.message}
          onRetry={retry}
          testID="nc-inbox-detail-failed"
        />
      )}
    </SheetFrame>
  )
}

function EntrySheet({
  entry,
  source,
  onClose,
  onDelete,
  onUnreadChanged,
  markRead,
}: InboxDetailProps & { readonly entry: InboxEntry }): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useNcLanguage()
  const notice = useNotice()
  const send = useNcSend()
  const shareFile = useShareFile()
  const [silence, setSilence] = useState(false)

  // Opening marks it read, once per entry.
  const marked = useRef<string | null>(null)
  useEffect(() => {
    if (marked.current === entry.id) return
    marked.current = entry.id
    if (entry.read === false) {
      void Promise.resolve(markRead(entry)).then(onUnreadChanged)
    }
    // `markRead` is a fresh closure at every render of the list: the entry id is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id])

  const sourceLabel = source(entry)
  const sentAt = new Date(entry.at).toLocaleString(language)
  const deviceId = entry.deviceId

  const share = async (): Promise<void> => {
    const text = entry.body === '' ? entry.title : `${entry.title}\n\n${entry.body}`
    const outcome = await shareFile.share({
      name: 'notification.txt',
      mimeType: 'text/plain',
      text,
    })
    if (outcome === 'failed') notice({ title: t('app.inbox.detail.shareFailed') })
  }

  const silenceFor = async (minutes: number): Promise<void> => {
    if (deviceId === undefined) return
    const input = buildSnoozeInput({
      scope: 'device',
      ruleId: null,
      deviceId,
      durationMinutes: minutes,
    })
    const done = await send('nc.createSnooze', input, NcAnySchema)
    if (done !== null) notice({ title: t('app.inbox.detail.snoozed', { minutes }) })
  }

  return (
    <SheetFrame
      title={entry.title}
      subtitle={sourceLabel}
      onClose={onClose}
      testID="nc-inbox-detail"
      headerActions={
        <View style={styles.actions}>
          <SheetIconButton
            icon="share-2"
            label={t('app.inbox.detail.share')}
            onPress={() => void share()}
            testID="nc-inbox-detail-share"
          />
          {deviceId === undefined ? null : (
            <SheetIconButton
              icon="bell-off"
              label={t('app.inbox.detail.snooze')}
              onPress={() => setSilence(true)}
              testID="nc-inbox-detail-snooze"
            />
          )}
          <SheetIconButton
            icon="trash"
            tone="danger"
            label={t('app.inbox.detail.delete')}
            onPress={() => void onDelete(entry)}
            testID="nc-inbox-detail-delete"
          />
        </View>
      }
    >
      <Text style={[styles.sent, { color: colors.foregroundSubtle }]}>
        {t('app.inbox.detail.sentAt')} · {sentAt}
      </Text>
      {entry.critical === true ? (
        <View style={[styles.pill, { backgroundColor: colors.danger }]}>
          <Text style={[styles.pillText, { color: colors.dangerOn }]}>
            {t('app.inbox.criticalTag')}
          </Text>
        </View>
      ) : null}
      {entry.body === '' ? null : (
        <Text style={[styles.body, { color: colors.foreground }]}>{entry.body}</Text>
      )}
      <EntryGallery entry={entry} source={sourceLabel} />
      <Delivery entry={entry} />
      {silence ? (
        <ActionSheet
          visible
          title={t('app.inbox.detail.snoozeTitle')}
          onClose={() => setSilence(false)}
          actions={SNOOZE_DURATIONS.map((d) => ({
            id: `m${d.minutes}`,
            label: t(d.labelKey),
            onPress: () => void silenceFor(d.minutes),
          }))}
        />
      ) : null}
    </SheetFrame>
  )
}

/** Only the facts the hub serves: the group and the rule. Nothing is drawn when there are none. */
function Delivery({ entry }: { readonly entry: InboxEntry }): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  const rows: readonly { readonly label: string; readonly value: string }[] = [
    ...(entry.group === undefined
      ? []
      : [{ label: t('app.inbox.detail.group'), value: entry.group.name }]),
    ...(entry.ruleName === undefined
      ? []
      : [{ label: t('app.inbox.detail.rule'), value: entry.ruleName }]),
  ]
  if (rows.length === 0) return null
  return (
    <Block title={t('app.inbox.detail.delivery')}>
      {rows.map((row, i) => (
        <CardRow key={row.label} first={i === 0}>
          <View style={styles.fact}>
            <Text style={[styles.factLabel, { color: colors.foregroundMuted }]}>{row.label}</Text>
            <Text style={[styles.factValue, { color: colors.foreground }]} numberOfLines={2}>
              {row.value}
            </Text>
          </View>
        </CardRow>
      ))}
    </Block>
  )
}

function EntryGallery({
  entry,
  source,
}: {
  readonly entry: InboxEntry
  readonly source: string
}): React.JSX.Element | null {
  const t = useNcT()
  const language = useNcLanguage()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const shareMedia = useShareMedia()
  const download = useMediaDownload()
  const notice = useNotice()
  const ids = mediaArtifactIds(entry)
  const { checks, retry } = useArtifactChecks(ids)
  if (ids.length === 0) return null
  if (KitMediaGallery === undefined) return null
  const fmt: InboxGalleryFormat = {
    when: (ms) => new Date(ms).toLocaleString(language),
    size: formatBytes,
    source,
    resolve: (path) => {
      const url = hubUrl(path)
      const headers = authHeaders(url)
      return { url, ...(headers === undefined ? {} : { headers }) }
    },
    missingReason: (reason) => t(`app.activity.gallery.reason.${reason}`),
  }
  return (
    <View style={styles.gallery}>
      <KitMediaGallery
        testID="nc-inbox-gallery"
        items={inboxGalleryItems(entry, checks, fmt)}
        load="ready"
        canDelete={false}
        onShare={async (item) => {
          const file = fileOfGalleryId(checks, item.id)
          if (file === undefined || item.url === undefined) return
          const outcome = await shareMedia.share({ url: item.url, mimeType: file.mime })
          if (outcome === 'failed') throw new Error('share failed')
        }}
        onSave={async (item) => {
          const file = fileOfGalleryId(checks, item.id)
          if (file === undefined || item.url === undefined) return
          const headers = item.headers
          const done = await download({
            url: item.url,
            fileName: `${file.id}`,
            mime: file.mime,
            ...(headers === undefined ? {} : { headers }),
          })
          if (!done) notice({ title: t('app.activity.downloadFailed') })
        }}
        onDelete={() => undefined}
        onRetry={retry}
        onStartLive={() => undefined}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: SPACING.md },
  sent: { fontSize: TYPOGRAPHY.size.sm },
  body: { fontSize: TYPOGRAPHY.size.md, lineHeight: 22 },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xs,
  },
  pillText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
  gallery: { width: '100%', maxWidth: 720 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.lg, flex: 1 },
  factLabel: { fontSize: TYPOGRAPHY.size.md },
  factValue: { fontSize: TYPOGRAPHY.size.md, flexShrink: 1, textAlign: 'right' },
})
