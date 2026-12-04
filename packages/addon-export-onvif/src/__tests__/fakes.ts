/**
 * Test doubles: a real `IScopedLogger` that records its lines, so a spec can assert on the
 * lines a DROP branch is required to emit (and on the `deviceId` tag they must carry).
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'

export interface RecordedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras?: LogExtras
}

export class RecordingLogger implements IScopedLogger {
  readonly lines: RecordedLine[] = []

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
  child(): IScopedLogger {
    return this
  }
  withTags(): IScopedLogger {
    return this
  }

  /** Lines whose `tags.deviceId` is exactly `deviceId`. */
  taggedWith(deviceId: number): readonly RecordedLine[] {
    return this.lines.filter((line) => line.extras?.tags?.deviceId === deviceId)
  }
}

/** The PTZ operations beyond move and stop, for a gateway fixture that does not exercise them. */
export const idlePtz = {
  ptzRelative: async (): Promise<void> => undefined,
  ptzHome: async (): Promise<void> => undefined,
  ptzPresets: async (): Promise<readonly { id: string; name: string }[]> => [],
  ptzGoto: async (): Promise<void> => undefined,
  ptzSave: async (): Promise<void> => undefined,
  ptzRemove: async (): Promise<void> => undefined,
}
