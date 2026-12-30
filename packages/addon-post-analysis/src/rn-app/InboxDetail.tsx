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
  useCapClient,
  useConfirm,
  useHubUrl,
  useKitTheme,
  useMediaDownload,
  useNotice,
} from '@dominevo/viewer-kit'
import { z } from 'zod'
import { ActionSheet, ErrorState, SheetIconButton } from './kit24.js'
import { Block, BlockSkeleton, CardRow } from './NcUi.js'
import { MakingFiles } from './MakingFiles.js'
import { SheetFrame } from './SheetFrame.js'
import { useInboxEntryByRef } from './inbox-api.js'
import { makingAttachments } from './inbox-attachments.js'
import {
  galleryLoadOf,
  inboxGalleryItems,
  mediaArtifactIds,
  fileOfGalleryId,
  formatBytes,
  type InboxGalleryFormat,
} from './inbox-gallery.js'
import type { InboxEntry } from './inbox-schemas.js'
import {
  KitMediaGallery,
  KitRichText,
  useClipboard,
  useShareFile,
  useShareMedia,
} from './kit-extras.js'
import { canDeleteFiles } from './exports-model.js'
import {
  contentText,
  entryExportJson,
  entryMenuActions,
  exportFileName,
  formatBody,
  type EntryMenuAction,
  entryName,
  entryWords,
  joinWords,
} from './inbox-detail-model.js'
import { shareText } from './share-content.js'
import { NcAnySchema, SNOOZE_DURATIONS, buildSnoozeInput } from './nc-model.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { callNcAction, useNcSend } from './nc-api.js'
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
  /** Decides who may try to delete a stored file (the old Activity rule; the hub still refuses a file that is not theirs). */
  readonly isAdmin: boolean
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
  isAdmin,
}: InboxDetailProps & { readonly entry: InboxEntry }): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useNcLanguage()
  const notice = useNotice()
  const send = useNcSend()
  const shareFile = useShareFile()
  const clipboard = useClipboard()
  const [silence, setSilence] = useState(false)
  const [menu, setMenu] = useState(false)
  const [raw, setRaw] = useState(false)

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
  const words = entryWords(entry)
  const sentAt = new Date(entry.at).toLocaleString(language)
  const deviceId = entry.deviceId

  const share = async (): Promise<void> => {
    const text = joinWords(entry.title, entry.body)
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

  const tell = (key: string): void => notice({ title: t(key) })
  const copy = async (text: string): Promise<void> => {
    if (await clipboard.copy(text)) return tell('app.activity.send.copied')
    const outcome = await shareText(text, entryName(entry, t('app.inbox.noWords')))
    tell(`app.activity.send.${outcome === 'saved' ? 'saved' : outcome}`)
  }
  const runMenu = async (action: EntryMenuAction): Promise<void> => {
    if (action === 'raw') setRaw((v) => !v)
    else if (action === 'share') await share()
    else if (action === 'copyContent') await copy(contentText(entry.title, entry.body))
    else if (action === 'copyJson') await copy(entryExportJson(entry, sourceLabel))
    else {
      const outcome = await shareFile.share({
        name: exportFileName(entry),
        mimeType: 'application/json',
        text: entryExportJson(entry, sourceLabel),
      })
      tell(`app.activity.send.${outcome === 'downloaded' ? 'saved' : outcome}`)
    }
  }

  return (
    <SheetFrame
      title={words.title ?? t('app.inbox.detail.title')}
      subtitle={sourceLabel}
      onClose={onClose}
      testID="nc-inbox-detail"
      headerActions={
        <View style={styles.actions}>
          {deviceId === undefined ? null : (
            <SheetIconButton
              icon="bell-off"
              label={t('app.inbox.detail.snooze')}
              onPress={() => setSilence(true)}
              testID="nc-inbox-detail-snooze"
            />
          )}
          <SheetIconButton
            icon="more-horizontal"
            label={t('app.activity.menu.open')}
            onPress={() => setMenu(true)}
            testID="nc-inbox-detail-more"
          />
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
      {words.body !== null ? (
        <Body body={words.body} raw={raw} />
      ) : words.title === null ? (
        <Text
          style={[styles.body, { color: colors.foregroundSubtle }]}
          testID="nc-inbox-detail-no-words"
        >
          {t('app.inbox.noWords')}
        </Text>
      ) : null}
      <EntryGallery entry={entry} source={sourceLabel} isAdmin={isAdmin} />
      <Delivery entry={entry} />
      {menu ? (
        <ActionSheet
          visible
          title={t('app.activity.menu.title')}
          onClose={() => setMenu(false)}
          actions={entryMenuActions(entry).map((action) => ({
            id: action,
            label:
              action === 'raw'
                ? raw
                  ? t('app.activity.body.formatted')
                  : t('app.activity.body.source')
                : action === 'share'
                  ? t('app.inbox.detail.share')
                  : t(`app.activity.send.${action}`),
            onPress: () => void runMenu(action),
          }))}
        />
      ) : null}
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

/** The body with its markup drawn (the kit's rich text), or its stripped text on a viewer without it; `raw` shows the source. */
function Body({ body, raw }: { readonly body: string; readonly raw: boolean }): React.JSX.Element {
  const { colors } = useKitTheme()
  if (!raw && KitRichText !== undefined) {
    return (
      <KitRichText text={body} size={TYPOGRAPHY.size.md} selectable testID="nc-inbox-detail-body" />
    )
  }
  return (
    <Text
      style={[styles.body, { color: colors.foreground }]}
      selectable
      testID="nc-inbox-detail-body"
    >
      {raw ? body : formatBody(body)}
    </Text>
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

const DeleteFileAnswerSchema = z.object({ deleted: z.boolean(), removedIds: z.array(z.string()) })

function EntryGallery({
  entry,
  source,
  isAdmin,
}: {
  readonly entry: InboxEntry
  readonly source: string
  readonly isAdmin: boolean
}): React.JSX.Element | null {
  const t = useNcT()
  const language = useNcLanguage()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const shareMedia = useShareMedia()
  const download = useMediaDownload()
  const notice = useNotice()
  const client = useCapClient()
  const confirm = useConfirm()
  const ids = mediaArtifactIds(entry)
  const { checks, retry, forget } = useArtifactChecks(ids)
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
  const items = inboxGalleryItems(entry, checks, fmt)
  const making = makingAttachments(entry, checks)
  return (
    <View style={styles.gallery}>
      <KitMediaGallery
        testID="nc-inbox-gallery"
        items={items}
        load={galleryLoadOf(items, making)}
        canDelete={canDeleteFiles({ fileOnly: false }, isAdmin)}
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
        onDelete={async (item) => {
          const file = fileOfGalleryId(checks, item.id)
          if (file === undefined) return
          const ok = await confirm({
            title: t('app.activity.deleteFileTitle'),
            message: t('app.activity.deleteFileMessage'),
            confirmLabel: t('app.activity.delete'),
            destructive: true,
          })
          if (!ok) return
          // A failure is thrown: the gallery says it could not delete and keeps the file in place.
          const answer = await callNcAction(
            client,
            'nc.deleteArtifact',
            { artifactId: file.id },
            DeleteFileAnswerSchema,
          )
          if (!answer.deleted) {
            notice({ title: t('app.activity.deleteRefused') })
            return
          }
          forget(file.id)
        }}
        onRetry={retry}
        onStartLive={() => undefined}
      />
      <MakingFiles files={making} />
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
