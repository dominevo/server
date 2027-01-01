/**
 * MediaSettingsSourceScreen — one source of a title's details: whether it is used, its key where it
 * needs one, and where that key is had. The stored key is never read here: the field says whether one
 * is set and takes a new one, or its removal. A draft until Save.
 */
import React, { useState } from 'react'
import { Linking, StyleSheet, View } from 'react-native'
import {
  KEEP_SECRET,
  Row,
  SaveDiscardBar,
  SecretField,
  Section,
  SkeletonBox,
  ToggleRow,
  useKitIsAdmin,
  useNotice,
  type SecretChange,
} from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaSettingsPage } from './MediaSettingsPageScreen.js'
import { sourceName } from './MediaSettingsSourcesScreen.js'
import { SOURCE_GUIDES } from './media-settings-guides.js'
import {
  isSecretSet,
  parseProviderRows,
  replaceProvider,
  type ProviderRow,
} from './media-settings-model.js'
import { SPACING } from './media-tokens.js'
import { useMediaSettings, useSaveProviders } from './use-media-settings.js'
import { useMediaT } from './use-media-t.js'

export function MediaSettingsSourceScreen({
  source,
}: {
  readonly source: string
}): React.JSX.Element {
  const t = useMediaT()
  const isAdmin = useKitIsAdmin()
  // only an administrator asks the hub for the settings
  if (!isAdmin)
    return <MediaSettingsPage title={t('media.settings.page.sources')}>{null}</MediaSettingsPage>
  return <LoadedSource source={source} />
}

function LoadedSource({ source }: { readonly source: string }): React.JSX.Element {
  const t = useMediaT()
  const settings = useMediaSettings()
  const rows = parseProviderRows(settings.data?.['metadataProviders'])
  const row = rows?.find((held) => held.id === source)
  return (
    <MediaSettingsPage
      title={row === undefined ? t('media.settings.page.sources') : sourceName(t, row)}
    >
      {rows !== null && row !== undefined ? (
        <Source rows={rows} row={row} />
      ) : settings.isError || settings.data !== undefined ? (
        <MediaErrorState
          title={t('media.settings.loadFailedPage')}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <View style={styles.pending}>
          <SkeletonBox />
        </View>
      )}
    </MediaSettingsPage>
  )
}

interface SourceProps {
  readonly rows: readonly ProviderRow[]
  readonly row: ProviderRow
}

/** What the change of a key writes: nothing changed keeps what was served. */
function keyPatch(change: SecretChange): { readonly apiKey?: unknown } {
  if (change.kind === 'keep') return {}
  return { apiKey: change.kind === 'set' ? change.value : { $secretClear: true } }
}

function Source({ rows, row }: SourceProps): React.JSX.Element {
  const t = useMediaT()
  const notice = useNotice()
  const { save, saving } = useSaveProviders()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [change, setChange] = useState<SecretChange>(KEEP_SECRET)
  const guide = SOURCE_GUIDES[row.id]
  const used = enabled ?? row.enabled
  const dirty = used !== row.enabled || change.kind !== 'keep'
  const discard = (): void => {
    setEnabled(null)
    setChange(KEEP_SECRET)
  }
  const submit = async (): Promise<void> => {
    try {
      await save(replaceProvider(rows, row.id, { enabled: used, ...keyPatch(change) }))
      discard()
    } catch (error) {
      notice({
        title: t('media.settings.saveFailed'),
        ...(error instanceof Error ? { message: error.message } : {}),
      })
    }
  }
  return (
    <View style={styles.body}>
      <Section>
        <ToggleRow
          label={t('media.settings.useSource')}
          value={used}
          onValueChange={setEnabled}
          last
        />
      </Section>
      {guide === undefined || SecretField === undefined ? null : (
        <>
          <Section title={t('media.settings.access')}>
            <View style={styles.field}>
              <SecretField
                testID="media-settings-source-key"
                label={t(guide.keyKey)}
                isSet={isSecretSet(row.apiKey)}
                change={change}
                onChange={setChange}
              />
            </View>
          </Section>
          {Row === undefined ? null : (
            <Section title={t('media.settings.howToGet')}>
              <Row
                testID="media-settings-source-guide"
                label={t('media.settings.openSite', { site: guide.site })}
                description={t(guide.hintKey)}
                onPress={() =>
                  void Linking.openURL(guide.url).catch(() => notice({ title: guide.url }))
                }
                last
              />
            </Section>
          )}
        </>
      )}
      {dirty && SaveDiscardBar !== undefined ? (
        <SaveDiscardBar
          message={t('media.settings.unsaved')}
          onSave={() => void submit()}
          onDiscard={discard}
          saving={saving}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  body: { gap: SPACING.xl },
  field: { padding: SPACING.xl },
  pending: { height: 120 },
})
