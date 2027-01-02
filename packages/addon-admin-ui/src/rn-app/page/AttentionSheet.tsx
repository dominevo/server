/** The whole list behind a tile of what needs a hand: every family it shows, every row the hub sent. */
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import type { AttentionRow, AttentionSection } from '../../dashboards/model/attention'
import { type AttentionWords, ReplaceCheck, toneColor } from '../tiles/AttentionTile'
import { useTileLook } from '../tiles/look'
import { TOUCH } from '../tiles/parts'
import { labelOf } from '../tiles/rules'
import { useWords } from '../words'

const HEAD_ICON = 18
const MAX_SHARE = 0.8

interface AttentionSheetProps {
  readonly title: string
  readonly sections: readonly AttentionSection[]
  readonly words: AttentionWords
  /** What went wrong with the last "mark as replaced", in words. */
  readonly problem: string | null
  readonly onDevice: (deviceId: number) => void
  readonly onReplace: (row: AttentionRow) => void
  readonly onClose: () => void
}

export function AttentionSheet(props: AttentionSheetProps): ReactElement {
  const { title, sections, words, problem, onDevice, onReplace, onClose } = props
  const { colors, spacing, radius, typography } = useKitTheme()
  const look = useTileLook()
  const text = useWords()
  const { height } = useWindowDimensions()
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
        paddingTop: spacing.lg,
        paddingHorizontal: spacing.xl,
        paddingBottom: spacing['2xl'],
      }}
    >
      <SheetHeader title={title} onClose={onClose} closeLabel={text('dashboardsApp.close')} />
      {problem === null ? null : (
        <Text
          accessibilityRole="alert"
          style={{
            color: colors.danger,
            fontSize: typography.size.sm,
            paddingBottom: spacing.md,
          }}
        >
          {problem}
        </Text>
      )}
      {/* scroll-inset-ok: the sheet pads its own bottom */}
      <ScrollView style={{ flexShrink: 1 }}>
        {sections.map((section) => {
          const checks = section.rows.some((row) => row.replace === 'offered')
          return (
            <View key={section.family} style={{ paddingBottom: spacing.lg }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  paddingVertical: spacing.md,
                }}
              >
                <Icon name={section.icon} size={HEAD_ICON} color={colors.foregroundMuted} />
                <Text
                  style={{
                    flex: 1,
                    color: colors.foregroundMuted,
                    fontSize: typography.size.md,
                    fontWeight: typography.weight.medium,
                  }}
                >
                  {section.title}
                </Text>
                <Text
                  style={{
                    color: toneColor(look, section.tone),
                    fontSize: typography.size.lg,
                    fontWeight: typography.weight.bold,
                  }}
                >
                  {section.count}
                </Text>
              </View>
              {section.rows.map((row) => (
                <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={labelOf(row.item?.name ?? row.name, row.value)}
                    onPress={() => onDevice(row.deviceId)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      minHeight: TOUCH,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: spacing.md,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: colors.foreground,
                          fontSize: typography.size.lg,
                          fontWeight: typography.weight.medium,
                        }}
                      >
                        {row.item?.name ?? row.name}
                      </Text>
                      {row.item !== null || row.place !== null ? (
                        <Text
                          numberOfLines={1}
                          style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
                        >
                          {labelOf(row.item !== null ? row.name : null, row.place)}
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      style={{
                        color: toneColor(look, row.tone),
                        fontSize: typography.size.lg,
                        fontWeight: typography.weight.bold,
                      }}
                    >
                      {row.value}
                    </Text>
                  </Pressable>
                  {row.replace === 'offered' && row.item !== null ? (
                    <ReplaceCheck
                      label={words.replace(row.item.name)}
                      onPress={() => onReplace(row)}
                    />
                  ) : checks ? (
                    <View style={{ width: TOUCH }} />
                  ) : null}
                </View>
              ))}
              {section.message === null ? null : (
                <Text
                  style={{
                    color: section.message.good ? colors.success : colors.foregroundMuted,
                    fontSize: typography.size.md,
                    paddingVertical: spacing.md,
                  }}
                >
                  {section.message.text}
                </Text>
              )}
              {section.note === null ? null : (
                <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
                  {section.note}
                </Text>
              )}
            </View>
          )
        })}
      </ScrollView>
    </SheetModal>
  )
}
