/**
 * MediaSettingsSourcesScreen — the sources of a title's details, in the order they answer. The order
 * is a draft until Save; a row opens its source. Drawn by the app: the stored list is one field of the
 * addon's form, and a page per row is not something the kit's form can draw.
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
import { MediaErrorState } from './MediaErrorState.js'
import { MediaSettingsPage } from './MediaSettingsPageScreen.js'
import { settingsSourcePath } from './media-routes.js'
import {
  orderedRows,
  parseProviderRows,
  sourceState,
  type ProviderRow,
  type SourceState,
} from './media-settings-model.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaSettings, useSaveProviders } from './use-media-settings.js'
import { useMediaT } from './use-media-t.js'
import type { Translate } from './i18n/index.js'

const STATE_LABEL: Record<SourceState, string> = {
  on: 'media.settings.source.on',
  off: 'media.settings.source.off',
  'no-key': 'media.settings.source.noKey',
}

export function sourceName(t: Translate, row: ProviderRow): string {
  return row.id === 'local' ? t('media.settings.source.local') : row.name
}

export function MediaSettingsSourcesScreen(): React.JSX.Element {
  const t = useMediaT()
  return (
    <MediaSettingsPage title={t('media.settings.page.sources')}>
      <Sources />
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
  const rows = parseProviderRows(settings.data?.['metadataProviders'])
  const shown = rows === null || order === null ? rows : orderedRows(rows, order)
  const dirty = shown?.some((row, index) => row.id !== rows?.[index]?.id) ?? false
  const submit = async (): Promise<void> => {
    if (shown === null) return
    try {
      await save(shown)
      setOrder(null)
    } catch (error) {
      notice({
        title: t('media.settings.saveFailed'),
        ...(error instanceof Error ? { message: error.message } : {}),
      })
    }
  }
  if (shown === null)
    return settings.isError || settings.data !== undefined ? (
      <MediaErrorState
        title={t('media.settings.loadFailedPage')}
        onRetry={() => void settings.refetch()}
      />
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
