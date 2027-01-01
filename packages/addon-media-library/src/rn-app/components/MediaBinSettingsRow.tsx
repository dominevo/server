/** The way to the bin, in the Library part of the settings: a row that says how much it holds. */
import React from 'react'
import { Section } from '@dominevo/viewer-kit'
import { formatBytes } from '../media-files.js'
import { MEDIA_BIN } from '../media-routes.js'
import { useBinList } from '../use-media-files.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { MediaValueRow } from './MediaValueRow.js'

export function MediaBinSettingsRow(): React.JSX.Element {
  return (
    <Section>
      <MediaBinRow last />
    </Section>
  )
}

/** The row itself, for a card that holds other rows. */
export function MediaBinRow({ last = false }: { readonly last?: boolean }): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const nav = useMediaNav()
  const { data, isError } = useBinList()
  // its state at the end, like its neighbours; nothing while the hub has not said
  const state =
    data === undefined
      ? isError
        ? t('media.files.bin.loadFailed')
        : ''
      : data.entries.length === 0
        ? t('media.settings.binEmpty')
        : `${t('media.files.bin.entries', { count: data.entries.length })} · ${formatBytes(data.totalBytes, locale)}`
  return (
    <MediaValueRow
      testID="media-settings-bin"
      label={t('media.files.bin.title')}
      line={null}
      value={state}
      onPress={() => nav.open(MEDIA_BIN)}
      last={last}
    />
  )
}
