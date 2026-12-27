/** The state words of the alarm's sensor table, in the operator's language. */
import { beforeEach, describe, expect, it } from 'vitest'
import { installVocabCatalog } from '../../../test-setup/vocab-catalog'
import { alarmStateWord } from '../alarm-state-word'

const text = (key: string): string => `[${key}]`

beforeEach(() => {
  installVocabCatalog('it')
})

describe('alarmStateWord', () => {
  it.each([
    ['locked', 'Locked', 'Chiusa a chiave'],
    ['unlocked', 'Unlocked', 'Sbloccata'],
    ['locking', 'Locking', 'In chiusura'],
    ['unlocking', 'Unlocking', 'In apertura'],
    ['jammed', 'Jammed', 'Inceppata'],
    ['door-open', 'Door open', 'Porta aperta'],
    ['open', 'Open', 'Aperto'],
    ['closed', 'Closed', 'Chiuso'],
    ['opening', 'Opening', 'In apertura'],
    ['closing', 'Closing', 'In chiusura'],
    ['stopped', 'Stopped', 'Fermo'],
  ])('%s', (word, en, it) => {
    expect(alarmStateWord(word, 'en', text)).toBe(en)
    expect(alarmStateWord(word, 'it-IT', text)).toBe(it)
  })

  it('a switch has words of the page', () => {
    expect(alarmStateWord('on', 'it', text)).toBe('[system.alarmSensorTable.wordOn]')
    expect(alarmStateWord('off', 'it', text)).toBe('[system.alarmSensorTable.wordOff]')
  })

  it('a word nobody declared stays as it came', () => {
    expect(alarmStateWord('ajar', 'it', text)).toBe('ajar')
  })
})
