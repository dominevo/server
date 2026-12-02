import { describe, expect, it } from 'vitest'
import { findDevicePathLiterals } from '../check-device-path-single-builder'

describe('check-device-path-single-builder', () => {
  it('flags a hand-built device page path', () => {
    expect(findDevicePathLiterals('navigate(`/devices/${String(id)}`)')).toHaveLength(1)
    expect(findDevicePathLiterals("go('/devices/' + id)")).toHaveLength(1)
    expect(findDevicePathLiterals('const u = `${base}/devices/${id}`')).toHaveLength(1)
  })

  it('accepts the builder, comments and a marked vendor path', () => {
    expect(findDevicePathLiterals('navigate(devicePath(id))')).toHaveLength(0)
    expect(findDevicePathLiterals(' * opens `/devices/${id}` — prose')).toHaveLength(0)
    expect(
      findDevicePathLiterals('`${base}/devices/${id}/x` // device-path-ok: vendor REST'),
    ).toHaveLength(0)
  })
})
