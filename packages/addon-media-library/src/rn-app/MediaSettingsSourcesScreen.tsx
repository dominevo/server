/**
 * MediaSettingsSourcesScreen — the sources of a title's details, in the order they answer. The order
 * is a draft until Save, and leaving with one asks first; a row opens its source. Drawn by the app: the
 * stored list is one field of the addon's form, and a page per row is not something the kit's form can
 * draw. A viewer without the list to put in order draws that form instead.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  ReorderList,
  SaveDiscardBar,
  Section,
  SkeletonBox,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import { MediaAdminForm } from './MediaAdminSection.js'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaSettingsPage } from './MediaSettingsPageScreen.js'
import { settingsSourcePath } from './media-routes.js'
import {
  SETTINGS_PAGES,
  orderedRows,
  parseProviderRows,
  sourceState,
  type ProviderRow,
  type SourceState,
} from './media-settings-model.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useLeaveGuard } from './use-leave-guard.js'
import { useMediaNav } from './use-media-nav.js'
import { SettingsUnreadError, useMediaSettings, useSaveProviders } from './use-media-settings.js'
import { useMediaT } from './use-media-t.js'
import type { Translate } from './i18n/index.js'

const STATE_LABEL: Record<SourceState, string> = {
  on: 'media.settings.source.on',
  off: 'media.settings.source.off',
  'no-key': 'media.settings.source.noKey',
}

/** The two steps the hub names in words; the others are a service's own name. */
const WORDED: Readonly<Record<string, string>> = {
  local: 'media.settings.source.local',
  arr: 'media.settings.source.arr',
}

export function sourceName(t: Translate, row: ProviderRow): string {
  const key = WORDED[row.id]
  return key === undefined ? row.name : t(key)
}

/** What a save that did not happen says under its title. */
export function saveFailure(t: Translate, error: unknown): { readonly message?: string } {
  if (error instanceof SettingsUnreadError) return { message: t('media.settings.saveUnread') }
  return error instanceof Error ? { message: error.message } : {}
}

export function MediaSettingsSourcesScreen(): React.JSX.Element {
  const t = useMediaT()
  return (
    <MediaSettingsPage title={t('media.settings.page.sources')}>
      {typeof ReorderList === 'function' ? (
        <Sources />
      ) : (
        <MediaAdminForm sectionIds={SETTINGS_PAGES.sources.sectionIds} />
      )}
    </MediaSettingsPage>
  )
}

function Sources(): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  const notice = useNotice()
  const { colors } = useKitTheme()
  const settings = useMediaSettings()
  const { save, saving } = useSaveProviders()
  const [order, setOrder] = useState<readonly string[] | null>(null)
  const rows = parseProviderRows(settings.values?.['metadataProviders'])
  const shown = rows === null || order === null ? rows : orderedRows(rows, order)
  // with the list unread (a failed read) a new order is still a draft
  const dirty =
    order !== null && (shown === null || shown.some((row, index) => row.id !== rows?.[index]?.id))
  // a save under way is not a draft any more: it goes on, and says so if it fails
  useLeaveGuard(dirty && !saving)
  const submit = async (): Promise<void> => {
    if (order === null) return
    try {
      await save((current) => orderedRows(current, order))
      setOrder(null)
    } catch (error) {
      notice({ title: t('media.settings.saveFailed'), ...saveFailure(t, error) })
    }
  }
  if (shown === null)
    return settings.failed || settings.values !== undefined ? (
      <MediaErrorState title={t('media.settings.loadFailedPage')} onRetry={settings.retry} />
    ) : (
      <View style={styles.pending} testID="media-settings-sources-pending">
        <SkeletonBox />
      </View>
    )
  const muted = { color: colors.foregroundMuted }
  return (
    <View style={styles.body}>
      <Section title={t('media.settings.precedence')}>
        <ReorderList
          testID="media-settings-source-list"
          onReorder={setOrder}
          rows={shown.map((row) => ({
            id: row.id,
            label: sourceName(t, row),
            value: t(STATE_LABEL[sourceState(row)]),
            onPress: () => nav.open(settingsSourcePath(row.id)),
          }))}
        />
      </Section>
      <Text style={[styles.note, muted]}>{t('media.settings.precedenceNote')}</Text>
      {dirty && SaveDiscardBar !== undefined ? (
        <SaveDiscardBar
          message={t('media.settings.unsaved')}
          onSave={() => void submit()}
          onDiscard={() => setOrder(null)}
          saving={saving}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  body: { gap: SPACING.md },
  pending: { height: 120 },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
})
