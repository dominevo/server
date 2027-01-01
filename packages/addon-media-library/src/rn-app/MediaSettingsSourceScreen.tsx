/**
 * MediaSettingsSourceScreen — one source of a title's details: whether it is used, its key where it
 * needs one, and where that key is had. The stored key is never read here: the field is handed its
 * view as served, and on host API 39 the kit shows it to an administrator on a press. A draft until
 * Save, and leaving with one asks first.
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
import { saveFailure, sourceName } from './MediaSettingsSourcesScreen.js'
import { SOURCE_GUIDES } from './media-settings-guides.js'
import {
  isSecretSet,
  parseProviderRows,
  replaceProvider,
  type ProviderRow,
} from './media-settings-model.js'
import { SPACING } from './media-tokens.js'
import { useLeaveGuard } from './use-leave-guard.js'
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

/** The draft of the page: kept here, so it outlives a read that fails under it. */
function LoadedSource({ source }: { readonly source: string }): React.JSX.Element {
  const t = useMediaT()
  const notice = useNotice()
  const settings = useMediaSettings()
  const { save, saving } = useSaveProviders()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [change, setChange] = useState<SecretChange>(KEEP_SECRET)
  const row = parseProviderRows(settings.values?.['metadataProviders'])?.find(
    (held) => held.id === source,
  )
  // with the source unread (a failed read) a switch that was moved is still a draft
  const dirty = change.kind !== 'keep' || (enabled !== null && enabled !== row?.enabled)
  // a save under way is not a draft any more: it goes on, and says so if it fails
  useLeaveGuard(dirty && !saving)
  const discard = (): void => {
    setEnabled(null)
    setChange(KEEP_SECRET)
  }
  const submit = async (): Promise<void> => {
    // only what was changed here: the rest is taken as it is stored at the moment of the save
    const patch = {
      ...(enabled === null || enabled === row?.enabled ? {} : { enabled }),
      ...keyPatch(change),
    }
    try {
      await save((current) => replaceProvider(current, source, patch))
      discard()
    } catch (error) {
      notice({ title: t('media.settings.saveFailed'), ...saveFailure(t, error) })
    }
  }
  return (
    <MediaSettingsPage
      title={row === undefined ? t('media.settings.page.sources') : sourceName(t, row)}
    >
      {row !== undefined ? (
        <View style={styles.body}>
          <Source
            row={row}
            used={enabled ?? row.enabled}
            onUsed={setEnabled}
            change={change}
            onChange={setChange}
          />
          {dirty && SaveDiscardBar !== undefined ? (
            <SaveDiscardBar
              message={t('media.settings.unsaved')}
              onSave={() => void submit()}
              onDiscard={discard}
              saving={saving}
            />
          ) : null}
        </View>
      ) : settings.failed || settings.values !== undefined ? (
        <MediaErrorState title={t('media.settings.loadFailedPage')} onRetry={settings.retry} />
      ) : (
        <View style={styles.pending}>
          <SkeletonBox />
        </View>
      )}
    </MediaSettingsPage>
  )
}

/** What the change of a key writes: nothing changed keeps what is stored. */
function keyPatch(change: SecretChange): { readonly apiKey?: unknown } {
  if (change.kind === 'keep') return {}
  return { apiKey: change.kind === 'set' ? change.value : { $secretClear: true } }
}

interface SourceProps {
  /** As served: `row.apiKey` is the stored key's view, for the field that shows it. */
  readonly row: ProviderRow
  readonly used: boolean
  readonly onUsed: (used: boolean) => void
  readonly change: SecretChange
  readonly onChange: (change: SecretChange) => void
}

function Source({ row, used, onUsed, change, onChange }: SourceProps): React.JSX.Element {
  const t = useMediaT()
  const notice = useNotice()
  const guide = SOURCE_GUIDES[row.id]
  return (
    <>
      <Section>
        <ToggleRow label={t('media.settings.useSource')} value={used} onValueChange={onUsed} last />
      </Section>
      {guide === undefined || SecretField === undefined ? null : (
        <>
          <Section title={t('media.settings.access')}>
            <View style={styles.field}>
              <SecretField
                testID="media-settings-source-key"
                label={t(guide.keyKey)}
                isSet={isSecretSet(row.apiKey)}
                stored={row.apiKey}
                change={change}
                onChange={onChange}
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
    </>
  )
}

const styles = StyleSheet.create({
  body: { gap: SPACING.xl },
  field: { padding: SPACING.xl },
  pending: { height: 120 },
})
