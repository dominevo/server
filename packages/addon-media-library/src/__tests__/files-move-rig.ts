/** A move driven to its end, on one disk or on two, and the ways a spec breaks it. */
import { link } from 'node:fs/promises'
import { sep } from 'node:path'
import type { MediaMoveStatus } from '@dominevo/types'
import { createRelocationDisk, type DiskIo, type RelocationDisk } from '../files/disk.js'
import type { MediaFileService } from '../files/provider.js'
import { libraryFoldersOf } from '../files/targets.js'
import { ADMIN, type FilesRig } from './files-rig.js'

export const NEW_FOLDER = 'Moved show'

export const folderId = (root: string): string => libraryFoldersOf([root])[0]?.id ?? ''

export async function requestFor(
  rig: FilesRig,
  kind: 'series' | 'movie' = 'series',
  folderName = NEW_FOLDER,
) {
  return {
    itemId: (await rig.item(kind)).id,
    folderId: folderId(rig.second),
    folderName,
    caller: ADMIN,
  }
}

const error = (code: string): Error => Object.assign(new Error(code), { code })

/** The second library folder answers as another disk: a link across them is refused. */
export function twoDisks(overrides: Partial<DiskIo> = {}): RelocationDisk {
  const diskOf = (path: string): number =>
    path.includes(`${sep}second${sep}`) || path.endsWith(`${sep}second`) ? 2 : 1
  return createRelocationDisk({
    deviceOf: async (path) => diskOf(path),
    link: async (from, to) => {
      if (diskOf(from) !== diskOf(to)) throw error('EXDEV')
      await link(from, to)
    },
    freeBytes: async () => 100 * 1024 ** 3,
    ...overrides,
  })
}

export async function move(
  service: MediaFileService,
  request: Awaited<ReturnType<typeof requestFor>>,
): Promise<MediaMoveStatus | null> {
  const { operationId } = await service.provider.startMove(request)
  await service.moved()
  return operationId === null
    ? null
    : service.provider.getMoveStatus({ operationId, caller: ADMIN })
}

/** A restarted process: the interrupted move goes on in the background, and is waited for here. */
export async function restart(service: MediaFileService): Promise<void> {
  await service.recover()
  await service.moved()
}

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
