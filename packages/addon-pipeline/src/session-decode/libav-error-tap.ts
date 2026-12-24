/**
 * Listens to libav's ERROR lines without letting one be written (D1245). The
 * callback has a level of its own, apart from the level that prints.
 */
type NodeAvLog = typeof import('node-av').Log
type NodeAvLevels = Pick<typeof import('node-av/constants'), 'AV_LOG_FATAL' | 'AV_LOG_ERROR'>

export function countLibavErrors(
  log: NodeAvLog,
  levels: NodeAvLevels,
  onError: (message: string) => void,
): void {
  log.setLevel(levels.AV_LOG_FATAL)
  log.setCallback((_level, message) => onError(message.trim()), { maxLevel: levels.AV_LOG_ERROR })
}
