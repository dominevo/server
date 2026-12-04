/**
 * MediaPlayerSheets — the two small pickers of the player's bottom row: the
 * playback speed (this playback only) and the subtitle size (a stored
 * preference). A pick applies at once and closes the sheet.
 */
import React from 'react'
import { SUBTITLE_SIZES, type SubtitleSize } from './media-prefs-store.js'
import { SPEED_OPTIONS, speedLabel } from './media-tracks.js'
import { Icon, MenuRow, PickerSheet, useKitTheme } from '@dominevo/viewer-kit'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import { useMediaT } from './use-media-t.js'

interface SheetFrameProps {
  readonly title: string
  readonly testID: string
  readonly onClose: () => void
  readonly children: React.ReactNode
}

function SheetFrame({ title, testID, onClose, children }: SheetFrameProps): React.JSX.Element {
  return (
    <PickerSheet
      title={title}
      testID={testID}
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {children}
    </PickerSheet>
  )
}

export interface MediaSpeedSheetProps {
  readonly speed: number
  readonly onPick: (speed: number) => void
  readonly onClose: () => void
}

export function MediaSpeedSheet({
  speed,
  onPick,
  onClose,
}: MediaSpeedSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <SheetFrame title={t('media.player.speed')} testID="media-speed-sheet" onClose={onClose}>
      {SPEED_OPTIONS.map((option) => (
        <MenuRow
          key={option}
          label={speedLabel(option)}
          selected={speed === option}
          trailing={
            speed === option ? <Icon name="check" size={18} color={colors.primary} /> : null
          }
          onPress={() => {
            onPick(option)
            onClose()
          }}
        />
      ))}
    </SheetFrame>
  )
}

export interface MediaSubtitleSizeSheetProps {
  readonly size: SubtitleSize
  readonly onPick: (size: SubtitleSize) => void
  readonly onClose: () => void
}

export function MediaSubtitleSizeSheet({
  size,
  onPick,
  onClose,
}: MediaSubtitleSizeSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const labels: Readonly<Record<SubtitleSize, string>> = {
    small: t('media.player.subtitleSizeSmall'),
    medium: t('media.player.subtitleSizeMedium'),
    large: t('media.player.subtitleSizeLarge'),
  }
  return (
    <SheetFrame
      title={t('media.player.subtitleStyle')}
      testID="media-subtitle-style-sheet"
      onClose={onClose}
    >
      {SUBTITLE_SIZES.map((option) => (
        <MenuRow
          key={option}
          label={labels[option]}
          selected={size === option}
          trailing={size === option ? <Icon name="check" size={18} color={colors.primary} /> : null}
          onPress={() => {
            onPick(option)
            onClose()
          }}
        />
      ))}
    </SheetFrame>
  )
}
