import * as path from 'node:path'
import type { IEventBus, IScopedLogger, SystemEvent } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { ServerUpdateService } from '../server-update.service.js'

function logger(): IScopedLogger {
  const instance: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => instance,
    withTags: () => instance,
  }
  return instance
}

describe('ServerUpdateService availability event', () => {
  it('emits once when repeated checks find the same newer server version', async () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const runningPackageJsonPath = path.resolve(__dirname, '../../../../package.json')
    const service = new ServerUpdateService({
      logger: logger(),
      restartServer: () => undefined,
      dataDir: path.resolve(__dirname, '..'),
      runningPackageJsonPath,
      env: { DOMINEVO_SERVER_BOOT_MODE: 'data-root' },
      execNpm: async () => ({ stdout: '99.0.0\n' }),
      eventBus: {
        emit: (event: SystemEvent) => {
          if (event.category !== 'update.snapshot') emit(event)
        },
      } as unknown as IEventBus,
    })

    await service.checkServerUpdate()
    await service.checkServerUpdate()

    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit.mock.calls[0]![0]).toMatchObject({
      category: 'update.available',
      data: {
        target: 'server',
        packageName: '@dominevo/server',
        latestVersion: '99.0.0',
      },
    })
  })

  it('says nothing about the server when npm answers with no version (planning#1678)', async () => {
    const emitted: SystemEvent[] = []
    let stdout = '99.0.0\n'
    const service = new ServerUpdateService({
      logger: logger(),
      restartServer: () => undefined,
      dataDir: path.resolve(__dirname, '..'),
      runningPackageJsonPath: path.resolve(__dirname, '../../../../package.json'),
      env: { DOMINEVO_SERVER_BOOT_MODE: 'data-root' },
      execNpm: async () => ({ stdout }),
      eventBus: { emit: (event: SystemEvent) => void emitted.push(event) } as unknown as IEventBus,
    })
    await service.checkServerUpdate()
    stdout = ''
    await service.checkServerUpdate()
    // An empty list would close the standing update.
    expect(emitted.map(({ category }) => category)).toEqual(['update.available'])
  })
})
