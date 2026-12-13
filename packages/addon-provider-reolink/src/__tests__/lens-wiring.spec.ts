import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const camera = readFileSync(join(__dirname, '..', 'reolink-camera.ts'), 'utf8')
const addon = readFileSync(join(__dirname, '..', 'addon.ts'), 'utf8')

function body(source: string, signature: string): string {
  const start = source.indexOf(signature)
  expect(start, `${signature} present`).toBeGreaterThan(-1)
  return source.slice(start, start + 1500)
}

describe('lens wiring of the camera', () => {
  it('the tele lens borrows the owner session and never logs in', () => {
    const ensure = body(camera, 'async ensureApi()')
    expect(ensure).toMatch(/borrowsLensSession\(\)/)
    expect(ensure).toMatch(/reolinkLensGroups\.ownerOf/)
  })

  it('the login reads the connection the container published', () => {
    const login = camera.slice(camera.indexOf('async ensureApi()'))
    expect(login).toMatch(/this\.connectionValue\('host'\)/)
    expect(login).toMatch(/this\.connectionValue\('password'\)/)
    expect(login).not.toMatch(/const host = this\.config\.get\('host'\)/)
  })

  it.each([
    ['registerMotionCap', "lensOwns('motion')"],
    ['registerMotionZonesCap', "lensOwns('motion')"],
    ['registerNativeObjectDetectionCap', "lensOwns('motion')"],
    ['registerIntercomIfSupported', "lensOwns('intercom')"],
    ['registerPtzIfSupported', "lensOwns('zoom')"],
  ])('%s is gated by the lens that owns the function', (name, gate) => {
    expect(body(camera, `private ${name}(`)).toContain(gate)
  })

  it('accessories belong to the lens that carries motion', () => {
    expect(body(camera, 'override getAccessoryChildren()')).toMatch(/lensOwns\('motion'\)/)
  })

  it('only the session owner mirrors the box online state', () => {
    expect(body(camera, 'override markOnline(')).toMatch(/mirrorOnline/)
  })
})

describe('multi-lens creation', () => {
  it('creates a container, not a refusal', () => {
    expect(addon).not.toContain('are not yet supported by this build')
    expect(addon).toContain('createLensContainer(')
    expect(addon).toContain('[DeviceType.Container]: ReolinkLensContainer')
    expect(addon).toContain('primaryChildPreference')
  })
})

describe('multi-lens behind a hub', () => {
  it('a channel the hub marks multifocal is adopted as a container', () => {
    expect(addon).toMatch(/channel\.isMultifocal[\s\S]{0,400}ReolinkLensContainer/)
    expect(addon).toContain('hubLensPlan(channel.channel)')
  })

  it('the tele lens never claims the hub channel slot: the wide lens receives the push', () => {
    expect(body(camera, 'private attachToHubSession()')).toMatch(/key !== 'tele'/)
  })
})
