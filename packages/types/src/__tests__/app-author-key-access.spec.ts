/** Who may read and change the keys of app authors. */
import { describe, expect, it } from 'vitest'
import { appsCapability } from '../capabilities/apps.cap.js'
import { METHOD_ACCESS_MAP } from '../generated/method-access-map.js'

describe('the methods about the keys of app authors', () => {
  it.each([
    'listAuthorKeys',
    'acceptAuthorKey',
    'forgetAuthorKey',
  ] as const)('%s is for administrators only', (method) => {
    expect(appsCapability.methods[method].auth).toBe('admin')
    expect(METHOD_ACCESS_MAP[`apps.${method}`]).toMatchObject({ role: 'admin', adminGate: true })
  })
})
