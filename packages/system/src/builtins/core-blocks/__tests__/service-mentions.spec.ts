/** What the stores of automations, schedulers and actions say of the services they name. */
import {
  ActionInputSchema,
  AutomationRecipeSchema,
  codeFingerprint,
  CoreBlockSourceSchema,
  generateAutomationBlock,
  type ServiceIsLeaf,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { listServiceMentions, type ServiceMentionSources } from '../service-mentions.js'
import { recordingLogger } from './fixtures.js'

const at = (item: string): ServiceIsLeaf => ({
  kind: 'service-is',
  ref: { service: 'tides', item, value: 'level' },
  operator: 'gt',
  value: 2,
})
const press = {
  kind: 'command',
  target: { kind: 'devices', ids: [1] },
  actionId: 'button.press',
}
const codeOf = (when: ServiceIsLeaf): string =>
  generateAutomationBlock({
    name: 'Tide',
    recipe: AutomationRecipeSchema.parse({ when, actions: [press] }),
  })
const { steps } = ActionInputSchema.parse({ name: 'x', steps: [{ ...press, if: at('north') }] })

/** A block as the editor saves it: nobody touched the generated code. */
const asSaved = (id: string, name: string, code: string) => ({
  id,
  name,
  code,
  generatedHash: codeFingerprint(code),
})

function sources(over: Partial<ServiceMentionSources> = {}) {
  const { logger, lines } = recordingLogger()
  return {
    lines,
    from: {
      blocks: () => ({
        blocks: [asSaved('b1', 'Pump', codeOf(at('north')))],
        complete: true,
      }),
      schedulers: async () => [],
      actions: async () => ({ entries: [{ id: 'a1', name: 'Horn', steps }], complete: true }),
      logger,
      ...over,
    },
  }
}

describe('what names a service', () => {
  it('is found in the rules of an automation and in the guard of an action', async () => {
    expect(await listServiceMentions(sources().from, 'tides')).toEqual({
      mentions: [
        { kind: 'automation', id: 'b1', name: 'Pump', item: 'north' },
        { kind: 'action', id: 'a1', name: 'Horn', item: 'north' },
      ],
      unread: [],
    })
  })

  it('is not known whole while a store leaves rows out', async () => {
    const { from } = sources({
      blocks: () => ({ blocks: [], complete: false }),
      actions: async () => ({ entries: [], complete: false }),
    })
    expect((await listServiceMentions(from, 'tides')).unread).toEqual(['automation', 'action'])
  })

  it('a store that fails costs its own kind alone, and the log says so', async () => {
    const { from, lines } = sources({
      schedulers: async () => {
        throw new Error('database is locked')
      },
    })
    const { mentions, unread } = await listServiceMentions(from, 'tides')
    expect(mentions).toHaveLength(2)
    expect(unread).toEqual(['scheduler'])
    expect(lines.some(({ message }) => message.includes('could not be read'))).toBe(true)
  })

  it('what a broken recipe or code of somebody’s own hand reads is not known', async () => {
    const code = codeOf(at('north'))
    const broken = code.replaceAll('"service-is"', '"no-such-kind"')
    expect(broken).not.toBe(code)
    const unreadOf = async (text: string) => {
      const block = { ...asSaved('b', 'B', code), code: text }
      const blocks = () => ({ blocks: [block], complete: true })
      return (await listServiceMentions(sources({ blocks }).from, 'tides')).unread
    }
    expect(await unreadOf(broken)).toEqual(['automation'])
    expect(await unreadOf('export default () => {}')).toEqual(['automation'])
    expect(await unreadOf(`${code}\n// and by hand`)).toEqual(['automation'])
    expect(await unreadOf(code)).toEqual([])
  })

  it('a composition has no code, and leaves nothing unread', async () => {
    const source = CoreBlockSourceSchema.parse({
      kind: 'composition',
      composition: {
        target: { kind: 'existing', device: { addonId: 'pumps', stableId: 'p1' } },
        features: [],
      },
    })
    const blocks = () => ({ blocks: [{ id: 'c', name: 'C', code: '', source }], complete: true })
    const { mentions, unread } = await listServiceMentions(sources({ blocks }).from, 'moon')
    expect({ mentions, unread }).toEqual({ mentions: [], unread: [] })
  })
})
