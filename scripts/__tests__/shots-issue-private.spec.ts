/** Nothing private leaves for dominevo/design with a comment or a commit of `ui:shots:issue` (planning#1719). */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { termHash } from '../check-public-docs-private-data.js'
import { privateInShots } from '../ui/lib/shots-issue.js'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOT = 'system-access--desktop-dark.png'

describe('the private-data scan of what is published', () => {
  it('finds nothing in made-up names', () => {
    expect(privateInShots('baseline', [SHOT, 'devices-101--phone-light.png'])).toEqual([])
  })

  it('finds an address in the label and a plate written as a file name', () => {
    expect(privateInShots('hub-192.168.7.20', [SHOT])).toEqual(['lan-ip: 192.168.7.20'])
    expect(privateInShots('final', ['plates-AB-777-CD--desktop-dark.png'])).toEqual([
      'plate: AB 777 CD',
    ])
  })

  it('asks the scan of the whole tree too, word by word', () => {
    const room = new Set([termHash('atrium')])
    expect(privateInShots('atrium-final', [SHOT], { room })).toEqual(['room: atrium'])
  })
})

describe('ui:shots:issue', () => {
  let dir = ''
  const at = (name: string): string => path.join(dir, name)
  const program = (name: string, body: string): void => {
    writeFileSync(at(`bin/${name}`), `#!/bin/sh\n${body}\n`)
    chmodSync(at(`bin/${name}`), 0o755)
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'shots-issue-'))
    mkdirSync(at('bin'))
    mkdirSync(at('clone/.git'), { recursive: true })
    // Stands in for `ui:shots`: one picture in the folder after --out.
    program(
      'npx',
      `while [ "$1" != --out ]; do shift; done; mkdir -p "$2"; : > "$2/${SHOT}"; echo "$2" > "${at('out')}"`,
    )
    for (const name of ['git', 'gh'])
      program(name, `echo "${name} $1" >> "${at('calls')}"; cat > /dev/null`)
  })
  afterEach(() => {
    if (existsSync(at('out')))
      rmSync(readFileSync(at('out'), 'utf8').trim(), { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  })

  const publish = (label: string, ...flags: readonly string[]) => {
    const command = ['--import', 'tsx', 'scripts/ui/shots-issue.ts', '999999', '--label', label]
    const { status, stderr } = spawnSync(
      process.execPath,
      [...command, '--design-dir', at('clone'), ...flags],
      {
        cwd: ROOT,
        encoding: 'utf8',
        input: '',
        env: { PATH: `${at('bin')}:/usr/bin:/bin`, HOME: dir, TMPDIR: tmpdir() },
      },
    )
    const calls = existsSync(at('calls'))
      ? readFileSync(at('calls'), 'utf8').trim().split('\n')
      : []
    return { status, stderr, calls }
  }

  it.each([
    '--comment',
    '--commit',
    '--push',
  ])('writes nothing with %s and a private label', (flag) => {
    const { status, stderr, calls } = publish('hub-192.168.7.20', flag)
    expect(calls).toEqual([])
    expect(stderr).toContain('lan-ip: 192.168.7.20')
    expect(status).toBe(2)
    expect(existsSync(at('clone/design'))).toBe(false)
  })

  it('writes both when there is nothing private', () => {
    const { status, calls } = publish('baseline', '--comment', '--commit')
    expect(calls).toEqual(['git add', 'git commit', 'gh issue'])
    expect(status).toBe(0)
  })
})
