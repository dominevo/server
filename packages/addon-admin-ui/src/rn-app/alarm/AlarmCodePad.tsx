/**
 * The code of an alarm: digits typed on keys of its own, shown as dots. The digits are held here and
 * nowhere else, and only until they are sent, the pad goes, the app is left or nothing can be sent.
 * No text field: no keyboard, no autofill and nothing to copy.
 */
import { Icon, useKitFrameActive, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Pressable, Text, View } from 'react-native'
import { Button } from '../kit-parts'
import { useWords } from '../words'

/** As long as a code of a panel gets. */
const MAX_DIGITS = 12
const KEY = { width: 76, height: 60 } as const
const DOT = 14
const DIGIT_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
] as const

interface AlarmCodePadProps {
  readonly title: string
  /** What the confirm key does. */
  readonly submitLabel: string
  readonly sending: boolean
  /** Nothing can be sent now. */
  readonly disabled: boolean
  readonly onSubmit: (code: string) => void
  readonly onCancel: () => void
  /** Only where the panel cannot say whether it takes a code: the same order with none. */
  readonly onWithout?: () => void
}

export function AlarmCodePad(props: AlarmCodePadProps): ReactElement {
  const { title, submitLabel, sending, disabled, onSubmit, onCancel, onWithout } = props
  const { colors, spacing, typography, radius } = useKitTheme()
  const text = useWords()
  const active = useKitFrameActive()
  const code = useRef('')
  const [typed, setTyped] = useState(0)
  const off = disabled || sending

  const set = useCallback((next: string) => {
    code.current = next
    setTyped(next.length)
  }, [])
  useEffect(() => {
    if (!active || off) set('')
  }, [active, off, set])
  // The app switcher takes its picture while the app is only `inactive`, not yet in the background.
  useEffect(() => {
    const left = AppState.addEventListener('change', (state) => {
      if (state !== 'active') set('')
    })
    return () => left.remove()
  }, [set])

  const submit = (): void => {
    const entered = code.current
    if (entered === '' || off) return
    set('')
    onSubmit(entered)
  }

  const key = (name: string, label: string, onPress: () => void, shown: ReactElement) => (
    <Pressable
      key={name}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={onPress}
      style={{
        ...KEY,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surfaceHover,
        opacity: off ? 0.5 : 1,
      }}
    >
      {shown}
    </Pressable>
  )
  const digit = (one: string): ReactElement =>
    key(
      one,
      one,
      () => {
        if (!off && code.current.length < MAX_DIGITS) set(code.current + one)
      },
      <Text
        style={{
          color: colors.foreground,
          fontSize: typography.size.xl,
          fontWeight: typography.weight.bold,
        }}
      >
        {one}
      </Text>,
    )
  const line = { flexDirection: 'row', justifyContent: 'center', gap: spacing.lg } as const
  return (
    <View style={{ alignSelf: 'stretch', alignItems: 'center', gap: spacing.lg }}>
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: typography.size.lg,
          fontWeight: typography.weight.bold,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      {/* Not even how many are typed is said to a screen reader. */}
      <View
        testID="code-dots"
        accessible
        accessibilityLabel={text('dashboardsApp.alarm.code')}
        style={{ ...line, minHeight: DOT }}
      >
        {Array.from({ length: typed }, (_, at) => (
          <View
            key={at}
            testID="code-dot"
            style={{
              width: DOT,
              height: DOT,
              borderRadius: radius.pill,
              backgroundColor: colors.foreground,
            }}
          />
        ))}
      </View>
      <View style={{ gap: spacing.md }}>
        {DIGIT_ROWS.map((row) => (
          <View key={row[0]} style={line}>
            {row.map(digit)}
          </View>
        ))}
        <View style={line}>
          <View style={KEY} />
          {digit('0')}
          {key(
            'erase',
            text('dashboardsApp.alarm.erase'),
            () => set(code.current.slice(0, -1)),
            <Icon name="arrow-left" size={typography.size.xl} color={colors.foreground} />,
          )}
        </View>
      </View>
      {sending ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.md }}>
          {text('dashboardsApp.alarm.sending')}
        </Text>
      ) : null}
      <View style={{ alignSelf: 'stretch', gap: spacing.md }}>
        <Button
          label={submitLabel}
          kind="primary"
          size="lg"
          disabled={off || typed === 0}
          onPress={submit}
        />
        {onWithout ? (
          <Button
            label={text('dashboardsApp.alarm.withoutCode')}
            kind="secondary"
            disabled={off}
            onPress={onWithout}
          />
        ) : null}
        <Button label={text('dashboardsApp.command.cancel')} kind="secondary" onPress={onCancel} />
      </View>
    </View>
  )
}
