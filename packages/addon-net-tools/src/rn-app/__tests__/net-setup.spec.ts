import { describe, expect, it } from 'vitest'
import {
  identityUsers,
  isHostReady,
  refusalAction,
  removableWithHost,
  setupSteps,
  shouldAutoReconnect,
  terminalRetryToken,
} from '../net-setup.js'
import { ConnectionTestSchema, IdentitySchema } from '../net-schemas.js'
import { hostFixture } from './net-fixtures.js'

const key = { keyType: 'ssh-ed25519', sha256: 'abc' }
function test(steps: readonly Record<string, unknown>[]) {
  return ConnectionTestSchema.parse({
    steps: steps.map((s) => ({ reason: null, detail: null, latencyMs: null, hostKey: null, ...s })),
  })
}
const identity = (id: string) =>
  IdentitySchema.parse({
    id,
    ownerUserId: 'u1',
    label: id,
    username: 'admin',
    method: 'password',
    hasPassword: true,
    hasPrivateKey: false,
    hasPassphrase: false,
  })

describe('setupSteps — which steps a host needs', () => {
  const okTest = test([
    { step: 'reach', outcome: 'ok' },
    { step: 'host-key', outcome: 'ok', hostKey: key },
    { step: 'sign-in', outcome: 'ok' },
  ])
  it('a terminal-only host with a confirmed fingerprint is Ready', () => {
    const steps = setupSteps({
      test: okTest,
      pinned: true,
      hasSignIn: true,
      shareCount: 0,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect(isHostReady(steps)).toBe(true)
  })
  it('an SMB-only host with the Terminal off is Ready without a fingerprint step', () => {
    const steps = setupSteps({
      test: okTest,
      pinned: false,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: false,
      hasSftpShare: false,
    })
    expect(steps.map((s) => s.id)).toEqual(['reach', 'signIn', 'shares'])
    expect(isHostReady(steps)).toBe(true)
  })
  it('a host with nothing to connect to is not Ready and offers Add share', () => {
    const steps = setupSteps({
      test: okTest,
      pinned: false,
      hasSignIn: true,
      shareCount: 0,
      terminalOn: false,
      hasSftpShare: false,
    })
    expect(isHostReady(steps)).toBe(false)
    expect(steps.find((s) => s.id === 'shares')?.action).toBe('add-share')
  })
  it('a terminal host with no shares has no Shares step; with a share it shows as ok', () => {
    const none = setupSteps({
      test: okTest,
      pinned: true,
      hasSignIn: true,
      shareCount: 0,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect(none.map((s) => s.id)).not.toContain('shares')
    const one = setupSteps({
      test: okTest,
      pinned: true,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect(one.find((s) => s.id === 'shares')?.state).toBe('ok')
  })
  it('an sftp share keeps the fingerprint step even with the Terminal off', () => {
    const steps = setupSteps({
      test: okTest,
      pinned: false,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: false,
      hasSftpShare: true,
    })
    expect(steps.map((s) => s.id)).toContain('fingerprint')
    expect(isHostReady(steps)).toBe(false)
  })
})

describe('setupSteps', () => {
  it('a fresh host with the Terminal on: nothing known, the sign-in is to do and there is no Shares step', () => {
    const steps = setupSteps({
      test: null,
      pinned: false,
      hasSignIn: true,
      shareCount: 0,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect(steps.map((s) => [s.id, s.state, s.action])).toEqual([
      ['reach', 'unknown', null],
      ['fingerprint', 'unknown', null],
      ['signIn', 'unknown', null],
    ])
  })
  it('an unconfirmed fingerprint offers Confirm once the host answered with one', () => {
    const t = test([
      { step: 'reach', outcome: 'ok' },
      { step: 'host-key', outcome: 'failed', reason: 'host-key-unknown', hostKey: key },
      { step: 'sign-in', outcome: 'skipped', reason: 'earlier-step-failed' },
    ])
    const [, fp, sign] = setupSteps({
      test: t,
      pinned: false,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect([fp?.state, fp?.action]).toEqual(['todo', 'confirm-fingerprint'])
    expect([sign?.state, sign?.action]).toEqual(['unknown', null])
  })
  it('a changed fingerprint is a hard stop that only leads to the check screen', () => {
    const t = test([
      { step: 'reach', outcome: 'ok' },
      { step: 'host-key', outcome: 'failed', reason: 'host-key-changed', hostKey: key },
    ])
    const [, fp] = setupSteps({
      test: t,
      pinned: true,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect([fp?.state, fp?.action]).toEqual(['failed', 'check-fingerprint'])
  })
  it('a refused sign-in offers Fix sign-in; a host without one offers it too', () => {
    const t = test([
      { step: 'reach', outcome: 'ok' },
      { step: 'host-key', outcome: 'ok' },
      { step: 'sign-in', outcome: 'failed', reason: 'sign-in-failed' },
    ])
    expect(
      setupSteps({
        test: t,
        pinned: true,
        hasSignIn: true,
        shareCount: 1,
        terminalOn: true,
        hasSftpShare: false,
      })[2]?.action,
    ).toBe('fix-sign-in')
    expect(
      setupSteps({
        test: null,
        pinned: true,
        hasSignIn: false,
        shareCount: 1,
        terminalOn: true,
        hasSftpShare: false,
      })[2],
    ).toMatchObject({
      state: 'todo',
      action: 'fix-sign-in',
    })
  })
  it('an unreachable host offers Retry and nothing else moves', () => {
    const t = test([
      { step: 'reach', outcome: 'failed', reason: 'unreachable' },
      { step: 'host-key', outcome: 'skipped', reason: 'earlier-step-failed' },
    ])
    const steps = setupSteps({
      test: t,
      pinned: false,
      hasSignIn: true,
      shareCount: 1,
      terminalOn: true,
      hasSftpShare: false,
    })
    expect(steps[0]).toMatchObject({ state: 'failed', action: 'retry' })
    expect(steps[1]?.action).toBeNull()
  })
  it('ready only when all four are ok', () => {
    const ok = test([
      { step: 'reach', outcome: 'ok' },
      { step: 'host-key', outcome: 'ok' },
      { step: 'sign-in', outcome: 'ok' },
    ])
    expect(
      isHostReady(
        setupSteps({
          test: ok,
          pinned: true,
          hasSignIn: true,
          shareCount: 1,
          terminalOn: true,
          hasSftpShare: false,
        }),
      ),
    ).toBe(true)
    expect(
      isHostReady(
        setupSteps({
          test: ok,
          pinned: true,
          hasSignIn: true,
          shareCount: 0,
          terminalOn: false,
          hasSftpShare: false,
        }),
      ),
    ).toBe(false)
  })
})

describe('refusalAction', () => {
  it.each([
    ['host-key-unknown', 'confirm-fingerprint'],
    ['host-key-changed', 'check-fingerprint'],
    ['sign-in-failed', 'fix-sign-in'],
    ['no-sign-in', 'fix-sign-in'],
    ['sign-in-unavailable', 'fix-sign-in'],
    ['unknown-share', 'add-share'],
    ['node-offline', null],
    ['unreachable', null],
  ])('%s -> %s', (reason, action) => expect(refusalAction(reason)).toBe(action))
})

describe('who uses a sign-in', () => {
  const a = hostFixture({ id: 'a', identityId: 'i1' })
  const b = hostFixture({ id: 'b', identityId: 'i2' })
  it('lists the hosts that use it', () => {
    expect(identityUsers('i1', [a, b]).map((h) => h.id)).toEqual(['a'])
  })
  it('offers removing the sign-in with the host only when no other host uses it', () => {
    expect(removableWithHost(a, [a, b], [identity('i1')])?.id).toBe('i1')
    const c = hostFixture({ id: 'c', identityId: 'i1' })
    expect(removableWithHost(a, [a, c], [identity('i1')])).toBeNull()
    expect(
      removableWithHost(hostFixture({ id: 'd', identityId: null }), [a], [identity('i1')]),
    ).toBeNull()
  })
})

describe('terminal auto reconnect', () => {
  const before = terminalRetryToken({ fingerprint: null, identityId: 'i1', signInRevision: 0 })
  it('retries when the fingerprint got confirmed after a fingerprint refusal', () => {
    const after = terminalRetryToken({ fingerprint: 'abc', identityId: 'i1', signInRevision: 0 })
    expect(shouldAutoReconnect('host-key-unknown', before, after)).toBe(true)
  })
  it('retries when the sign-in was saved after a sign-in refusal', () => {
    const after = terminalRetryToken({ fingerprint: null, identityId: 'i1', signInRevision: 1 })
    expect(shouldAutoReconnect('sign-in-failed', before, after)).toBe(true)
  })
  it('does not retry for another refusal, for no refusal, or when nothing changed', () => {
    const after = terminalRetryToken({ fingerprint: 'abc', identityId: 'i1', signInRevision: 1 })
    expect(shouldAutoReconnect('node-offline', before, after)).toBe(false)
    expect(shouldAutoReconnect(null, before, after)).toBe(false)
    expect(shouldAutoReconnect('host-key-unknown', before, before)).toBe(false)
  })
})
