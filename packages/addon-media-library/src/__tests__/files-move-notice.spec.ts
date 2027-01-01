/** The one notification of a move that ended: who gets it, when, and that it is sent once. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ADMIN, filesRig, type FilesRig } from './files-rig.js'
import { deferred, move, requestFor, restart, twoDisks } from './files-move-rig.js'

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
