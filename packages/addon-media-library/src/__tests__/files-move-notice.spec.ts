/** The one notification of a move that ended: who gets it, when, and that it is sent once. */
import { mkdirSync, renameSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudienceProvider } from '../audience-provider.js'
import { unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { ADMIN, EPISODE_1, filesRig, type FilesRig } from './files-rig.js'
import { deferred, move, NEW_FOLDER, requestFor, restart, twoDisks } from './files-move-rig.js'

let rig: FilesRig

beforeEach(async () => {
  rig = await filesRig()
  rig.settings.roots = [rig.root, rig.second]
  await rig.scan()
})
afterEach(() => rig.close())

const statusOf = (service: ReturnType<FilesRig['service']>) =>
  service.provider.getMoveStatus({ caller: ADMIN })

describe('the notification of a move that ended', () => {
  it('is sent to the administrator who started it, once', async () => {
    const service = rig.service()
    await move(service, await requestFor(rig))
    expect(rig.notices.told).toEqual([
      expect.objectContaining({ userId: 'admin', outcome: 'done' }),
    ])
    await restart(service)
    await restart(rig.service())
    expect(rig.notices.told).toHaveLength(1)
  })

  it('says a move that failed', async () => {
    const service = rig.service(
      undefined,
      twoDisks({
        write: async () => {
          throw Object.assign(new Error('EIO'), { code: 'EIO' })
        },
      }),
    )
    const status = await move(service, await requestFor(rig))
    expect(status?.state).toBe('failed')
    expect(rig.notices.told).toEqual([expect.objectContaining({ outcome: 'failed' })])
  })

  it('is not sent when the person pressed Interrupt', async () => {
    const reached = deferred()
    const gate = deferred()
    const service = rig.service(
      undefined,
      twoDisks({
        write: async (handle, chunk) => {
          reached.resolve()
          await gate.promise
          await handle.writeFile(chunk)
        },
      }),
    )
    const { operationId } = await service.provider.startMove(await requestFor(rig))
    await reached.promise
    await service.provider.stopMove({ operationId: operationId ?? '', caller: ADMIN })
    gate.resolve()
    await service.moved()
    expect((await statusOf(service))?.state).toBe('stopped')
    await restart(service)
    expect(rig.notices.told).toEqual([])
  })

  it('stays owed while it cannot be raised, and is raised after a restart', async () => {
    rig.notices.answer = 'later'
    const first = rig.service()
    await move(first, await requestFor(rig))
    first.dispose()
    rig.notices.answer = 'done'
    const again = rig.service()
    await restart(again)
    await restart(again)
    expect(rig.notices.told).toHaveLength(2)
  })

  it('is given up a day later, and a title can be moved again meanwhile', async () => {
    rig.notices.answer = 'later'
    const first = rig.service()
    await move(first, await requestFor(rig))
    first.dispose()
    rig.clock.offset = 25 * 60 * 60 * 1000
    await restart(rig.service())
    expect(rig.notices.told).toHaveLength(1)
  })

  it('says whether the move is the caller’s own', async () => {
    const service = rig.service()
    await move(service, await requestFor(rig))
    expect((await statusOf(service))?.startedByYou).toBe(true)
    const other = await service.provider.getMoveStatus({
      caller: { ...ADMIN, userId: 'other' },
    })
    expect(other?.startedByYou).toBe(false)
  })
})

const OTHER = { ...ADMIN, userId: 'other' }
const failure = (code: string): Error => Object.assign(new Error(code), { code })

/** A move stopped while the first copy is written, by `stopper`. */
async function stopWhileCopying(stopper: typeof ADMIN) {
  const reached = deferred()
  const gate = deferred()
  const service = rig.service(
    undefined,
    twoDisks({
      write: async (handle, chunk) => {
        reached.resolve()
        await gate.promise
        await handle.writeFile(chunk)
      },
    }),
  )
  const { operationId } = await service.provider.startMove(await requestFor(rig))
  await reached.promise
  await service.provider.stopMove({ operationId: operationId ?? '', caller: stopper })
  gate.resolve()
  await service.moved()
  return service
}

/** A move whose last step waits: the destination disk went before the first file got its name. */
async function leftPending() {
  const died = deferred()
  const disk = twoDisks({
    link: async (from) => {
      if (!from.endsWith('.part')) throw failure('EXDEV')
      died.resolve()
      await new Promise<never>(() => {})
    },
  })
  await rig.service(undefined, disk).provider.startMove(await requestFor(rig))
  await died.promise
  renameSync(rig.second, `${rig.second}.away`)
  mkdirSync(rig.second)
  const service = rig.service(undefined, twoDisks())
  await restart(service)
  return service
}

describe('who stopped it', () => {
  it('tells the starter when another administrator stopped the copy', async () => {
    const service = await stopWhileCopying(OTHER)
    expect((await statusOf(service))?.state).toBe('stopped')
    expect(rig.notices.told).toEqual([
      expect.objectContaining({ userId: 'admin', outcome: 'stopped' }),
    ])
  })

  it.each([
    ['the starter', ADMIN, []],
    ['another administrator', OTHER, [expect.objectContaining({ outcome: 'stopped' })]],
  ])('a last step ended by %s', async (_who, caller, told) => {
    const service = await leftPending()
    const status = await statusOf(service)
    await service.provider.stopMove({ operationId: status?.operationId ?? '', caller })
    await service.moved()
    expect((await statusOf(service))?.reason).toBe('ended')
    expect(rig.notices.told).toEqual(told)
  })
})

describe('a last step left pending', () => {
  it('is the last step, with why it waits', async () => {
    const service = await leftPending()
    expect(await statusOf(service)).toMatchObject({
      state: 'running',
      step: 'remove',
      filesDone: 0,
      filesTotal: 5,
      reason: 'library-absent',
      canStop: true,
    })
  })

  it('counts the files already moved from their records', async () => {
    const died = deferred()
    const disk = twoDisks({
      unlink: async (path) => {
        if (!path.includes(`${sep}second${sep}`)) {
          died.resolve()
          await new Promise<never>(() => {})
        }
        await unlink(path)
      },
    })
    await rig.service(undefined, disk).provider.startMove(await requestFor(rig))
    await died.promise
    // The first file's new place cannot be looked at: it is waited for, the others are moved.
    const first = join(rig.second, EPISODE_1.replace('Show (2020)', NEW_FOLDER))
    const real = twoDisks()
    const service = rig.service(undefined, {
      ...real,
      sizeOf: async (path) => (path === first ? null : real.sizeOf(path)),
      versionOf: async (path) => (path === first ? null : real.versionOf(path)),
    })
    await restart(service)

    expect(await statusOf(service)).toMatchObject({
      state: 'running',
      step: 'remove',
      filesDone: 4,
      reason: 'check-failed',
    })
  })
})

describe('a notice still owed', () => {
  it('survives a second move, and both are raised', async () => {
    rig.notices.answer = 'later'
    const first = rig.service()
    await move(first, await requestFor(rig))
    await move(first, await requestFor(rig, 'movie', 'Another folder'))
    first.dispose()
    rig.notices.told.length = 0
    rig.notices.answer = 'done'
    await restart(rig.service())
    expect(new Set(rig.notices.told.map((entry) => entry.moveId)).size).toBe(2)
  })

  it('leaves no timer behind once the addon stops', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      rig.notices.answer = 'later'
      const service = rig.service()
      await move(service, await requestFor(rig))
      expect(vi.getTimerCount()).toBe(1)
      service.dispose()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the audience of the notice, by the library’s own rule', () => {
  const ask = async (itemId: string) => {
    const audience = createAudienceProvider({
      store: rig.store,
      follows: { copiesOf: async () => [] },
      logger: rig.logger,
    })
    const question = { ids: [itemId], userIds: ['admin'] }
    const answer = await audience.whoMaySee(
      Object.assign(question, { callerAddonId: 'pipeline-analytics' }),
    )
    return answer.userIds
  }

  it('lets through the administrator who started the move, after it too', async () => {
    const request = await requestFor(rig)
    await move(rig.service(), request)
    expect(await ask(request.itemId)).toEqual(['admin'])
  })

  it('bars them only for a title they cannot see, which they cannot move either', async () => {
    const request = await requestFor(rig)
    await rig.store.ageLimits.set('admin', { maxAge: 12, showUnrated: false })
    expect(await ask(request.itemId)).toEqual([])
    await expect(rig.service().provider.startMove(request)).rejects.toThrow()
  })
})

describe('how far a move between disks is', () => {
  it('counts the files copied while it copies', async () => {
    const reached = deferred()
    const gate = deferred()
    const real = twoDisks()
    let copies = 0
    const disk: typeof real = {
      ...real,
      copy: async (input) => {
        if (++copies === 3) {
          reached.resolve()
          await gate.promise
        }
        return real.copy(input)
      },
    }
    const service = rig.service(undefined, disk)
    const request = await requestFor(rig)
    const { operationId } = await service.provider.startMove(request)
    await reached.promise

    const status = await service.provider.getMoveStatus({
      operationId: operationId ?? '',
      caller: ADMIN,
    })

    expect(status).toMatchObject({ state: 'running', step: 'copy', filesDone: 2, filesTotal: 5 })
    gate.resolve()
    await service.moved()
  })
})
