import { describe, expect, it } from 'vitest'
import { planePath, reasonOfBody } from '../net-transfer.js'
import { popRoute, pushRoute, replaceTop, topRoute } from '../net-routes.js'

describe('the byte plane path', () => {
  it('encodes every segment and the path, so a name cannot escape its place', () => {
    expect(planePath('download', { hostId: 'h 1', shareId: 's/2', path: 'a b/c&d.txt' })).toBe(
      '/addon/net-tools/download/h%201/s%2F2?path=a%20b%2Fc%26d.txt',
    )
    expect(
      planePath('upload', { hostId: 'h', shareId: 's', path: 'x' }).startsWith(
        '/addon/net-tools/upload/h/s?',
      ),
    ).toBe(true)
  })
})

describe('a refusal from the plane', () => {
  it('names the reason the plane gave', () => {
    expect(reasonOfBody(409, '{"reason":"exists"}')).toBe('exists')
  })
  it('falls back to the status when the body names none or is not JSON', () => {
    expect(reasonOfBody(502, '{"x":1}')).toBe('http-502')
    expect(reasonOfBody(500, '<html>')).toBe('http-500')
    expect(reasonOfBody(500, '{"reason":""}')).toBe('http-500')
  })
})

describe('the route stack', () => {
  it('pushes, pops and replaces without mutating the stack it was given', () => {
    const empty = [] as const
    const one = pushRoute(empty, 'a')
    const two = pushRoute(one, 'b')
    expect(empty).toEqual([])
    expect(topRoute(two)).toBe('b')
    expect(popRoute(two)).toEqual(['a'])
    expect(replaceTop(two, 'c')).toEqual(['a', 'c'])
    expect(topRoute(popRoute(popRoute(two)))).toBeNull()
    expect(popRoute(empty)).toEqual([])
  })
})
