/**
 * RowMenu — the `⋯` of a table row in the wide (columns) layout, and the sheet it opens. The phone row draws
 * its own `⋯` from the kit's `DataListRow.menu`; both read the same item list, so the two layouts offer the
 * same actions.
 */
import React from 'react'
import { Pressable } from 'react-native'
import { Icon, MenuRow, useKitTheme } from '@dominevo/viewer-kit'
import { PickerSheet } from './ui/PickerSheet.js'
import { useNcT } from './use-nc-t.js'

export interface RowMenuItem {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly destructive: boolean
  readonly onPress: () => void
}

export function RowMenuButton({
  label,
  onPress,
}: {
  readonly label: string
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress}>
      <Icon name="more" size={20} color={colors.foregroundMuted} />
    </Pressable>
  )
}

export function RowMenuSheet({
  title,
  items,
  onClose,
}: {
  readonly title: string
  readonly items: readonly RowMenuItem[]
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNcT()
  return (
    <PickerSheet title={title} doneLabel={t('app.close')} onClose={onClose}>
      {items.map((item) => (
        <MenuRow
          key={item.id}
          label={item.label}
          icon={item.icon}
          destructive={item.destructive}
          onPress={() => {
            onClose()
            item.onPress()
          }}
        />
      ))}
    </PickerSheet>
  )
}
