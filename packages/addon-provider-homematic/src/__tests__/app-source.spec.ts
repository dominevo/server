import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildHomematicApp } from '../app-source.js'

describe('homematic app-source', () => {
  it('declares the Homematic logo as an image icon the package ships', () => {
    const app = buildHomematicApp()
    expect(AppDeclarationSchema.safeParse(app).success).toBe(true)
    expect(app.icon.kind).toBe('image')
    if (app.icon.kind !== 'image') return
    expect(existsSync(resolve(__dirname, '../../', app.icon.asset))).toBe(true)
  })
})
