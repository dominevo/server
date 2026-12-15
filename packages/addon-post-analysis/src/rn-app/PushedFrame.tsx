/**
 * PushedFrame — the full screen every rule editor is: the kit's `ScreenToolbar` with Back (and, for a rule
 * the caller manages, Duplicate / Delete behind `⋯`), a scrolling body of `Section` rows, and a pinned
 * footer for the Save bar. While mounted it hides the section selector and answers the host Back, so Back
 * pops this screen before it leaves the app.
 *
 * The rule-level chrome (the toolbar overflow and the "Notify me on <target>" switches) comes from
 * `EditorChromeContext`, provided by the host that opened the editor; a screen outside it has neither.
 */
import React, { createContext, useContext } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  ScreenToolbar,
  Section,
  ToggleRow,
  useAppSectionsHidden,
  useHostBack,
  useKitTheme,
  type KitHeaderAction,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import type { NotifyTarget } from './rule-editor-access.js'
import { SCREEN_GUTTER, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export interface EditorChrome {
  /** Duplicate / Delete, already wired to the shared row actions; empty for a new or read-only rule. */
  readonly actions: readonly KitHeaderAction[]
  readonly notify: readonly (NotifyTarget & { readonly name: string })[]
  readonly onNotify: (targetId: string, enabled: boolean) => void
}

export const EditorChromeContext = createContext<EditorChrome | null>(null)

export function PushedFrame({
  title,
  subtitle,
  onClose,
  onBack,
  testID,
  footer,
  header,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  /** A page inside the editor: Back returns there instead of closing. */
  readonly onBack?: () => void
  readonly testID: string
  /** Pinned under the scrolling body, so a Save bar is always reachable. */
  readonly footer?: React.ReactNode
  /** Pinned between the toolbar and the scrolling body — a tab strip. */
  readonly header?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const t = useNcT()
  const chrome = useContext(EditorChromeContext)
  const { colors } = useKitTheme()
  const back = onBack ?? onClose
  useAppSectionsHidden(true)
  useHostBack(() => {
    back()
    return true
  })
  const actions = chrome?.actions.map((a) => ({ ...a, overflow: true })) ?? []

  return (
    <View style={styles.root} testID={testID}>
      <ScreenToolbar
        title={title}
        {...(subtitle === undefined ? {} : { subtitle })}
        onBack={back}
        actions={actions}
      />
      {header}
      <KitScreenScroll contentContainerStyle={styles.content}>
        <View style={styles.stack}>
          {chrome === null || chrome.notify.length === 0 ? null : (
            <Section title={t('app.rules.editor.yourNotifiers')}>
              {chrome.notify.map((target, index) => (
                <ToggleRow
                  key={target.targetId}
                  label={t('app.rules.notifyMeOn', { target: target.name })}
                  value={target.enabled}
                  last={index === chrome.notify.length - 1}
                  onValueChange={(next) => chrome.onNotify(target.targetId, next)}
                />
              ))}
            </Section>
          )}
          {children}
        </View>
      </KitScreenScroll>
      {footer === undefined ? null : (
        <View
          style={[
            styles.footer,
            {
              borderTopColor: colors.border,
              backgroundColor: colors.background,
            },
          ]}
        >
          {footer}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: SCREEN_GUTTER },
  stack: { gap: SPACING['2xl'] },
  footer: { padding: SCREEN_GUTTER, borderTopWidth: 1 },
})
