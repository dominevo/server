/**
 * OwnRow — a row of a settings card whose second line may be a warning, or that is ticked at its start. The kit's own
 * row has one colour for that line and its check at the end.
 */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React, { type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'
import type { Tone } from './own-words.js'

interface FrameProps {
  readonly testID: string
  readonly title: string
  readonly detail: string
  readonly tone?: Tone
  readonly lead: ReactNode
  readonly end?: ReactNode
  readonly last: boolean
  /** Absent: it opens something. */
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly onPress: () => void
}

function Frame(props: FrameProps): React.JSX.Element {
  const { testID, title, detail, tone = 'plain', lead, end, last, checked, disabled } = props
  const { colors } = useKitTheme()
  const ink = { plain: colors.foregroundMuted, bad: colors.danger, wait: colors.warning }[tone]
  const box = checked !== undefined
  return (
    <Pressable
      testID={testID}
      accessibilityRole={box ? 'checkbox' : 'button'}
      accessibilityLabel={`${title}, ${detail}`}
      accessibilityState={box ? { checked, disabled: disabled === true } : {}}
      {...(box ? { 'aria-checked': checked } : {})}
      disabled={disabled === true}
      onPress={props.onPress}
      style={[styles.row, last ? null : { borderBottomWidth: 1, borderColor: colors.borderSubtle }]}
    >
      {lead}
      <View style={styles.words}>
        <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
        <Text style={[styles.detail, { color: ink }]}>{detail}</Text>
      </View>
      {end}
    </Pressable>
  )
}

export interface OwnRowProps
  extends Pick<FrameProps, 'testID' | 'title' | 'detail' | 'tone' | 'lead' | 'last' | 'onPress'> {}

export function OwnRow(props: OwnRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Frame
      {...props}
      end={<Icon name="chevron-right" size={ICON.lg} color={colors.foregroundSubtle} />}
    />
  )
}

export interface TickRowProps
  extends Pick<FrameProps, 'testID' | 'title' | 'detail' | 'last' | 'disabled' | 'onPress'> {
  readonly checked: boolean
}

export function TickRow(props: TickRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const { checked } = props
  const paint = checked
    ? { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }
    : { borderColor: colors.foregroundMuted }
  return (
    <Frame
      {...props}
      lead={
        <View style={[styles.tick, paint]}>
          {checked ? <Icon name="check" size={ICON.sm} color={colors.primaryOn} /> : null}
        </View>
      }
    />
  )
}

const TICK = 20
/** The kit's own row. */
const TITLE = 15

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    minHeight: CONTROL.lg,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
  },
  words: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TITLE, fontWeight: TYPOGRAPHY.weight.regular },
  detail: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  tick: {
    width: TICK,
    height: TICK,
    borderWidth: 2,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
