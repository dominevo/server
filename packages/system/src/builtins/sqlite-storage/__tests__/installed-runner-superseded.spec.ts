/**
 * The runner of an addon is read from the package that SERVES it. With a bundle
 * and the package it replaced both installed (D1342), the retired manifest still
 * says "a runner of its own", while the addon runs in the bundle's group: a
 * grouped call stamped with that group would be taken for a stranger.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  installedGroupMembers,
  installedRunnerResolver,
  installedSiblingResolver,
} from '../migrations/installed-runner-resolver.js'

const roots: string[] = []
afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function addonsDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-superseded-'))
  roots.push(root)
  return root
}

function writePackage(
  root: string,
  name: string,
  addons: readonly { readonly id: string; readonly group?: string }[],
): void {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name,
      dominevo: {
        addons: addons.map((a) => ({
          id: a.id,
          ...(a.group !== undefined ? { execution: { group: a.group } } : {}),
        })),
      },
    }),
  )
}

describe('the installed-manifest runner resolver with a superseded package on disk', () => {
  // Both name orders: the order of a directory scan is not ours.
  it.each([
    ['@acme/addon-a-converter', '@acme/addon-z-library'],
    ['@acme/addon-z-converter', '@acme/addon-a-library'],
  ])('reads the runner from the bundle (%s beside %s)', (retired, bundle) => {
    const root = addonsDir()
    writePackage(root, retired, [{ id: 'converter' }])
    writePackage(root, bundle, [
      { id: 'library', group: 'media' },
      { id: 'converter', group: 'media' },
    ])

    expect(installedRunnerResolver(root)('converter')).toBe('media')
    expect(installedGroupMembers(root).get('media')).toEqual(['converter', 'library'])
    expect(installedSiblingResolver(root)('converter', 'library')).toBe(true)
  })

  it('a node with the retired package alone keeps its own runner', () => {
    const root = addonsDir()
    writePackage(root, '@acme/addon-a-converter', [{ id: 'converter' }])
    expect(installedRunnerResolver(root)('converter')).toBe('converter')
  })
})
