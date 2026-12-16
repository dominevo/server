/**
 * phone-send — the one-shot sends of the test panel, each turned into the line the page shows. The kit hook's `send`
 * is passed in, so the inputs it receives are what a spec can pin; a throw is an answer, never a crash.
 */
import type { KitSendTestCall, KitSendTestPush } from '@dominevo/viewer-kit'
import {
  testCallInputOf,
  testPushInputOf,
  type TestCallDraft,
  type TestPushDraft,
} from './phone-model.js'
import type { PhoneOutcome } from './phone-outcome.js'

type Translate = (key: string, vars?: Record<string, string | number>) => string

function failure(error: unknown): PhoneOutcome {
  return { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
}

export async function runTestPush(
  send: KitSendTestPush['send'],
  draft: TestPushDraft,
  t: Translate,
): Promise<PhoneOutcome> {
  try {
    const result = await send(testPushInputOf(draft))
    return result.ok
      ? { kind: 'sent', text: t('app.phone.sent') }
      : { kind: 'failed', error: result.error }
  } catch (error: unknown) {
    return failure(error)
  }
}

export async function runTestCall(
  send: KitSendTestCall['send'],
  draft: TestCallDraft,
  t: Translate,
): Promise<PhoneOutcome> {
  try {
    const result = await send(testCallInputOf(draft))
    if (result.status === 'sent') return { kind: 'sent', text: t('app.phone.call.sent') }
    if (result.status === 'scheduled') {
      return { kind: 'sent', text: t('app.phone.call.scheduled', { seconds: draft.delaySeconds }) }
    }
    return { kind: 'failed', error: result.error }
  } catch (error: unknown) {
    return failure(error)
  }
}
