/**
 * MediaSeasonSheet — the season a followed series is followed from, chosen from the ones it has.
 */
import React from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

const CHECK_ICON = 18

export interface MediaSeasonSheetProps {
  readonly visible: boolean
  readonly seasons: readonly number[]
  readonly from: number
  readonly onPick: (season: number) => void
  readonly onClose: () => void
}

/** The words of a choice, the same in the sheet and beside the row that opens it. */
export function useSeasonLabel(): (season: number) => string {
  const t = useMediaT()
  return (season) =>
    season === 1 ? t('media.catalogue.allSeasons') : t('media.catalogue.seasonFrom', { season })
}

export function MediaSeasonSheet({
  visible,
  seasons,
  from,
  onPick,
  onClose,
}: MediaSeasonSheetProps): React.JSX.Element {
  const t = useMediaT()
  const label = useSeasonLabel()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID="media-season-sheet"
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <View style={styles.body}>
        <SheetHeader title={t('media.catalogue.whichSeasons')} onClose={onClose} />
        {/* scroll-inset-ok: a bounded list inside a sheet */}
        <ScrollView style={styles.seasons}>
          {seasons.map((season) => (
            <MenuRow
              key={season}
              label={label(season)}
              selected={season === from}
              testID={`media-follow-season-${season}`}
              trailing={
                season === from ? (
                  <Icon name="check" size={CHECK_ICON} color={colors.primary} />
                ) : null
              }
              onPress={() => {
                // save-discard: one choice of a menu, applied by the tap that makes it
                if (season !== from) onPick(season)
                onClose()
              }}
            />
          ))}
        </ScrollView>
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.xs },
  seasons: { maxHeight: 320 },
})
