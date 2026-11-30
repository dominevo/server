import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { logFabricLeave } from '../matter-fabric-leave-log.js'

interface Line {
  readonly level: 'info' | 'warn'
  readonly message: string
  readonly tags: unknown
}

function recordingLogger(lines: Line[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: (message, ctx) => {
      lines.push({ level: 'info', message, tags: ctx?.tags })
    },
    warn: (message, ctx) => {
      lines.push({ level: 'warn', message, tags: ctx?.tags })
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

describe('the removal of a fabric is logged per node', () => {
  it('tags each line with the device id, resolved once, and warns for a node that kept our slot', () => {
    const lines: Line[] = []
    const asked: string[] = []
    logFabricLeave({
      logger: recordingLogger(lines),
      brokerId: 'matter_001',
      leaves: [
        { nodeId: '7', fabricLeftOnDevice: false },
        { nodeId: '8', fabricLeftOnDevice: true },
      ],
      adopted: [],
      deviceIdFor: (nodeId) => {
        asked.push(nodeId)
        return nodeId === '7' ? 51 : null
      },
    })
    expect(lines.map((l) => [l.level, l.tags])).toEqual([
      ['info', { deviceId: 51 }],
      ['warn', { brokerId: 'matter_001' }],
    ])
    expect(asked).toEqual(['7', '8'])
  })

  it('names every adopted device the fabric could not reach, with its deviceId', () => {
    const lines: Line[] = []
    logFabricLeave({
      logger: recordingLogger(lines),
      brokerId: 'matter_001',
      leaves: [],
      adopted: [
        { deviceId: 61, nodeId: '7' },
        { deviceId: 62, nodeId: '8' },
      ],
      deviceIdFor: () => null,
    })
    expect(lines).toEqual([
      expect.objectContaining({ level: 'warn', tags: { deviceId: 61 } }),
      expect.objectContaining({ level: 'warn', tags: { deviceId: 62 } }),
    ])
    expect(lines[0]?.message).toContain('NOT left')
  })

  it('does not repeat a device that was already reported by node', () => {
    const lines: Line[] = []
    logFabricLeave({
      logger: recordingLogger(lines),
      brokerId: 'matter_001',
      leaves: [{ nodeId: '7', fabricLeftOnDevice: false }],
      adopted: [{ deviceId: 61, nodeId: '7' }],
      deviceIdFor: () => 61,
    })
    expect(lines).toHaveLength(1)
  })
})
