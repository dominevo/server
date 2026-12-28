/** Where `restore` and the guard read the earlier states of the file, and how npm says "not there". */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AppTracks, printAppTracks } from '../lib/app-tracks'
import { gitOutput, trackSteps, tracksAt } from '../lib/app-tracks-history'
import { isMissing } from '../lib/npm-package'

const state = (dir: string): AppTracks => ({
  apps: { calendar: { package: 'packages/addon-demo', dir, stable: null, beta: null } },
})

describe('the file as git remembers it', () => {
  let root = ''
  const commit = (file: string, text: string): string => {
    writeFileSync(join(root, file), text)
    const who = ['-c', 'user.name=spec', '-c', 'user.email=spec@example.com']
    execFileSync('git', ['add', file], { cwd: root })
    execFileSync('git', [...who, 'commit', '-q', '--no-gpg-sign', '-m', file], { cwd: root })
    return gitOutput(root, 'rev-parse', 'HEAD') ?? ''
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'app-tracks-history-spec-'))
    execFileSync('git', ['init', '-q'], { cwd: root })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('is one state per commit that touched it, the oldest first, and none before it existed', () => {
    const before = commit('readme', 'a')
    const first = commit('app-tracks.json', printAppTracks(state('dist/one')))
    commit('readme', 'b')
    const second = commit('app-tracks.json', printAppTracks(state('dist/two')))
    expect(trackSteps(root, 'HEAD')).toEqual([
      { name: first.slice(0, 10), tracks: state('dist/one') },
      { name: second.slice(0, 10), tracks: state('dist/two') },
    ])
    expect(trackSteps(root, `${first}..HEAD`)).toHaveLength(1)
    expect(tracksAt(root, before)).toEqual({ apps: {} })
  })

  it('is not guessed from a range git does not know', () => {
    commit('readme', 'a')
    expect(() => trackSteps(root, 'nowhere..HEAD')).toThrow('nowhere')
  })
})

describe('npm', () => {
  it('says a package or a version is not there in two ways; anything else is a failure', () => {
    expect(isMissing('npm error code E404\nnpm error 404 Not Found')).toBe(true)
    expect(isMissing('npm error code ETARGET\nnpm error notarget')).toBe(true)
    expect(isMissing('npm error code ECONNRESET\nnpm error network')).toBe(false)
    expect(isMissing('npm error code E401')).toBe(false)
  })
})
