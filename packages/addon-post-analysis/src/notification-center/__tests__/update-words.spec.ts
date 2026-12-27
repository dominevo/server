/**
 * An update that is available and one that was installed read apart, in the title and in every row
 * (planning#1678), in both languages, drawn and in plain words.
 */
import { scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NcTextCatalog } from '../text-catalog.js'
import { type NcUpdateFact, updateBlocks, updatesText } from '../update-list.js'
import { updateTitleOf } from '../update-title.js'
import { MINUTE, RolloutWorld, SERVER, UPDATE_KINDS } from './support/update-rollout-world.js'

const it_ = new NcTextCatalog({ language: 'it' })
const en = new NcTextCatalog({ language: 'en' })

const fact = (over: Partial<NcUpdateFact>): NcUpdateFact => ({
  nodeId: 'hub',
  nodeName: 'Main',
  part: 'addon',
  packageName: '@example/addon-cameras',
  displayName: 'Cameras',
  fromVersion: '0.1.3',
  toVersion: '0.1.4',
  outcome: 'available',
  ...over,
})
const server = (nodeId: string, nodeName: string, outcome: NcUpdateFact['outcome']): NcUpdateFact =>
  fact({
    nodeId,
    nodeName,
    part: 'server',
    packageName: SERVER,
    fromVersion: '0.1.133',
    toVersion: '0.1.134',
    outcome,
  })

function titleOf(texts: NcTextCatalog, facts: readonly NcUpdateFact[]): string {
  const title = updateTitleOf(texts, facts)
  if (title === null) return ''
  return texts.text({
    key: title.titleKey,
    count: title.count,
    vars: { summaryCount: String(title.count), ...title.params },
  })
}

describe('the title of a message about updates', () => {
  const available = [fact({}), server('hub', 'Main', 'available')]
  const installed = [
    server('hub', 'Main', 'installed'),
    server('agent-a', 'Attic', 'installed'),
    server('agent-b', 'Barn', 'installed'),
    server('agent-c', 'Cellar', 'installed'),
  ]

  it('counts what is available', () => {
    expect(titleOf(it_, available)).toBe('2 aggiornamenti disponibili')
    expect(titleOf(it_, [fact({})])).toBe('1 aggiornamento disponibile')
    expect(titleOf(en, available)).toBe('2 updates available')
  })

  it('says what was installed, and where', () => {
    expect(titleOf(it_, installed)).toBe('4 nodi aggiornati alla 0.1.134')
    expect(titleOf(en, installed)).toBe('4 nodes updated to 0.1.134')
    expect(titleOf(it_, [fact({ outcome: 'installed' })])).toBe('1 addon aggiornato')
    expect(titleOf(it_, [fact({ outcome: 'installed' }), ...installed])).toBe(
      '5 aggiornamenti installati',
    )
  })

  it('says both when it has both, and what failed', () => {
    const one = fact({ outcome: 'installed' })
    expect(
      titleOf(
        it_,
        [...available, one].map((row, i) => ({ ...row, packageName: `p${i}` })),
      ),
    ).toBe('2 aggiornamenti disponibili, 1 installato')
    expect(titleOf(en, [fact({}), ...installed])).toBe('1 update available, 4 installed')
    expect(titleOf(it_, [fact({}), server('agent-a', 'Attic', 'failed')])).toBe(
      '1 aggiornamento disponibile, 1 non riuscito',
    )
    expect(titleOf(it_, [server('agent-a', 'Attic', 'failed')])).toBe(
      '1 aggiornamento non riuscito',
    )
  })
})

describe('the rows of a message about updates', () => {
  it('say that the update is available', () => {
    expect(updatesText(it_, [fact({})])).toBe('Main:\n• Cameras 0.1.3 → 0.1.4 — disponibile')
  })

  it('say that it was installed', () => {
    expect(updatesText(it_, [fact({ outcome: 'installed' })])).toBe(
      'Main:\n• Cameras 0.1.3 → 0.1.4 — installato',
    )
  })

  it('stand in two groups when the message has both, each row with its node', () => {
    const facts = [
      server('agent-a', 'Attic', 'installed'),
      fact({}),
      fact({ nodeId: 'agent-b', nodeName: 'Barn' }),
    ]
    expect(updatesText(it_, facts)).toBe(
      [
        'Disponibili:',
        '• Cameras 0.1.3 → 0.1.4 — Main, disponibile',
        '• Cameras 0.1.3 → 0.1.4 — Barn, disponibile',
        'Installati:',
        '• Server Dominevo 0.1.133 → 0.1.134 — Attic, installato',
      ].join('\n'),
    )
    expect(updateBlocks(en, facts)?.[0]?.sections).toEqual([
      {
        title: 'Available',
        count: 2,
        rows: [
          { title: 'Cameras', value: '0.1.3 → 0.1.4', detail: 'Main, available', tone: 'info' },
          { title: 'Cameras', value: '0.1.3 → 0.1.4', detail: 'Barn, available', tone: 'info' },
        ],
      },
      {
        title: 'Installed',
        count: 1,
        rows: [
          {
            title: 'Server',
            value: '0.1.133 → 0.1.134',
            detail: 'Attic, installed',
            tone: 'success',
          },
        ],
      },
    ])
  })

  it('do not print a version nobody knows', () => {
    expect(updatesText(it_, [fact({ part: 'shell', fromVersion: '', toVersion: '0.1.5' })])).toBe(
      'Main:\n• Contenitore → 0.1.5 — disponibile',
    )
  })
})

describe('the scheduled summary', () => {
  const worlds: RolloutWorld[] = []
  afterEach(async () => {
    await Promise.all(worlds.splice(0).map((world) => world.stop()))
    vi.useRealTimers()
  })
  async function start(split: 'rule' | 'section'): Promise<RolloutWorld> {
    const world = await RolloutWorld.start('2026-12-24T10:00:00Z', UPDATE_KINDS, {
      systemEventDelivery: {
        mode: 'summary',
        split,
        schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
      },
    })
    worlds.push(world)
    world.running.set('agent-a', '1.2.499')
    world.available('addon', '@example/addon-cameras', '1.0.1', ['hub'])
    world.available('server', SERVER, '1.2.500', ['agent-a'])
    return world
  }

  it('is titled with what is available', async () => {
    const world = await start('rule')
    await world.pass(61 * MINUTE)
    expect(world.sent.map(({ title }) => title)).toEqual(['2 updates available'])
    expect(world.sent[0]?.body).toContain('1.0.0 → 1.0.1 — available')
  })

  it('split by section says which updates each one is about', async () => {
    const world = await start('section')
    await world.pass(61 * MINUTE)
    expect(world.sent.map(({ title }) => title).toSorted()).toEqual([
      '1 addon update available',
      '1 server update available',
    ])
  })

  it('keeps the title an operator wrote for it', async () => {
    const world = await start('rule')
    await world.word({ 'system.state-summary.title': 'Digest {{summarySection}} {{summaryCount}}' })
    await world.pass(61 * MINUTE)
    expect(world.sent[0]?.title).toMatch(/^Digest .+ 2$/)
  })
})
