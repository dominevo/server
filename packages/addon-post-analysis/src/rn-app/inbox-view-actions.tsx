/**
 * inbox-view-actions — the views of the History as the toolbar's icon actions (planning#1600). The bar has no
 * segmented control and no "chosen" state for an action, so the chosen view is an icon drawn on the primary fill
 * and says so in its spoken name.
 */
import { StyleSheet, View } from 'react-native'
import {
  Icon,
  useKitTheme,
  type KitHeaderAction,
  type KitIconComponent,
} from '@dominevo/viewer-kit'
import type { InboxLayout } from './inbox-layout.js'
import { RADIUS, SPACING } from './nc-tokens.js'
import type { useNcT } from './use-nc-t.js'

const ICONS: Readonly<Record<InboxLayout, string>> = {
  timeline: 'chart-no-axes-gantt',
  compact: 'rows-3',
  expanded: 'gallery-vertical',
}

/** One component per icon, made once: a new one at every render would remount the bar's button. */
function chosenIcon(name: string): KitIconComponent {
  return function ChosenViewIcon({ size }) {
    const { colors } = useKitTheme()
    return (
      <View style={[styles.chosen, { backgroundColor: colors.primary }]} testID="nc-view-chosen">
        <Icon
          name={name}
          {...(typeof size === 'number' ? { size } : {})}
          color={colors.primaryForeground}
        />
      </View>
    )
  }
}
const CHOSEN: Readonly<Record<InboxLayout, KitIconComponent>> = {
  timeline: chosenIcon(ICONS.timeline),
  compact: chosenIcon(ICONS.compact),
  expanded: chosenIcon(ICONS.expanded),
}

export function viewActions(input: {
  readonly layouts: readonly InboxLayout[]
  readonly current: InboxLayout
  readonly t: ReturnType<typeof useNcT>
  readonly onChoose: (layout: InboxLayout) => void
}): readonly KitHeaderAction[] {
  return input.layouts.map((layout) => {
    const label = input.t(`app.inbox.view.${layout}`)
    const chosen = layout === input.current
    return {
      id: `view-${layout}`,
      icon: chosen ? CHOSEN[layout] : ICONS[layout],
      label: chosen ? input.t('app.inbox.view.chosen', { view: label }) : label,
      onPress: () => input.onChoose(layout),
    }
  })
}

const styles = StyleSheet.create({
  /** The fill reaches past the glyph without moving it: the button keeps its size. */
  chosen: {
    padding: SPACING.sm + SPACING.xs,
    margin: -(SPACING.sm + SPACING.xs),
    borderRadius: RADIUS.md,
  },
})
