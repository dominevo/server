/**
 * The frame of every sheet of the editor: a title, what is chosen in it, scrolling when it is taller
 * than the sheet may be, and one button under it. The host's sheet keeps it within its share of the
 * window and holds the questions asked from inside it.
 */
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement, ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { Button } from '../kit-parts'
import { useWords } from '../words'

interface EditSheetProps {
  readonly title: string
  readonly testID: string
  readonly onClose: () => void
  /** The button under what is chosen; absent, the sheet only closes. */
  readonly done?: {
    readonly label: string
    readonly disabled?: boolean
    readonly onPress: () => void
  }
  /** What stays in place over what scrolls: a search, a filter. */
  readonly head?: ReactNode
  readonly children: ReactNode
}

export function EditSheet(props: EditSheetProps): ReactElement {
  const { title, testID, onClose, done, head, children } = props
  const { colors, spacing, radius } = useKitTheme()
  const text = useWords()
  const close = text('dashboardsApp.close')
  return (
    <SheetModal
      visible
      testID={testID}
      onClose={onClose}
      dialogLabel={title}
      backdropLabel={close}
      scrimColor={colors.scrim}
      sheetStyle={{
        backgroundColor: colors.backgroundElevated,
        borderTopLeftRadius: radius.tile ?? radius.xl,
        borderTopRightRadius: radius.tile ?? radius.xl,
        paddingTop: spacing.lg,
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing['2xl'],
      }}
    >
      <SheetHeader title={title} onClose={onClose} closeLabel={close} />
      {head ? <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>{head}</View> : null}
      {/* scroll-inset-ok: the sheet pads its own bottom */}
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: spacing.lg }}>
        {children}
      </ScrollView>
      {done ? (
        <View style={{ paddingTop: spacing.lg }}>
          <Button
            label={done.label}
            kind="primary"
            size="lg"
            disabled={done.disabled === true}
            onPress={done.onPress}
          />
        </View>
      ) : null}
    </SheetModal>
  )
}
