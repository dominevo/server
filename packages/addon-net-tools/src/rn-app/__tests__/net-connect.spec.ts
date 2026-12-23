import { describe, expect, it } from 'vitest'
import {
  NEW_CONNECT_DRAFT,
  accessReady,
  addressReady,
  connectHostDraft,
  connectIdentityDraft,
  connectName,
  reachOutcome,
  sameHostKey,
  signInOutcome,
  type ConnectDraft,
} from '../net-connect.js'
import type { NetConnectionStepRow, NetConnectionTestRow } from '../net-schemas.js'

const KEY = { keyType: 'ssh-ed25519', sha256: 'SHA256:aaaa' }
function step(
  over: Partial<NetConnectionStepRow> & Pick<NetConnectionStepRow, 'step'>,
): NetConnectionStepRow {
  return { outcome: 'ok', reason: null, detail: null, latencyMs: null, hostKey: null, ...over }
}
function test(...steps: readonly NetConnectionStepRow[]): NetConnectionTestRow {
  return { steps }
}
const draft = (over: Partial<ConnectDraft>): ConnectDraft => ({ ...NEW_CONNECT_DRAFT, ...over })

describe('step 1: the address', () => {
  it('only the address is asked; the name falls back to it', () => {
    expect(addressReady(draft({}))).toBe(false)
    expect(addressReady(draft({ address: ' 192.0.2.10 ' }))).toBe(true)
    expect(addressReady(draft({ address: '192.0.2.10', port: '0' }))).toBe(false)
    expect(connectName(draft({ address: ' 192.0.2.10 ' }))).toBe('192.0.2.10')
    expect(connectName(draft({ address: '192.0.2.10', label: ' NAS ' }))).toBe('NAS')
  })
  it('a machine that answers shows the key it presented', () => {
    const out = reachOutcome(
      test(
        step({ step: 'reach' }),
        step({ step: 'host-key', outcome: 'failed', reason: 'host-key-unknown', hostKey: KEY }),
        step({ step: 'sign-in', outcome: 'skipped', reason: 'earlier-step-failed' }),
      ),
    )
    expect(out).toEqual({ kind: 'answers', hostKey: KEY })
  })
  it('a machine that does not answer stays on the step with the reason as detail', () => {
    const out = reachOutcome(
      test(step({ step: 'reach', outcome: 'failed', reason: 'unreachable', detail: 'ETIMEDOUT' })),
    )
    expect(out).toEqual({ kind: 'silent', detail: 'ETIMEDOUT' })
  })
  it('an answer with no key to show cannot be confirmed', () => {
    expect(reachOutcome(test(step({ step: 'reach' })))).toEqual({ kind: 'answers', hostKey: null })
  })
})

describe('step 2: the sign-in', () => {
  it('a new sign-in needs a user name and its secret; a saved one needs a choice', () => {
    expect(accessReady(draft({ username: 'user' }))).toBe(false)
    expect(accessReady(draft({ username: 'user', password: 'x' }))).toBe(true)
    expect(accessReady(draft({ username: 'user', method: 'key', password: 'x' }))).toBe(false)
    expect(accessReady(draft({ username: 'user', method: 'key', privateKey: 'k' }))).toBe(true)
    expect(accessReady(draft({ signIn: 'saved' }))).toBe(false)
    expect(accessReady(draft({ signIn: 'saved', identityId: 'id1' }))).toBe(true)
  })
  it('the sign-in is saved under the machine name, and updated in place on a second try', () => {
    const d = draft({ address: '192.0.2.10', label: 'NAS', username: ' user ', password: 'x' })
    expect(connectIdentityDraft(d, null)).toMatchObject({
      id: null,
      label: 'NAS',
      username: 'user',
      method: 'password',
      password: 'x',
    })
    expect(connectIdentityDraft(d, 'id9').id).toBe('id9')
  })
  it('the machine is created with the terminal on, its port and that sign-in', () => {
    const d = draft({ address: '192.0.2.10', port: '2222', system: 'linux' })
    expect(connectHostDraft(d, 'id9')).toMatchObject({
      label: '192.0.2.10',
      address: '192.0.2.10',
      port: '2222',
      system: 'linux',
      identityId: 'id9',
      ssh: true,
    })
  })
})

describe('step 3: the confirmation', () => {
  it('only the key that was shown may be confirmed', () => {
    expect(sameHostKey(KEY, { ...KEY })).toBe(true)
    expect(sameHostKey(KEY, { ...KEY, sha256: 'SHA256:bbbb' })).toBe(false)
    expect(sameHostKey(KEY, null)).toBe(false)
  })
  it('after the tap the test says whether the sign-in was accepted', () => {
    expect(
      signInOutcome(
        test(step({ step: 'reach' }), step({ step: 'host-key' }), step({ step: 'sign-in' })),
      ),
    ).toEqual({ kind: 'ready' })
    expect(
      signInOutcome(
        test(
          step({ step: 'reach' }),
          step({ step: 'host-key' }),
          step({ step: 'sign-in', outcome: 'failed', reason: 'sign-in-failed', detail: 'auth' }),
        ),
      ),
    ).toEqual({ kind: 'refused', detail: 'auth' })
  })
  it('a changed key is its own outcome, and anything else is a failure with its reason', () => {
    expect(
      signInOutcome(
        test(
          step({ step: 'reach' }),
          step({ step: 'host-key', outcome: 'failed', reason: 'host-key-changed', hostKey: KEY }),
        ),
      ),
    ).toEqual({ kind: 'key-changed' })
    expect(
      signInOutcome(test(step({ step: 'reach', outcome: 'failed', reason: 'unreachable' }))),
    ).toEqual({ kind: 'failed', reason: 'unreachable', detail: null })
  })
})
