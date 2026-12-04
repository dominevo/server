import { describe, expect, it } from 'vitest'
import { hubMigrationEnvOf, NO_MIGRATION_ENV } from '../migrations/migration-types.js'

describe('hubMigrationEnvOf', () => {
  it('carries the installed addons directory a file host was given', () => {
    expect(hubMigrationEnvOf('/data/addons')).toEqual({ addonsDir: '/data/addons' })
  })

  it('reads an absent directory as null, the same env as no migration env', () => {
    expect(hubMigrationEnvOf(undefined)).toEqual(NO_MIGRATION_ENV)
  })
})
