import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { createViewerAppSourceProvider } from '../viewer-app-source.js'

describe('viewer app-source', () => {
  it('declares exactly the Viewer app, valid against the cap schema', async () => {
    const apps = await createViewerAppSourceProvider().listApps()
    expect(apps).toHaveLength(1)
    const [viewer] = apps
    expect(AppDeclarationSchema.safeParse(viewer).success).toBe(true)
    expect(viewer?.id).toBe('viewer')
    expect(viewer?.label).toEqual({ key: 'apps.viewer', fallback: 'Cameras' })
    expect(viewer?.entry).toEqual({
      kind: 'web',
      path: '/viewer/dominevo/',
      auth: 'session-cookie',
    })
    expect(viewer?.adminOnly).toBe(false)
  })

  it('declares an image icon the package really ships', async () => {
    const [viewer] = await createViewerAppSourceProvider().listApps()
    expect(viewer?.icon.kind).toBe('image')
    if (viewer?.icon.kind !== 'image') return
    expect(existsSync(resolve(__dirname, '../../', viewer.icon.asset))).toBe(true)
  })

  it('publishes no nav (its tabs stay in its own bar) and declares settings', async () => {
    const [viewer] = await createViewerAppSourceProvider().listApps()
    expect(viewer?.nav).toEqual([])
    expect(viewer?.settings?.path).toBe('/settings')
  })

  it('accepts the camera landing target the open button sends (planning#1441)', async () => {
    const [viewer] = await createViewerAppSourceProvider().listApps()
    expect(viewer?.acceptsTargets).toEqual(['camera'])
  })
})
