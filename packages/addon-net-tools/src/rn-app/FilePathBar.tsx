/**
 * FilePathBar — where the list is: the share, then each folder down to this one. Every step but the last
 * is a press that goes there, so a deep folder is one tap from any of its parents.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { CONTROL, ICON, SPACING, TYPOGRAPHY } from './net-tokens.js'

export interface PathStep {
  readonly label: string
  /** Share-relative path of the folder this step opens. */
  readonly path: string
}

/** The steps of `dir` under a share: the share itself first. */
export function pathSteps(shareLabel: string, segments: readonly string[]): readonly PathStep[] {
  return [
    { label: shareLabel, path: '' },
    ...segments.map((label, index) => ({ label, path: segments.slice(0, index + 1).join('/') })),
  ]
}

export function FilePathBar({
  steps,
  onOpen,
}: {
  readonly steps: readonly PathStep[]
  readonly onOpen: (path: string) => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const last = steps.length - 1
  return (
    // scroll-inset-ok: a horizontal strip, not a screen scroller
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
      contentContainerStyle={styles.row}
    >
      {steps.map((step, index) => (
        <React.Fragment key={step.path}>
          {index === 0 ? null : (
            <Icon name="chevron-right" size={ICON.sm} color={colors.foregroundSubtle} />
          )}
          <Pressable
            onPress={() => onOpen(step.path)}
            disabled={index === last}
            accessibilityRole="button"
            accessibilityLabel={step.label}
            accessibilityState={{ disabled: index === last, selected: index === last }}
            style={styles.step}
          >
            <Text
              numberOfLines={1}
              style={[styles.label, { color: index === last ? colors.foreground : colors.primary }]}
            >
              {step.label}
            </Text>
          </Pressable>
        </React.Fragment>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  step: { minHeight: CONTROL.md, justifyContent: 'center', maxWidth: 220 },
  label: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
