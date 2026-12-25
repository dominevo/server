/**
 * NetProblem — the one way the app says something did not work: a sheet with the sentence for the moment and
 * the cause (`net-problem`), the technical text closed under "Details", and Retry when the caller can retry.
 * A screen calls `useProblem()` from the press that failed; the provider sits at the app root.
 */
import React, { createContext, useCallback, useContext, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton, ReadWarning } from './NetUi.js'
import type { Problem } from './net-problem.js'
import { ICON, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface ShownProblem extends Problem {
  readonly onRetry?: () => void
  /** A sentence after the cause: what became of the person's work. */
  readonly noteKey?: string
  /** The technical text is shown at once. */
  readonly openDetail?: boolean
  /** Another way out, before Retry. */
  readonly other?: ProblemWayOut
}
export interface ProblemWayOut {
  readonly labelKey: string
  readonly onPress: () => void
}
export type ShowProblem = (problem: ShownProblem) => void

const ProblemContext = createContext<ShowProblem>(() => undefined)

export function useProblem(): ShowProblem {
  return useContext(ProblemContext)
}

/** The technical text, closed until asked for. */
export function ProblemDetails({
  detail,
  initiallyOpen = false,
}: {
  readonly detail: string
  readonly initiallyOpen?: boolean
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <View style={styles.details}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.detailsLine}
        testID="net-problem-details"
      >
        <Icon
          name={open ? 'chevron-up' : 'chevron-right'}
          size={ICON.sm}
          color={colors.foregroundMuted}
        />
        <Text style={[styles.detailsLabel, { color: colors.foregroundMuted }]}>
          {t('net.problem.details')}
        </Text>
      </Pressable>
      {open ? (
        <Text selectable style={[styles.detailsText, { color: colors.foregroundSubtle }]}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}

export function ProblemProvider({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const [shown, setShown] = useState<ShownProblem | null>(null)
  const show = useCallback<ShowProblem>((problem) => setShown(problem), [])
  const close = (): void => setShown(null)
  return (
    <ProblemContext.Provider value={show}>
      {children}
      {shown === null ? null : (
        <SheetModal
          visible
          onClose={close}
          sheetStyle={{ backgroundColor: colors.background }}
          testID="net-problem"
        >
          <View style={styles.body}>
            <SheetHeader title={t(shown.titleKey)} onClose={close} />
            {shown.cause === 'keyChanged' ? (
              <ReadWarning tone="danger" title={t(shown.bodyKey)} message="" />
            ) : (
              <Text style={[styles.text, { color: colors.foreground }]}>
                {[shown.bodyKey, ...(shown.noteKey === undefined ? [] : [shown.noteKey])]
                  .map((key) => t(key))
                  .join(' ')}
              </Text>
            )}
            {shown.detail === null ? null : (
              <ProblemDetails detail={shown.detail} initiallyOpen={shown.openDetail ?? false} />
            )}
            <View style={styles.actions}>
              <ActionButton label={t('net.problem.close')} onPress={close} />
              {shown.other === undefined ? null : (
                <ActionButton
                  label={t(shown.other.labelKey)}
                  onPress={() => {
                    const way = shown.other
                    close()
                    way?.onPress()
                  }}
                />
              )}
              {shown.onRetry === undefined ? null : (
                <ActionButton
                  label={t('net.problem.retry')}
                  icon="refresh-cw"
                  tone="primary"
                  onPress={() => {
                    const retry = shown.onRetry
                    close()
                    retry?.()
                  }}
                />
              )}
            </View>
          </View>
        </SheetModal>
      )}
    </ProblemContext.Provider>
  )
}

const styles = StyleSheet.create({
  body: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  text: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  details: { gap: SPACING.md },
  detailsLine: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  detailsLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  detailsText: { fontSize: TYPOGRAPHY.size.sm, fontFamily: 'monospace' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACING.md },
})
