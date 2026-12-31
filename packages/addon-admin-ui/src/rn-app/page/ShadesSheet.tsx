/** Several devices behind one press, as the blinds of a room: one is chosen, and its sheet opens. */
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { localTile } from '../map/local'
import { IconCircle } from '../tiles/IconCircle'
import { labelOf } from '../tiles/rules'
import { useWords } from '../words'

const CIRCLE = 40
const CHEVRON = 20
const MAX_SHARE = 0.75

/** The blinds are of a room; anything else comes with its own title. */
export type ShadesChoice = { readonly deviceIds: readonly number[] } & (
  | { readonly room: string }
  | { readonly title: string }
)

interface ShadesSheetProps {
  readonly choice: ShadesChoice
  readonly tileOf: (deviceId: number) => TileRead
  readonly onChoose: (deviceId: number) => void
  readonly onClose: () => void
}

export function ShadesSheet(props: ShadesSheetProps): ReactElement {
  const { choice, tileOf, onChoose, onClose } = props
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  const { language } = useDashboardHost()
  const { height } = useWindowDimensions()
  const title =
    'title' in choice ? choice.title : `${text('dashboardsApp.room.blinds')}, ${choice.room}`
  return (
    <SheetModal
      visible
      onClose={onClose}
      dialogLabel={title}
      backdropLabel={text('dashboardsApp.close')}
      scrimColor={colors.scrim}
      sheetStyle={{
        backgroundColor: colors.backgroundElevated,
        borderTopLeftRadius: radius.tile ?? radius.xl,
        borderTopRightRadius: radius.tile ?? radius.xl,
        maxHeight: height * MAX_SHARE,
        paddingBottom: spacing['2xl'],
      }}
    >
      <SheetHeader title={title} onClose={onClose} closeLabel={text('dashboardsApp.close')} />
      {/* scroll-inset-ok: the sheet pads its own bottom */}
      <ScrollView
        style={{ flexShrink: 1 }}
        contentContainerStyle={{ paddingHorizontal: spacing.xl }}
      >
        {choice.deviceIds.map((deviceId) => {
          const read = tileOf(deviceId)
          if (read.status !== 'ok') return null
          const { name, icon, stateText } = localTile(read.tile, language)
          return (
            <Pressable
              key={deviceId}
              accessibilityRole="button"
              accessibilityLabel={labelOf(name, stateText.text)}
              onPress={() => onChoose(deviceId)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.lg,
                paddingVertical: spacing.lg,
              }}
            >
              <IconCircle icon={icon} tone="neutral" side={CIRCLE} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={{ color: colors.foreground, fontSize: typography.size.lg }}
                >
                  {name}
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
                  {stateText.text}
                </Text>
              </View>
              <Icon name="chevron-right" size={CHEVRON} color={colors.foregroundMuted} />
            </Pressable>
          )
        })}
      </ScrollView>
    </SheetModal>
  )
}
