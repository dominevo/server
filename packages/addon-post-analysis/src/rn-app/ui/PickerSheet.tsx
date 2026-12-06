/**
 * PickerSheet — the kit's sheet with the viewer's picker header: a title and a done button. The body
 * is the caller's (a list that scrolls itself, or a form).
 *
 * A wrapper, not a copy: the kit's PickerSheet leaves its header buttons to the caller, this supplies the done one.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { PickerSheet as KitPickerSheet, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY } from '../nc-tokens.js'

export interface PickerSheetProps {
  readonly title: string
  readonly subtitle?: string
  readonly doneLabel: string
  readonly onClose: () => void
  /** What the done button does; default: close. */
  readonly onDone?: () => void
  readonly testID?: string
  readonly children: React.ReactNode
}

export function PickerSheet({
  title,
  subtitle,
  doneLabel,
  onClose,
  onDone,
  testID,
  children,
}: PickerSheetProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <KitPickerSheet
      title={title}
      {...(subtitle === undefined ? {} : { subtitle })}
      onClose={onClose}
      {...(testID === undefined ? {} : { testID })}
      headerRight={
        <Pressable
          onPress={onDone ?? onClose}
          accessibilityRole="button"
          accessibilityLabel={doneLabel}
          hitSlop={10}
          style={[styles.done, { backgroundColor: colors.primary }]}
        >
          <Text style={[styles.doneText, { color: colors.primaryForeground }]}>{doneLabel}</Text>
        </Pressable>
      }
    >
      {children}
    </KitPickerSheet>
  )
}

const styles = StyleSheet.create({
  done: {
    minHeight: 36,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
})
