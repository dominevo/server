import type { DeviceCallAnswer, RemoteSendResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { mediaKeysRedirect, type MediaKeysRedirectDeps } from '../media-keys-redirect.js'
import { recordingLogger } from './fixtures.js'

const TV = 12

interface World {
  readonly bound?: readonly string[]
  readonly native?: readonly string[] | null
  readonly sent?: RemoteSendResult
  readonly noRemote?: boolean
}

function world(config: World) {
  const pressed: { role: string; repeat: number }[] = []
  let statusReads = 0
  const log = recordingLogger()
  const remote: NonNullable<MediaKeysRedirectDeps['remote']> = {
    listCommands: async () => ({
      layoutTemplateId: null,
      sources: [],
      commands: (config.bound ?? []).map((role) => ({ role, custom: role.startsWith('custom:') })),
    }),
    sendCommand: async ({ role, repeat }) => {
      pressed.push({ role, repeat })
      return config.sent ?? { status: 'sent', sends: repeat }
    },
  }
  const redirect = mediaKeysRedirect({
    ...(config.noRemote === true ? {} : { remote }),
    hasNative: () => config.native !== null && config.native !== undefined,
    nativeKeys: async () => {
      statusReads += 1
      return config.native ?? []
    },
    logger: log.logger,
  })
  const call = (method: string, args: Record<string, unknown> = {}) =>
    redirect.attempt({
      capName: 'media-player',
      method,
      deviceId: TV,
      args: { deviceId: TV, ...args },
    })
  return { redirect, call, pressed, reads: () => statusReads, lines: log.lines }
}

const result = (answer: DeviceCallAnswer) =>
  answer.kind === 'redirected' ? answer.result : answer.kind

describe('mediaKeysRedirect (planning#1315)', () => {
  it('covers sendKey and listKeys of the media player, nothing else', () => {
    const { redirect } = world({})
    expect(redirect.covers('media-player', 'sendKey')).toBe(true)
    expect(redirect.covers('media-player', 'listKeys')).toBe(true)
    expect(redirect.covers('media-player', 'play')).toBe(false)
    expect(redirect.covers('remote', 'sendKey')).toBe(false)
  })

  it('lists the union of the remote roles and the native keys, once each', async () => {
    const w = world({ bound: ['up', 'custom:netflix', 'ok'], native: ['ok', 'home'] })
    expect(result(await w.call('listKeys'))).toEqual(['up', 'custom:netflix', 'ok', 'home'])
  })

  it('a key bound on the remote goes through the remote even when the native has it', async () => {
    const w = world({ bound: ['ok'], native: ['ok'] })
    expect(result(await w.call('sendKey', { key: 'ok', repeat: 3 }))).toEqual({
      status: 'sent',
      sends: 3,
    })
    expect(w.pressed).toEqual([{ role: 'ok', repeat: 3 }])
  })

  it('an unbound key the native lists runs on the native', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(w.pressed).toEqual([])
  })

  it('a key neither offers is refused unsupported-key and logged with the device', async () => {
    const w = world({ bound: ['up'], native: ['home'] })
    expect(result(await w.call('sendKey', { key: 'guide' }))).toEqual({
      status: 'refused',
      reason: 'unsupported-key',
    })
    expect(w.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === TV)).toBe(true)
  })

  it('without a remote the native keys alone answer', async () => {
    const w = world({ noRemote: true, native: ['home'] })
    expect(result(await w.call('listKeys'))).toEqual(['home'])
    expect(result(await w.call('sendKey', { key: 'home' }))).toBe('not-redirected')
    expect(result(await w.call('sendKey', { key: 'up' }))).toMatchObject({
      status: 'refused',
      reason: 'unsupported-key',
    })
  })

  it('never reads a native status when no native reads the device', async () => {
    const w = world({ bound: ['up'], native: null })
    await w.call('listKeys')
    await w.call('sendKey', { key: 'guide' })
    expect(w.reads()).toBe(0)
  })

  it('a failed press is refused action-failed, never thrown and never run natively', async () => {
    const w = world({
      bound: ['ok'],
      native: ['ok'],
      sent: { status: 'refused', reason: 'no-transmitter', detail: 'board offline' },
    })
    expect(result(await w.call('sendKey', { key: 'ok' }))).toEqual({
      status: 'refused',
      reason: 'action-failed',
      detail: 'board offline',
    })
  })
})
