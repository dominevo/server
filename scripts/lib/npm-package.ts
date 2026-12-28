/** A published package from npm, unpacked in a temporary directory (`FetchPackage`). */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FetchPackage } from './app-track-packages'

/** npm's own words for "no such package" and "no such version"; any other failure is not an answer. */
export const isMissing = (stderr: string): boolean => /\bcode (?:E404|ETARGET)\b/.test(stderr)

/** `latest` is asked of the registry, not of the local cache. */
export const fetchFromNpm: FetchPackage = async (name, version) => {
  const to = mkdtempSync(join(tmpdir(), 'app-tracks-'))
  const args = ['pack', `${name}@${version}`, '--ignore-scripts', '--prefer-online']
  const { status, stderr } = spawnSync('npm', [...args, '--pack-destination', to], {
    cwd: to,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  if (status !== 0) {
    if (isMissing(stderr)) return null
    throw new Error(`npm pack ${name}@${version} failed: ${stderr.trim()}`)
  }
  const tarball = readdirSync(to).find((file) => file.endsWith('.tgz'))
  if (tarball === undefined) throw new Error(`npm pack ${name}@${version} left no tarball`)
  mkdirSync(join(to, 'unpacked'))
  execFileSync('tar', ['-xzf', join(to, tarball), '-C', join(to, 'unpacked')])
  return join(to, 'unpacked', 'package')
}
