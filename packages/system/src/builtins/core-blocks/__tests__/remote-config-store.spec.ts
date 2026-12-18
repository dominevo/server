import { EMPTY_MEDIA_COMMANDS, EMPTY_REMOTE_CONFIG, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { mediaCommandsStoreOver, remoteConfigStoreOver } from '../remote-wiring.js'

const TV = 12

interface WarnLine {
  readonly message: string
  readonly deviceId: number | undefined
}

function loggerOver(lines: WarnLine[]): IScopedLogger {
  const record = (
    message: string,
    context?: { readonly tags?: { readonly deviceId?: number } },
  ) => {
    lines.push({ message, deviceId: context?.tags?.deviceId })
  }
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: record,
    error: () => undefined,
    child: () => loggerOver(lines),
    withTags: () => loggerOver(lines),
  }
}

const binding = {
  action: { kind: 'cap' as const, deviceId: 3, cap: 'ir-transmitter', method: 'send' },
}
const good = { kind: 'channel' as const, id: 'hdmi1', name: 'HDMI 1', number: '1' }
const oldSequence = {
  kind: 'sequence',
  id: 'hdmi3',
  name: 'HDMI 3',
  steps: ['ok'],
}
const badIr = {
  kind: 'ir' as const,
  id: 'hdmi2',
  name: 'HDMI 2',
  transmitterId: 3,
  payload: { kind: 'raw' as const, timings: [9000, 4500] },
}

function storeHolding(commands: unknown, writes: Record<string, unknown>[], lines: WarnLine[]) {
  return mediaCommandsStoreOver(
    {
      readDeviceStore: async () => ({ 'media-commands': commands }),
      writeDeviceStore: async (_deviceId, patch) => {
        writes.push(patch)
      },
    },
    loggerOver(lines),
  )
}

describe('mediaCommandsStoreOver with a bad stored source', () => {
  it('reads the other sources and roles, names the refusal and warns with the deviceId', async () => {
    const lines: WarnLine[] = []
    const store = storeHolding(
      { ...EMPTY_MEDIA_COMMANDS, roles: { ok: binding }, sources: [good, badIr, oldSequence] },
      [],
      lines,
    )
    const commands = await store.read(TV)
    expect(commands.sources).toEqual([good])
    expect(Object.keys(commands.roles)).toEqual(['ok'])
    expect(commands.refusedSources?.map((r) => r.id)).toEqual(['hdmi2', 'hdmi3'])
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((l) => l.deviceId === TV)).toBe(true)
  })

  it('never writes the read-time report back', async () => {
    const writes: Record<string, unknown>[] = []
    const store = storeHolding(undefined, writes, [])
    await store.write(TV, {
      ...EMPTY_MEDIA_COMMANDS,
      refusedSources: [{ index: 0, id: 'x', name: 'X', reason: 'r' }],
    })
    expect(writes[0]).toEqual({ 'media-commands': EMPTY_MEDIA_COMMANDS })
  })
})

describe('remoteConfigStoreOver', () => {
  it('keeps only the layout link under the remote key', async () => {
    const writes: Record<string, unknown>[] = []
    const store = remoteConfigStoreOver(
      {
        readDeviceStore: async () => ({}),
        writeDeviceStore: async (_deviceId, patch) => {
          writes.push(patch)
        },
      },
      loggerOver([]),
    )
    expect(await store.read(TV)).toEqual(EMPTY_REMOTE_CONFIG)
    await store.write(TV, { layoutTemplateId: 'tpl' })
    expect(writes[0]).toEqual({ remote: { layoutTemplateId: 'tpl' } })
  })
})
