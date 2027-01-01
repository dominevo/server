/**
 * When the chosen tile is shown: always, by day or at night, with the web's meaning (the hub judges
 * the condition for who looks; not known is shown). Only an administrator changes it, as on the web.
 * A condition made on the web page that is none of the three is said to be there and kept as it is.
 */
import { widgetConditionProblem } from '@dominevo/types/client'
import { useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Text } from 'react-native'
import { visibilityDraftOf, withVisibility } from '../../dashboards/edit/visibility-draft'
import { SegmentedControl } from '../kit-parts'
import { useWords } from '../words'
import { EditSheet } from './EditSheet'
import type { TileSheetProps } from './tile-sheets'
import { WHEN_CHOICES, type WhenChoice, whenChoiceOf, whenOfChoice } from './when-choice'

export function TileWhenSheet({ widget, edit, onClose }: TileSheetProps): ReactElement {
  const { colors, typography } = useKitTheme()
  const text = useWords()
  const isAdmin = useKitIsAdmin()
  const stored = widget.visible?.when
  const sound = stored === undefined || widgetConditionProblem(stored) === null
  const was = sound ? whenChoiceOf(stored) : null
  const [choice, setChoice] = useState<WhenChoice | null>(was)
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.md }
  const title = text('dashboardsApp.when.title')
  if (was === null || choice === null || !isAdmin) {
    // Nothing to choose: the sheet only closes, and the condition stays as it was read.
    return (
      <EditSheet title={title} testID="when-sheet" onClose={onClose}>
        <Text testID="when-kept" style={quiet}>
          {text(was === null ? 'dashboardsApp.when.other' : 'dashboardsApp.when.adminOnly')}
        </Text>
      </EditSheet>
    )
  }
  const done = (): void => {
    if (choice !== was) {
      const draft = { ...visibilityDraftOf(widget.visible), when: whenOfChoice(choice) }
      edit({
        type: 'configure',
        widgetId: widget.id,
        config: widget.config,
        // All the options, not a patch: what this sheet does not touch goes back as it was read.
        options: {
          look: widget.look,
          tap: widget.tap,
          visible: withVisibility(widget.visible, draft),
        },
      })
    }
    onClose()
  }
  return (
    <EditSheet
      title={title}
      testID="when-sheet"
      onClose={onClose}
      done={{ label: text('dashboardsApp.edit.done'), onPress: done }}
    >
      <SegmentedControl<WhenChoice>
        options={WHEN_CHOICES.map((value) => ({
          value,
          id: value,
          label: text(`dashboardsApp.when.${value}`),
        }))}
        value={choice}
        onChange={setChoice}
      />
      <Text style={quiet}>{text(`dashboardsApp.when.${choice}Note`)}</Text>
    </EditSheet>
  )
}
