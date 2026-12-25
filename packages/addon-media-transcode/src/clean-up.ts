import { rm } from 'node:fs/promises'
import { errMsg, type IScopedLogger } from '@dominevo/types'

/**
 * Delete what the last run left. Called before anything is served; the kernel kills the children of
 * a dead runner, so nothing writes there any more. A folder that cannot be deleted stops nothing:
 * it is returned, to be tried again at the next start.
 */
export async function emptyLastRun(
  folders: ReadonlySet<string>,
  logger: IScopedLogger,
): Promise<readonly string[]> {
  const left: string[] = []
  for (const dir of folders) {
    try {
      await rm(dir, { recursive: true, force: true })
    } catch (error) {
      left.push(dir)
      logger.warn('the temporary films of the last run could not be deleted', {
        meta: { dir, error: errMsg(error) },
      })
    }
  }
  return left
}
