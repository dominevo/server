/**
 * MediaFoundTvs — the TVs found on the network under the known ones in the "Play on" sheet, each
 * with its add-on and an Add button, and what there is to say about the search. A found TV is added,
 * never chosen: once the hub has read it, it is a row of the list above.
 */
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { SheetIconButton, useKitTheme } from '@dominevo/viewer-kit'
import { addRefusalKey, type FoundNote, type FoundRow, type FoundTv } from '../media-found-tvs.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaSkeleton } from './MediaSkeleton.js'
import { MediaTvRow } from './MediaTvRow.js'

const SEARCH_TEST_ID = 'media-cast-search-again'

export interface MediaSearchAgainProps {
  /** A search is running. */
  readonly disabled: boolean
  readonly onPress: () => void
}

/** "Search again" in the header of the sheet. */
export function MediaSearchAgain({ disabled, onPress }: MediaSearchAgainProps): React.JSX.Element {
  const t = useMediaT()
  const label = t('media.cast.found.search')
  // The kit's button is host API 24; an older viewer gets the app's own with the glyph alone.
  return SheetIconButton === undefined ? (
    <MediaOutlineButton
      icon="rotate-cw"
      iconOnly
      compact
      label={label}
      disabled={disabled}
      testID={SEARCH_TEST_ID}
      onPress={onPress}
    />
  ) : (
    <SheetIconButton
      icon="rotate-cw"
      label={label}
      disabled={disabled}
      testID={SEARCH_TEST_ID}
      onPress={onPress}
    />
  )
}

interface FoundTvRowProps {
  readonly row: FoundRow
  readonly onAdd: (tv: FoundTv) => void
}

function FoundTvRow({ row, onAdd }: FoundTvRowProps): React.JSX.Element {
  const t = useMediaT()
  const { tv, step, reason } = row
  const failed = step === 'failed'
  const what = tv.model === null ? tv.addonName : `${tv.model} · ${tv.addonName}`
  return (
    <MediaTvRow
      name={tv.name}
      detail={
        failed
          ? t(addRefusalKey(reason ?? ''))
          : step === 'late'
            ? t('media.cast.found.late')
            : what
      }
      detailTone={failed ? 'danger' : 'neutral'}
      testID={`media-cast-found-${tv.id}`}
      action={
        step === 'late' ? null : (
          <MediaOutlineButton
            compact
            label={t(failed ? 'media.common.retry' : 'media.cast.found.add')}
            spokenLabel={t(failed ? 'media.cast.found.retryNamed' : 'media.cast.found.addNamed', {
              name: tv.name,
            })}
            busy={step === 'adding'}
            testID={`media-cast-add-${tv.id}`}
            onPress={() => onAdd(tv)}
          />
        )
      }
    />
  )
}

const NOTE_KEYS: Readonly<Record<Exclude<FoundNote, 'searching' | 'nothing'>, string>> = {
  partial: 'media.cast.found.partial',
  failed: 'media.cast.found.searchFailed',
  unknown: 'media.cast.found.unknown',
  'no-addon': 'media.cast.found.noAddon',
  'addon-off': 'media.cast.found.addonOff',
}

export interface MediaFoundTvsProps {
  readonly rows: readonly FoundRow[]
  readonly note: FoundNote | null
  readonly notSearched: readonly string[]
  readonly switchedOff: readonly string[]
  /** No TV was added yet: the group is all there is in the sheet. */
  readonly alone: boolean
  readonly onAdd: (tv: FoundTv) => void
  readonly onSearch: () => void
}

export function MediaFoundTvs({
  rows,
  note,
  notSearched,
  switchedOff,
  alone,
  onAdd,
  onSearch,
}: MediaFoundTvsProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const muted = { color: colors.foregroundMuted }
  const empty = rows.length === 0
  // beside known TVs, a search that found nothing more has nothing to add
  if (empty && (note === null || note === 'nothing') && !alone && switchedOff.length === 0)
    return null
  const sentence =
    note === 'searching'
      ? t(alone && empty ? 'media.cast.searching' : 'media.cast.found.searching')
      : note === null || note === 'nothing'
        ? null
        : t(NOTE_KEYS[note], { names: notSearched.join(', ') })
  return (
    <>
      {alone && !empty ? (
        <Text style={[styles.message, muted]}>{t('media.cast.noneFound')}</Text>
      ) : null}
      {alone && empty && note === 'nothing' ? (
        <Text style={[styles.message, muted]} testID="media-cast-none">
          {t('media.cast.noneAdmin')}
        </Text>
      ) : null}
      {alone && empty ? null : (
        <Text style={[styles.heading, muted]} accessibilityRole="header">
          {t('media.cast.found.title')}
        </Text>
      )}
      {rows.map((row) => (
        <FoundTvRow key={row.tv.id} row={row} onAdd={onAdd} />
      ))}
      {sentence === null ? null : (
        <Text
          style={[styles.message, muted]}
          accessibilityLiveRegion="polite"
          testID="media-cast-found-note"
        >
          {sentence}
        </Text>
      )}
      {switchedOff.map((name) => (
        <Text key={name} style={[styles.message, muted]} testID="media-cast-found-off">
          {t('media.cast.found.switchedOff', { name })}
        </Text>
      ))}
      {note === 'searching' && empty ? <MediaSkeleton style={styles.skeleton} /> : null}
      {alone && empty && note !== 'searching' && note !== null ? (
        <MediaOutlineButton
          icon="rotate-cw"
          label={t('media.cast.found.search')}
          testID={SEARCH_TEST_ID}
          onPress={onSearch}
        />
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingTop: SPACING.lg,
  },
  message: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  skeleton: { height: 68, borderRadius: RADIUS.lg },
})
