// @vitest-environment jsdom
/**
 * The media app's section bar is the kit's `AppSections` (Home · Series · Movies · Videos, opening
 * on the route's section); the app draws no bar of its own.
 */
import { createElement } from 'react'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MediaBrowseRoot } from '../MediaBrowseRoot.js'
import { restoredSections } from './host-stubs/viewer-kit.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  restoredSections.clear()
})

const here = dirname(fileURLToPath(import.meta.url))
const rnApp = join(here, '..')

describe('media app sections', () => {
  it('renders AppSections with the four sections in order, opening on the route section', async () => {
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }))
    await waitFor(() => expect(fakeHost.appSections).not.toBeNull())
    expect(screen.getByTestId('app-sections')).toBeTruthy()
    expect(fakeHost.appSections).toEqual({
      ids: ['home', 'series', 'movies', 'videos'],
      labels: ['Home', 'Series', 'Movies', 'Videos'],
      icons: ['house', 'monitor', 'clapperboard', 'video'],
      initial: 'home',
    })
  })

  it('a deep link opens on its section, and switching a section retitles the shell bar', async () => {
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'series' } } }))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Series' }))
    expect(fakeHost.appSections?.initial).toBe('series')
    fireEvent.click(screen.getByRole('tab', { name: 'Movies' }))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
    expect(fakeHost.navCalls.filter((c) => c.method === 'setParams')).toEqual([])
  })

  it('a requested section beats the one remembered; no request resumes the remembered one', async () => {
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }))
    fireEvent.click(screen.getByRole('tab', { name: 'Movies' }))
    cleanup()
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'series' } } }))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Series' }))
    cleanup()
    mountScreen(createElement(MediaBrowseRoot, { route: { params: { section: 'home' } } }))
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
  })

  it('MediaCapsule is gone: no file, no reference', () => {
    expect(existsSync(join(rnApp, 'components', 'MediaCapsule.tsx'))).toBe(false)
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? e.name === '__tests__'
            ? []
            : walk(join(dir, e.name))
          : /\.(ts|tsx)$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      )
    for (const file of walk(rnApp)) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/MediaCapsule|MEDIA_CAPSULE|capsule/i)
    }
  })
})
