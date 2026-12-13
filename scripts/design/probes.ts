import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { Probes } from './checks.js'

/** `<host>_<port>`, the stem of the session file `dominevo login` writes. */
export function hubKeyOf(hubUrl: string): string | null {
  try {
    const u = new URL(hubUrl)
    const port = u.port !== '' ? u.port : u.protocol === 'https:' ? '443' : '80'
    return `${u.hostname}_${port}`
  } catch {
    return null
  }
}

export function realProbes(home: string = os.homedir()): Probes {
  return {
    run(cmd, args) {
      const r = spawnSync(cmd, [...args], { encoding: 'utf8' })
      return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
    },
    exists: (file) => fs.existsSync(file),
    hubSession(hubUrl) {
      const key = hubKeyOf(hubUrl)
      return key !== null && fs.existsSync(path.join(home, '.dominevo', `${key}.json`))
    },
  }
}
