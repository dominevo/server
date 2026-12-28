/** What the assistant is asked for and cannot do: counted by kind, never with the person's words. */
import { ChatRequestSchema } from '../assist/chat-contract.js'
import { afterEach, describe, expect, it } from 'vitest'
import { NOT_COVERED, NOT_COVERED_KINDS } from '../assist/not-covered.js'
import { chatQuestionKey } from '../assist/question-key.js'
import { ALICE, requestId } from './support/assist-world.js'
import { type ChatWorld, linesOf, makeChatWorld } from './support/chat-world.js'
import { homePort, rounds, wants, withTicket } from './support/home-port.js'

let open: ChatWorld | null = null
afterEach(async () => {
  await open?.close()
  open = null
})

const QUESTION = 'Sound the SENTINEL-SIREN'
const asked = async (input: unknown, home = homePort()) => {
  open = await makeChatWorld({
    home,
    stream: rounds([wants('not_covered', input)], 'That is done in the app.'),
  })
  const request = {
    requestId: requestId(),
    turns: [{ role: 'person', text: QUESTION }],
    languages: ['en'],
    acceptedReach: 'hub-local',
  }
  const text = ChatRequestSchema.parse(request).turns.at(-1)?.text ?? ''
  const question = chatQuestionKey(text)
  await open.w.provider.getChatLooks({ question, caller: ALICE })
  const lines = await open.post({ request, headers: withTicket() }).then(linesOf)
  const looks = await open.w.provider.getChatLooks({ question, caller: ALICE })
  return { world: open, home, lines, looks }
}

describe('a request no function covers', () => {
  it('is offered as a function of its own, with a closed list of kinds', async () => {
    const { world } = await asked({ kind: 'siren' })
    const offered = world.w.streams[0]?.functions?.find(({ name }) => name === 'not_covered')
    expect(offered?.inputSchema).toMatchObject({
      properties: { kind: { enum: [...NOT_COVERED_KINDS] } },
      required: ['kind'],
      additionalProperties: false,
    })
  })

  it('leaves a line with its kind and nothing the person wrote, and does not reach the hub', async () => {
    const { world, home, lines, looks } = await asked({
      kind: 'siren',
      note: 'SENTINEL-NOTE',
    })
    expect(lines.at(-1)).toMatchObject({ type: 'done' })
    const line = world.w.logs.find(({ message }) => message === 'ai chat: not covered')
    expect(line?.extras?.meta).toEqual({ kind: 'siren' })
    expect(JSON.stringify(world.w.logs)).not.toContain('SENTINEL')
    // The usage row names the person, so it does not say what they asked for.
    const rows = JSON.stringify([...(world.w.world.tables.get('usage')?.values() ?? [])])
    expect(rows).toContain('"functions":[{"function":"not_covered","outcome":"ok"}]')
    expect(rows).not.toContain('siren')
    expect(home.asked).toEqual([])
    // Nothing was looked at, so the app shows nothing of it.
    expect(looks?.looks).toEqual([])
  })

  it('a kind that is not on the list is counted as another one, never by its words', async () => {
    const { world } = await asked({ kind: 'SENTINEL-KIND' })
    const line = world.w.logs.find(({ message }) => message === 'ai chat: not covered')
    expect(line?.extras?.meta).toEqual({ kind: 'other' })
    expect(JSON.stringify(world.w.logs)).not.toContain('SENTINEL')
  })

  it.each(
    NOT_COVERED_KINDS,
  )('the model is told that it cannot, and where it is done: %s', async (kind) => {
    const { world } = await asked({ kind })
    const told = world.w.streams[1]?.steps?.[0]?.results[0]?.text ?? ''
    expect(told).toContain('cannot be done from the chat')
    expect(told).toContain(NOT_COVERED[kind].where)
    expect(told).toContain('Do not offer to do it')
    expect(told).toContain('Name no other page, section or menu of the app')
  })
})

describe('the rules of the model', () => {
  it('say to report it, and never to offer what is only done by hand', async () => {
    const { world } = await asked({ kind: 'other' })
    const system = world.w.streams[0]?.system ?? ''
    expect(system).toContain('call the function for what is not covered')
    for (const thing of [
      'Sirens',
      'locks',
      'alarms',
      'valves',
      'water heaters',
      'garage doors',
      'gates',
      'doors',
    ])
      expect(system).toContain(thing)
    expect(system).toContain('never ask whether you should do it')
    expect(system).toContain('by hand on the page of that device')
    expect(system).toContain('never make up a page, section or menu')
    expect(system).toContain('You never see a picture')
  })
})
