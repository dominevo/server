import type { IScopedLogger, LogExtras, LogTags } from '../../../../interfaces/logging.js'

export interface RecordedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras: LogExtras | undefined
}

/** A logger that keeps every line it was given, for specs that assert what was said. */
export class RecordingLogger implements IScopedLogger {
  readonly lines: RecordedLine[]

  constructor(lines: RecordedLine[] = []) {
    this.lines = lines
  }

  debug(message: string, extras?: LogExtras): void {
    this.lines.push({ level: 'debug', message, extras })
  }

  info(message: string, extras?: LogExtras): void {
    this.lines.push({ level: 'info', message, extras })
  }

  warn(message: string, extras?: LogExtras): void {
    this.lines.push({ level: 'warn', message, extras })
  }

  error(message: string, extras?: LogExtras): void {
    this.lines.push({ level: 'error', message, extras })
  }

  child(_childScope: string): IScopedLogger {
    return new RecordingLogger(this.lines)
  }

  withTags(_tags: LogTags): IScopedLogger {
    return new RecordingLogger(this.lines)
  }

  warnings(): readonly RecordedLine[] {
    return this.lines.filter((l) => l.level === 'warn')
  }
}
