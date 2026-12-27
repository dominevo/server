/**
 * MediaNotifyRow — one kind of notification: its name, one line on it and its switch. When it has more
 * to set, the part beside the switch opens its sheet. One that is on and reaches no phone says so.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  Row,
  ToggleRow,
  useKitTheme,
  useRuleTargetsText,
  type AppRuleTargetOption,
  type RuleTargetsText,
} from '@dominevo/viewer-kit'
import { targetIdsOf, type NotifyRow } from '../media-notify-model.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

export interface MediaNotifyRowProps {
  readonly row: NotifyRow
  readonly targetOptions: readonly AppRuleTargetOption[] | null
  readonly last: boolean
  readonly onToggle: (on: boolean) => void
  readonly onOpen: () => void
}

/** Whether a switched-on kind reaches nobody: no phone chosen, or every chosen one off or gone. */
function useReachesNobody(row: NotifyRow, options: readonly AppRuleTargetOption[] | null): boolean {
  const { rule, status, targetField } = row
  const textOf = readTargetsText()
  if (status !== 'on' || rule === null || targetField === null) return false
  if (targetIdsOf(row)?.length === 0) return true
  return textOf(rule.targets, options, true, rule.knownTargets).sendsNothing === true
}

/** The tab is drawn only on a viewer that has it. */
const readTargetsText = (): RuleTargetsText => {
  if (useRuleTargetsText === undefined) throw new Error('the viewer kit has no useRuleTargetsText')
  return useRuleTargetsText()
}

export function MediaNotifyRow({
  row,
  targetOptions,
  last,
  onToggle,
  onOpen,
}: MediaNotifyRowProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [pressed, setPressed] = useState(false)
  // Where the switch's own zone starts in this row; `null` until the row is laid out.
  const [switchZoneX, setSwitchZoneX] = useState<number | null>(null)
  const reachesNobody = useReachesNobody(row, targetOptions)
  const { kind, rule, status } = row
  const testID = `media-notify-${kind.kindId}`
  if (status === 'unread')
    return Row === undefined ? null : (
      <Row label={kind.label} description={t('media.notify.unread')} last={last} testID={testID} />
    )
  const warning = reachesNobody ? (
    <Text style={[styles.warning, { color: colors.warning }]} testID={`${testID}-nobody`}>
      {t('media.notify.reachesNobody')}
    </Text>
  ) : undefined
  return (
    // The way into the sheet lies over the row beside the switch, never around it: on the web a press
    // on the switch would also open the sheet. The press is painted behind the row.
    <View style={pressed ? { backgroundColor: colors.surfaceHover } : null}>
      <ToggleRow
        label={kind.label}
        description={kind.description}
        value={status === 'on'}
        onValueChange={onToggle}
        haptic="action"
        disabled={rule?.readOnly === true}
        last={last}
        detail={warning}
        accessory={<View onLayout={(event) => setSwitchZoneX(event.nativeEvent.layout.x)} />}
        switchTestID={`${testID}-switch`}
        switchAccessibilityLabel={kind.label}
      />
      {row.opens ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('media.notify.open', { name: kind.label })}
          onPress={onOpen}
          onPressIn={() => setPressed(true)}
          onPressOut={() => setPressed(false)}
          style={[styles.open, switchZoneX === null ? styles.unmeasured : { width: switchZoneX }]}
          testID={`${testID}-open`}
        />
      ) : null}
    </View>
  )
}

/** The right end of a row kept for its switch until it was measured: wider than any platform's switch. */
const UNMEASURED_SWITCH_ZONE = 76

const styles = StyleSheet.create({
  open: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  unmeasured: { right: UNMEASURED_SWITCH_ZONE },
  warning: { fontSize: TYPOGRAPHY.size.sm, marginTop: SPACING.xs },
})
