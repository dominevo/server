/** The words for a device that does not answer (D1311), in every language the alarm speaks. */
import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../../text-catalog.js'
import type { NcAlarmSilentDevice } from '../alarm-not-answering.js'
import { withNotAnswering } from '../alarm-not-answering-text.js'

const NOW = Date.UTC(2026, 0, 14, 20, 0)
const AT = Date.UTC(2026, 0, 14, 18, 10)
const DAY = 86_400_000

function silent(patch: Partial<NcAlarmSilentDevice> = {}): NcAlarmSilentDevice {
  return {
    deviceId: 7,
    name: 'Front lock',
    state: 'locked',
    lastSeenAt: AT,
    cap: 'lock-control',
    ...patch,
  }
}

function say(
  language: 'en' | 'it',
  devices: readonly NcAlarmSilentDevice[],
  kind: 'alarm-armed' | 'alarm-arm-refused' = 'alarm-armed',
): string {
  return withNotAnswering({
    texts: new NcTextCatalog({ language }),
    body: 'BODY',
    kind,
    devices,
    atMs: NOW,
    timeZone: 'UTC',
  })
}

describe('what does not answer, in the text of an arm', () => {
  it('comes before what is active, with the last state and its time', () => {
    expect(say('en', [silent()])).toBe(
      'Not answering:\n• Front lock — last seen locked at 06:10 PM\nBODY',
    )
    expect(say('it', [silent()])).toBe(
      'Non rispondono:\n• Front lock — ultimo stato: bloccato, ore 18:10\nBODY',
    )
  })

  it('comes after what is open, and after its Arm anyway, in a refusal', () => {
    expect(say('en', [silent()], 'alarm-arm-refused')).toBe(
      'BODY\nNot answering:\n• Front lock — last seen locked at 06:10 PM',
    )
  })

  it('names the day when it is not today', () => {
    expect(say('en', [silent({ lastSeenAt: AT - DAY })])).toContain(
      'last seen locked yesterday at 06:10 PM',
    )
    expect(say('en', [silent({ lastSeenAt: AT - 20 * DAY })])).toContain(
      'last seen locked on 25 December at 06:10 PM',
    )
    expect(say('it', [silent({ lastSeenAt: AT - DAY })])).toContain(
      'ultimo stato: bloccato, ieri ore 18:10',
    )
  })

  it('without a known time says no time', () => {
    const contact = silent({ state: 'closed', cap: 'contact', lastSeenAt: null })
    expect(say('en', [contact])).toBe('Not answering:\n• Front lock — last seen closed\nBODY')
    expect(say('it', [contact])).toBe('Non rispondono:\n• Front lock — ultimo stato: chiuso\nBODY')
  })

  it('without a known state says only that', () => {
    expect(say('en', [silent({ state: null })])).toContain('• Front lock — last state not known')
    expect(say('it', [silent({ state: null })])).toContain('• Front lock — ultimo stato non noto')
  })

  it('a message with none of them is left as it is', () => {
    expect(say('en', [])).toBe('BODY')
  })
})
