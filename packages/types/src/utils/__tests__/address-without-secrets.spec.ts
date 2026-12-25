import { describe, expect, it } from 'vitest'
import { addressWithoutSecrets } from '../address-without-secrets.js'

describe('addressWithoutSecrets', () => {
  it.each([
    [
      'https://hub.example:4443/addon/x/link/file/m%3A7?u=ann&exp=9&sig=abc',
      'https://hub.example:4443/addon/x/link/file/m%3A7',
    ],
    ['http://user:pw@tv.example/a.mp4#t=3', 'http://tv.example/a.mp4'],
    ['http://tv.example/a.mp4', 'http://tv.example/a.mp4'],
    ['spotify:track:1?x=2', 'spotify:track:1?x=2'],
    ['u1', 'u1'],
  ])('%s', (address, left) => {
    expect(addressWithoutSecrets(address)).toBe(left)
  })
})
