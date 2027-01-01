import type { NotificationRaiseInput, NotificationRaiseResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import { createMoveEndedTeller } from '../move-ended.js'

const MOVE = {
  moveId: 'mv_1',
  userId: 'admin',
  itemId: 'folder:s:ab12',
  title: 'Sample series',
  outcome: 'done' as const,
}

function teller(results: readonly NotificationRaiseResult[], subject = true) {
  const raised: NotificationRaiseInput[] = []
  const tell = createMoveEndedTeller({
    door: {
      getSupport: {
        query: async () => (subject ? { subject: true, content: true } : undefined),
      },
      raise: {
        mutate: async (input) => {
          raised.push(input)
          return { results: [...results] }
        },
      },
    },
    language: () => 'it',
    logger: recordingLogger(),
  })
  return { raised, tell }
}

const queued = { recipient: 0, status: 'queued' as const, deliveryId: 'd1' }

describe('the notification of an ended move', () => {
  it('goes to the person’s own phones and opens the title’s Folder page', async () => {
    const { raised, tell } = teller([queued])
    expect(await tell(MOVE)).toBe('done')
    expect(raised).toEqual([
      expect.objectContaining({
        occurrenceKey: 'media-move:mv_1',
        recipients: [{ kind: 'user', userId: 'admin' }],
        title: 'Sample series',
        body: 'I file sono nella nuova cartella.',
        open: { app: 'media', target: 'folder:folder:s:ab12' },
        subject: { ids: ['folder:s:ab12'] },
      }),
    ])
  })

  it('is over with no destination, and owed while the door cannot take it', async () => {
    const none = teller([{ recipient: 0, status: 'refused', reason: 'no-target' }])
    expect(await none.tell(MOVE)).toBe('done')
    const limited = teller([{ recipient: 0, status: 'refused', reason: 'rate-limited' }])
    expect(await limited.tell(MOVE)).toBe('later')
    const old = teller([queued], false)
    expect(await old.tell(MOVE)).toBe('later')
    expect(old.raised).toEqual([])
  })
})
