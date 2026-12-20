import type { IScopedLogger, LogExtras, LogTags } from '@dominevo/types'
import { vi, type Mock } from 'vitest'

type LogCall = (message: string, extras?: LogExtras) => void

/** A typed logger fake: every level is a spy, and child/withTags return the same fake. */
export class FakeLogger implements IScopedLogger {
  readonly debug: Mock<LogCall> = vi.fn<LogCall>()
  readonly info: Mock<LogCall> = vi.fn<LogCall>()
  readonly warn: Mock<LogCall> = vi.fn<LogCall>()
  readonly error: Mock<LogCall> = vi.fn<LogCall>()

  child(_childScope: string): IScopedLogger {
    return this
  }

  withTags(_tags: LogTags): IScopedLogger {
    return this
  }
}
