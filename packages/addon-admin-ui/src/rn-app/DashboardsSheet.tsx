/** "Your dashboards": the sheet from which another one is opened. */
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import type { DashboardSummary } from '../dashboards/data/port'
import { useWords } from './words'

const CIRCLE = 40
const ICON = 20
/** Of the window: the page stays in sight above the sheet. */
const MAX_SHARE = 0.75
const DEFAULT_ICON = 'layout-dashboard'

interface DashboardsSheetProps {
  readonly visible: boolean
  readonly dashboards: readonly DashboardSummary[]
  readonly chosenId: string
  readonly onChoose: (id: string) => void
  readonly onClose: () => void
}

export function DashboardsSheet({
  visible,
  dashboards,
  chosenId,
  onChoose,
  onClose,
}: DashboardsSheetProps): ReactElement {
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  const { height } = useWindowDimensions()
  const title = text('dashboardsApp.yourDashboards')
  return (
    <SheetModal
      visible={visible}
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
        {dashboards.map((one, at) => (
          <Pressable
            key={one.id}
            accessibilityRole="button"
            accessibilityLabel={one.title}
            accessibilityState={{ selected: one.id === chosenId }}
            onPress={() => onChoose(one.id)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.lg,
              paddingVertical: spacing.lg,
              borderBottomWidth: at === dashboards.length - 1 ? 0 : 1,
              borderColor: colors.surfaceHover,
            }}
          >
            <View
              style={{
                width: CIRCLE,
                height: CIRCLE,
                borderRadius: radius.pill,
                backgroundColor: colors.surfaceHover,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={one.icon ?? DEFAULT_ICON} size={ICON} color={colors.foregroundMuted} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: typography.size.lg,
                  fontWeight:
                    one.id === chosenId ? typography.weight.bold : typography.weight.medium,
                }}
              >
                {one.title}
              </Text>
              <Text
                numberOfLines={1}
                style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
              >
                {one.pages.map((page) => page.title).join(', ')}
              </Text>
            </View>
            <Icon name="chevron-right" size={ICON} color={colors.foregroundMuted} />
          </Pressable>
        ))}
      </ScrollView>
    </SheetModal>
  )
}
