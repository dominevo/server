import type { IScopedLogger } from '@dominevo/types'

type Level = 'info' | 'warn' | 'error' | 'debug'

/** A logger that keeps its lines, by level. */
export function createTestLogger(): {
  readonly logger: IScopedLogger
  readonly lines: (level: Level) => readonly string[]
} {
  const kept: { readonly level: Level; readonly text: string }[] = []
  const log =
    (level: Level) =>
    (message: string, extra?: unknown): void => {
      kept.push({ level, text: `${message} ${JSON.stringify(extra ?? {})}` })
    }
  const logger: IScopedLogger = {
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    debug: log('debug'),
    child: () => logger,
    withTags: () => logger,
  }
  return {
    logger,
    lines: (level) => kept.filter((line) => line.level === level).map((line) => line.text),
  }
}
