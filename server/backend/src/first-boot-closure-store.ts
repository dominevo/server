/**
 * The file behind the first-boot closure step's persisted state
 * (`<dataDir>/first-boot-closure.json`). Unreadable or malformed reads as "no
 * state", never as a throw: a boot must not end on its own bookkeeping.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { FirstBootClosureState, FirstBootClosureStore } from './first-boot-closure.js'

export const FIRST_BOOT_CLOSURE_FILE = 'first-boot-closure.json'

const EMPTY: FirstBootClosureState = { pending: false, attemptedTarget: null }

export function createFileFirstBootClosureStore(dataDir: string): FirstBootClosureStore {
  const file = path.join(dataDir, FIRST_BOOT_CLOSURE_FILE)
  return {
    read(): FirstBootClosureState {
      try {
        const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'))
        if (typeof raw !== 'object' || raw === null) return EMPTY
        const pending = Reflect.get(raw, 'pending')
        const attempted = Reflect.get(raw, 'attemptedTarget')
        return {
          pending: pending === true,
          attemptedTarget: typeof attempted === 'string' ? attempted : null,
        }
      } catch {
        return EMPTY
      }
    },
    write(state: FirstBootClosureState): void {
      fs.mkdirSync(dataDir, { recursive: true })
      const tmp = `${file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(state))
      fs.renameSync(tmp, file)
    },
  }
}
