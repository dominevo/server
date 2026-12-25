/**
 * The addon example of docs/architecture/notifications.md, run (planning#1607): the page holds the
 * code between the two marks word for word, and that code is what is called here.
 *
 * Disarm: change a word of the example here or on the page -> red; send a field `raise` refuses ->
 * red.
 */
import type { NotificationRaiseInput, NotificationRaiseOutput } from '@dominevo/types'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ASK_ADDON, closeAskServers, makeAskWorld, stamped } from './support/ask-world.js'

afterEach(closeAskServers)

interface NotificationApi {
  readonly notificationSend: {
    readonly raise: {
      mutate(input: NotificationRaiseInput): Promise<NotificationRaiseOutput>
    }
  }
}

// docs:start
async function tellWhatIsOpen(api: NotificationApi, userId: string, day: string) {
  const { results } = await api.notificationSend.raise.mutate({
    occurrenceKey: `open:${day}`,
    recipients: [{ kind: 'user', userId }],
    title: 'Still open',
    body: '',
    blocks: [
      {
        kind: 'list',
        noun: 'openings',
        sections: [
          {
            title: 'Doors',
            rows: [
              { title: 'Front door', value: '21:40', tone: 'danger' },
              { title: 'Back door', detail: 'Open since this morning', value: '09:15' },
            ],
          },
          { title: 'Windows', rows: [{ title: 'Attic', value: '18:02', tone: 'warning' }] },
        ],
      },
    ],
  })
  // `failed` was not stored: raise the same key again later. `refused` says why and is final.
  return results.filter((result) => result.status === 'failed').length === 0
}
// docs:end

const between = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from)
  if (start < 0) throw new Error(`no "${from}"`)
  return text.slice(start + from.length, text.indexOf(to, start + from.length)).trim()
}

describe('the addon example of the notification API reference', () => {
  it('is on the page word for word', () => {
    const own = readFileSync(resolve(import.meta.dirname, 'raise-example.spec.ts'), 'utf8')
    const page = readFileSync(
      resolve(import.meta.dirname, '../../../../../docs/architecture/notifications.md'),
      'utf8',
    )
    const reference = page.slice(page.indexOf('## The notification API'))
    expect(between(reference, '```ts\n', '\n```')).toBe(
      between(own, '\n// docs:start\n', '\n// docs:end\n'),
    )
  })

  it('reaches both phones of the person, drawn, with the text and the closed lines', async () => {
    const world = makeAskWorld()
    const api: NotificationApi = {
      notificationSend: {
        raise: { mutate: (input) => world.provider.raise(stamped(input, ASK_ADDON)) },
      },
    }
    expect(await tellWhatIsOpen(api, 'ann', '2027-01-04')).toBe(true)
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(world.sends).toHaveLength(2)
    const sent = world.sends[0]?.notification
    expect(sent?.content).toMatch(/^content\/dlv_/)
    expect(sent?.body).toContain('Back door')
    expect(sent?.closed?.title).toBe('Still open \u00B7 3 openings')
    expect(sent?.closed?.body.split('\n')).toHaveLength(3)
  })
})
