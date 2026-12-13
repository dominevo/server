/**
 * The camera hands its lens to the library on every stream and snapshot read.
 *
 * Source-structure assertions, like every spec of this file (a live
 * `ReolinkCamera` needs the whole device context): the pure addressing is
 * proven in `multifocal-topology.spec.ts`, here only that the camera USES it
 * and that no id is minted without the lens.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(resolve(here, '../reolink-camera.ts'), 'utf8')

describe('reolink-camera passes the lens through', () => {
  it('asks the library for stream options through the lens-aware request', () => {
    expect(source).toMatch(/videoStreamOptionsRequest\(\{\s*lens,/)
    expect(source).not.toMatch(/isChild \? \{ channel: ownChannel, onNvr: true \} : undefined/)
  })

  it('mints every catalog id with the lens key', () => {
    const calls = source.match(/buildCamStreamId\((?:[^()]|\(\))*\)/gs) ?? []
    const catalog = calls.filter((c) => /'(native|flv)'|kind,|'rtsp',\s*channel/.test(c))
    expect(catalog.length).toBeGreaterThanOrEqual(4)
    for (const call of catalog) expect(call).toMatch(/lensKey|lensAddress\(\)\?\.key/)
  })

  it('opens the rfc4571 server with the lens variant', () => {
    expect(source).toMatch(/this\.lensAddress\(\)\?\.variant,\s*\)/)
    expect(source).toMatch(/\.\.\.\(variant !== undefined \? \{ variant \} : \{\}\)/)
  })

  it('takes snapshots with the lens variant', () => {
    expect(source).toMatch(
      /\.\.\.snapshotLensOptions\(this\.lensAddress\(\), this\.isHubChild\(\)\)/,
    )
  })

  it('never offers the wide hub relay under a tele lens', () => {
    expect(source).toMatch(/this\.lensAddress\(\)\?\.key === 'tele'\) return \[\]/)
  })
})
