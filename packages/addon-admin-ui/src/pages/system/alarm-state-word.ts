/**
 * The state word of one opening, as the alarm's sensor table shows it. The hub sends the raw word
 * (`locked`, `door-open`, `closed`); the capability vocabulary already names every lock and cover
 * state, and a contact's two words are a cover's. A word nobody named stays as it came.
 */
import type { UiTextFn } from '@dominevo/ui-library'
import { vocabularyValueLabel } from '../../components/device/customize/vocabulary-field-label'

const NAMED_BY = ['lock-control', 'cover'] as const

export function alarmStateWord(word: string, language: string, text: UiTextFn): string {
  for (const cap of NAMED_BY) {
    const label = vocabularyValueLabel(cap, 'state', word, language)
    if (label !== word) return label
  }
  if (word === 'on') return text('system.alarmSensorTable.wordOn', 'On')
  if (word === 'off') return text('system.alarmSensorTable.wordOff', 'Off')
  return word
}
