import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import type { Probes } from './checks.js'

export function realProbes(): Probes {
  return {
    run(cmd, args) {
      const r = spawnSync(cmd, [...args], { encoding: 'utf8' })
      return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
    },
    exists: (file) => fs.existsSync(file),
  }
}
