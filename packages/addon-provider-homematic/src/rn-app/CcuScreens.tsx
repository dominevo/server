/**
 * CcuScreens — the two frames every screen of the app sits in. `SectionRoot` is a section's root: the kit
 * toolbar pinned above the content (a refresh behind `⋯`, the section's own actions). `PushedFrame` is a
 * screen opened from a section (a room, the pairing flow): the toolbar with Back, a scrolling body, and
 * while it is mounted the section selector is hidden and the host Back pops it before it leaves the app.
 */
import React, { createContext, useContext } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import {
  ScreenToolbar,
  useAppSectionsHidden,
  useHostBack,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { SCREEN_GUTTER, SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'
import { BottomInsetSpacer } from './bottom-inset.js'

/** The app-level reload, set by the root: every section toolbar offers it behind `⋯`. */
export const CcuRefreshContext = createContext<(() => void) | null>(null)

export interface SectionRootProps {
  readonly title: string
  readonly subtitle?: string
  /** The section's own actions (a create `+`); the refresh action is added here. */
  readonly actions?: readonly KitHeaderAction[]
  /** A reload of the section's own reads, run with the app-level one. */
  readonly reload?: () => void
  /** `false`: the content is a list that scrolls itself (the kit's `DataList`), so no page scroll wraps it. */
  readonly scroll?: boolean
  readonly children: React.ReactNode
}

export function SectionRoot({
  title,
  subtitle,
  actions = [],
  reload,
  scroll = true,
  children,
}: SectionRootProps): React.JSX.Element {
  const t = useCcuT()
  const refresh = useContext(CcuRefreshContext)
  const all: readonly KitHeaderAction[] =
    refresh === null
      ? actions
      : [
          {
            id: 'refresh',
            icon: 'refresh',
            label: t('app.refresh'),
            onPress: () => {
              refresh()
              reload?.()
            },
            overflow: true,
          },
          ...actions,
        ]
  return (
    <View style={styles.root}>
      <ScreenToolbar
        title={title}
        {...(subtitle === undefined ? {} : { subtitle })}
        actions={all}
      />
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.content}
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
        >
          {children}
          <BottomInsetSpacer />
        </ScrollView>
      ) : (
        <View style={styles.list}>{children}</View>
      )}
    </View>
  )
}

export interface PushedFrameProps {
  readonly title: string
  readonly subtitle?: string
  readonly onBack: () => void
  /** Row actions of the screen, all behind the toolbar's `⋯`. */
  readonly actions?: readonly KitHeaderAction[]
  readonly testID: string
  readonly children: React.ReactNode
}

export function PushedFrame({
  title,
  subtitle,
  onBack,
  actions = [],
  testID,
  children,
}: PushedFrameProps): React.JSX.Element {
  useAppSectionsHidden(true)
  useHostBack(() => {
    onBack()
    return true
  })
  return (
    <View style={styles.root} testID={testID}>
      <ScreenToolbar
        title={title}
        {...(subtitle === undefined ? {} : { subtitle })}
        onBack={onBack}
        actions={actions.map((action) => ({ ...action, overflow: true }))}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.stack}>{children}</View>
      </ScrollView>
    </View>
  )
}

export const screenStyles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
})

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  list: { flex: 1 },
  stack: { gap: SPACING['2xl'] },
})
