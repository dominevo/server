/** No answer and no line of log carries the words of a file system error: they hold a path. */
import { codeOf, type OfflineContext } from './context.js'

const isFileSystemError = (error: unknown): boolean => /^E[A-Z]+$/.test(codeOf(error))

export async function answered<T>(ctx: OfflineContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!isFileSystemError(error)) throw error
    const code = codeOf(error)
    ctx.logger.warn('an offline file cannot be read or written', { meta: { code } })
    throw new Error(`an offline file cannot be read or written (${code})`)
  }
}
