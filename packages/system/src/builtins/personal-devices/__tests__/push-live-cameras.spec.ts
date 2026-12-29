/**
 * Two live views on one push (D1321): each names its camera in the `live` list, the first entry
 * keeps today's form, and the second is the first content the budget gives up.
 */
import { describe, expect, it } from 'vitest'
import {
  type CanonicalNotification,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
  shrinkingSteps,
} from '../push/push-payload.js'
import { openEnvelope, phoneKey } from './push-test-support.js'

const REF = 'dlv_example'
const FIRST = { mediaType: 'live-grant' as const, url: `live/${REF}`, name: 'Front camera' }
const SECOND = { mediaType: 'live-grant' as const, url: `live/${REF}/2`, name: 'Side camera' }
const CONTROLS = { mediaType: 'controls-grant' as const, url: `controls/${REF}#v1` }
const picture = (id: string) => ({ mediaType: 'image' as const, artifactId: id })

function notification(
  attachments: CanonicalNotification['attachments'],
  body = 'The door opened',
): CanonicalNotification {
  return { body, format: 'text', priority: 3, attachments }
}

describe('two live views on one push', () => {
  it('travel as two entries, the first as it always was, and a list naming them in order', () => {
    const [full] = shrinkingSteps(
      notification([picture('a1'), picture('a2'), FIRST, SECOND, CONTROLS]),
    )
    expect(full?.plain.att).toEqual([
      'IMAGE:artifact:a1',
      'IMAGE:artifact:a2',
      `LIVE_GRANT:live/${REF}`,
      `LIVE_GRANT:live/${REF}/2`,
      `CONTROLS_GRANT:controls/${REF}#v1`,
    ])
    expect(full?.plain.live).toEqual([{ name: 'Front camera' }, { name: 'Side camera' }])
  })

  it('give up the second one before any picture, and the list follows', () => {
    const steps = shrinkingSteps(notification([picture('a1'), picture('a2'), FIRST, SECOND]))
    const names = steps.map((s) => s.name)
    expect(names.slice(0, 4)).toEqual(['full', 'no-second-live', 'media-kept-1', 'media-kept-0'])
    expect(steps[1]?.dropped).toEqual(["second camera's live view"])
    expect(steps[1]?.plain.att).toEqual([
      'IMAGE:artifact:a1',
      'IMAGE:artifact:a2',
      `LIVE_GRANT:live/${REF}`,
    ])
    for (const step of steps.slice(1)) {
      expect(step.plain.att ?? []).not.toContain(`LIVE_GRANT:live/${REF}/2`)
    }
    expect(steps[2]?.plain.live).toEqual([{ name: 'Front camera' }])
    expect(steps.find((s) => s.name === 'no-attachments')?.plain).not.toHaveProperty('live')
  })

  it('leave a push with one unnamed live view exactly as it was', () => {
    const { name: _name, ...unnamed } = FIRST
    const steps = shrinkingSteps(notification([picture('a1'), unnamed]))
    expect(steps.map((s) => s.name)).not.toContain('no-second-live')
    for (const step of steps) expect(step.plain).not.toHaveProperty('live')
  })

  it('fit the relay budget, all pictures kept, by giving up the second alone', async () => {
    const key = phoneKey()
    const pictures = Array.from({ length: 6 }, (_, i) =>
      picture(`art-${String(i)}`.padEnd(24, 'x')),
    )
    for (let size = 1_000; size < 3_000; size += 10) {
      const built = await buildRelayPush({
        notification: notification([...pictures, FIRST, SECOND], 'b'.repeat(size)),
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp',
        threadId: 'device-7',
      })
      expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
        RELAY_PAYLOAD_BUDGET_BYTES,
      )
      if (built.step.name !== 'no-second-live') continue
      expect(built).toMatchObject({ trimmed: true, cutMedia: [] })
      expect(openEnvelope(built.payload.e, key.privateKey)).toMatchObject({
        live: [{ name: 'Front camera' }],
      })
      return
    }
    throw new Error('no size reached the step')
  })
})
