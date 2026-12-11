import { describe, expect, it } from 'vitest'
import type { CcuLink, CcuProgram, ProgramKey } from '../../ccu/ccu-schemas.js'
import {
  automationActions,
  buildAutomationRows,
  canCreateProgram,
  linkKey,
  programKey,
} from '../ccu-automations.js'

const program = (over: Partial<CcuProgram>): CcuProgram => ({
  id: '1',
  name: 'P',
  active: true,
  internal: false,
  lastRunMs: null,
  createdByDominevo: false,
  channels: [],
  ...over,
})
const end = (address: string) => ({ address, name: null, deviceName: null, deviceType: null })
const link = (profile: CcuLink['profile']): CcuLink => ({
  sender: end('A:1'),
  receiver: end('B:1'),
  name: '',
  description: '',
  profile,
})

describe('the Automations rows', () => {
  it('puts the programs and the links in one list with distinct keys', () => {
    const rows = buildAutomationRows([program({ id: '7' }), program({ id: '8' })], [link(null)])
    expect(rows.map((row) => row.kind)).toEqual(['program', 'program', 'link'])
    expect(rows.map((row) => row.key)).toEqual([
      programKey(program({ id: '7' })),
      programKey(program({ id: '8' })),
      linkKey(link(null)),
    ])
    expect(new Set(rows.map((row) => row.key)).size).toBe(3)
  })

  it('keeps every action of the old Programs tab', () => {
    const row = (p: CcuProgram) => buildAutomationRows([p], [])[0]!
    expect(automationActions(row(program({})))).toEqual(['toggle', 'run', 'delete'])
    expect(automationActions(row(program({ createdByDominevo: true })))).toEqual([
      'toggle',
      'run',
      'edit',
      'delete',
    ])
    expect(automationActions(row(program({ internal: true })))).toEqual(['toggle', 'run'])
  })

  it('keeps every action of the old Links tab', () => {
    const row = (l: CcuLink) => buildAutomationRows([], [l])[0]!
    expect(automationActions(row(link({ kind: 'custom' })))).toEqual(['delete'])
    expect(automationActions(row(link(null)))).toEqual(['delete'])
    expect(
      automationActions(
        row(
          link({ kind: 'switch', short: 'toggle', long: 'toggle' } as CcuLink['profile'] & object),
        ),
      ),
    ).toEqual(['edit', 'delete'])
  })

  it('offers a new program only when there is a key to listen to', () => {
    const key: ProgramKey = {
      address: 'A:1',
      name: null,
      deviceAddress: 'A',
      deviceName: null,
      deviceType: 'HmIP-WRC2',
    }
    expect(canCreateProgram([])).toBe(false)
    expect(canCreateProgram([key])).toBe(true)
  })
})
