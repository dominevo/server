/**
 * MediaSettingsRows — what the Library and Services tabs hold on a viewer that draws the settings as
 * pages: one row per page with what is stored now at its end. A value that is not known is left empty
 * and the row still opens its page; a read that failed says so above the rows, with a retry.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { Section, useKitTheme } from '@dominevo/viewer-kit'
import type { Translate } from '../i18n/index.js'
import { MediaErrorState } from '../MediaErrorState.js'
import { MEDIA_SETTINGS_SOURCES, settingsPagePath } from '../media-routes.js'
import {
  analysisWindow,
  answeringSources,
  folderCount,
  parseProviderRows,
  serviceState,
  type ServiceId,
  type ServiceState,
  type SettingsPageId,
  type SettingsValues,
} from '../media-settings-model.js'
import { useMediaSettings, type MediaSettingsRead } from '../use-media-settings.js'
import { useMediaLanguage, useOnlineQuota } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { MediaBinRow } from './MediaBinSettingsRow.js'
import { MediaValueRow } from './MediaValueRow.js'

const STATE_LABEL: Record<ServiceState, string> = {
  active: 'media.settings.state.active',
  off: 'media.settings.state.off',
  ready: 'media.settings.state.ready',
  none: 'media.settings.state.none',
}

const SERVICES: readonly { readonly id: ServiceId; readonly page: SettingsPageId }[] = [
  { id: 'series', page: 'sonarr' },
  { id: 'movies', page: 'radarr' },
  { id: 'plex', page: 'plex' },
]

function regionName(code: string, language: string): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code.toUpperCase()) ?? code
  } catch {
    // An engine without region names, or a code that is none: say what is stored.
    return code
  }
}

function windowText(t: Translate, values: SettingsValues): string {
  const window = analysisWindow(values)
  return window === 'always' ? t('media.settings.allDay') : `${window.from}–${window.to}`
}

function sourcesText(t: Translate, values: SettingsValues): string {
  const rows = parseProviderRows(values['metadataProviders'])
  if (rows === null) return ''
  const names = answeringSources(rows)
  return names.length === 0 ? t('media.settings.noSources') : names.join(', ')
}

interface PageRowProps {
  readonly id: string
  readonly path: string
  readonly label: string
  readonly value: string
  readonly last?: boolean
}

function PageRow({ id, path, label, value, last = false }: PageRowProps): React.JSX.Element {
  const nav = useMediaNav()
  return (
    <MediaValueRow
      testID={`media-settings-${id}`}
      label={label}
      line={null}
      value={value}
      onPress={() => nav.open(path)}
      last={last}
    />
  )
}

function watchText(t: Translate, values: SettingsValues, language: string): string {
  const region = values['streamingRegion']
  const code = typeof region === 'string' ? region.trim() : ''
  return code === '' ? t('media.settings.automatic') : regionName(code, language)
}

function ReadFailed({ settings }: { readonly settings: MediaSettingsRead }): React.JSX.Element {
  const t = useMediaT()
  return settings.failed ? (
    <MediaErrorState title={t('media.settings.loadFailedPage')} onRetry={settings.retry} />
  ) : (
    <></>
  )
}

/** Whether this build can search for subtitles online; empty while the hub has not said. */
function useOnlineSubtitlesText(t: Translate): string {
  const quota = useOnlineQuota()
  if (quota.isError || quota.data === undefined) return ''
  return t(quota.data.configured ? 'media.settings.state.on' : 'media.settings.state.unavailable')
}

export function MediaLibraryRows(): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const settings = useMediaSettings()
  const subtitles = useOnlineSubtitlesText(t)
  const { values: stored } = settings
  const say = (text: (values: SettingsValues) => string): string =>
    stored === undefined ? '' : text(stored)
  return (
    <>
      <ReadFailed settings={settings} />
      <Section title={t('media.settings.tabLibrary')}>
        <PageRow
          id="folders"
          path={settingsPagePath('folders')}
          label={t('media.settings.page.folders')}
          value={say((values) => String(folderCount(values)))}
        />
        <MediaBinRow />
        <PageRow
          id="analysis"
          path={settingsPagePath('analysis')}
          label={t('media.settings.page.analysis')}
          value={say((values) => windowText(t, values))}
        />
        <PageRow
          id="sources"
          path={MEDIA_SETTINGS_SOURCES}
          label={t('media.settings.page.sources')}
          value={say((values) => sourcesText(t, values))}
        />
        <PageRow
          id="subtitles"
          path={settingsPagePath('subtitles')}
          label={t('media.player.onlineTitle')}
          value={subtitles}
        />
        <PageRow
          id="watch"
          path={settingsPagePath('watch')}
          label={t('media.settings.page.watch')}
          value={say((values) => watchText(t, values, language))}
          last
        />
      </Section>
    </>
  )
}

/** Filled where the service is used or ready, hollow where it is not; nothing while not known. */
function StateDot({ state }: { readonly state: ServiceState | null }): React.JSX.Element {
  const { colors } = useKitTheme()
  const filled = state === 'active' || state === 'ready'
  return (
    <View
      style={[
        styles.dot,
        filled
          ? { backgroundColor: colors.success, borderColor: colors.success }
          : { borderColor: state === null ? 'transparent' : colors.foregroundSubtle },
      ]}
    />
  )
}

export function MediaServiceRows(): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  const settings = useMediaSettings()
  const { values } = settings
  return (
    <>
      <ReadFailed settings={settings} />
      <Section title={t('media.settings.connected')}>
        {SERVICES.map(({ id, page }, index) => {
          const state = values === undefined ? null : serviceState(values, id)
          return (
            <MediaValueRow
              key={id}
              testID={`media-settings-${page}`}
              label={t(`media.settings.page.${page}`)}
              line={null}
              value={state === null ? '' : t(STATE_LABEL[state])}
              leading={<StateDot state={state} />}
              onPress={() => nav.open(settingsPagePath(page))}
              last={index === SERVICES.length - 1}
            />
          )
        })}
      </Section>
    </>
  )
}

const DOT = 9

const styles = StyleSheet.create({
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 1.5 },
})
