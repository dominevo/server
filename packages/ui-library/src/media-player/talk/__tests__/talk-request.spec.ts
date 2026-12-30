/** What the page makes of the answer of the talk plane. */
import { expect, it } from 'vitest'
import { talkSessionAnswerOf } from '../talk-request'

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status })

it.each([
  [json({ sid: 'abc', codec: 'g711ulaw' }, 201), { ok: true, sid: 'abc' }],
  [
    json({ reason: 'busy', retryAfterS: 12 }, 409),
    { ok: false, status: 409, reason: 'busy', retryAfterS: 12 },
  ],
  [
    new Response(null, { status: 401 }),
    { ok: false, status: 401, reason: null, retryAfterS: null },
  ],
  // A proxy that answers for the hub.
  [new Response('<html>'), { ok: false, status: 200, reason: null, retryAfterS: null }],
])('reads an answer %#', async (response, answer) => {
  expect(await talkSessionAnswerOf(response)).toEqual(answer)
})
