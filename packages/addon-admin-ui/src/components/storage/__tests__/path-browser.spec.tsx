/// <reference types="@testing-library/jest-dom" />

import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

const browseQuery = vi.fn()
const listAllowedRootsQuery = vi.fn()
const createDirMutate = vi.fn()

import { PathBrowserView } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { nodePathSource } from '../node-path-source'

// The storage-location flow: the shared view over the node's disk, as the form mounts it.
function PathBrowser({
  nodeId,
  value,
  onChange,
}: {
  readonly nodeId: string
  readonly value: string
  readonly onChange: (path: string) => void
}) {
  const source = useMemo(
    () =>
      nodePathSource(
        {
          filesystemBrowse: {
            browse: { query: browseQuery },
            listAllowedRoots: { query: listAllowedRootsQuery },
            createDir: { mutate: createDirMutate },
          },
        },
        nodeId,
      ),
    [nodeId],
  )
  return <PathBrowserView source={source} value={value} onChange={onChange} />
}

const ROOT_LISTING = {
  path: '/',
  entries: [
    { name: 'proc', path: '/proc' },
    { name: 'recordings-high', path: '/recordings-high' },
    { name: 'mnt', path: '/mnt' },
    { name: 'recordings', path: '/recordings' },
  ],
  freeBytes: 220_000_000_000,
  totalBytes: 506_000_000_000,
}

describe('PathBrowser chips', () => {
  beforeEach(() => {
    browseQuery.mockReset()
    listAllowedRootsQuery.mockReset()
    createDirMutate.mockReset()
  })

  it('suggests the real directories that exist at / on the selected node', async () => {
    browseQuery.mockImplementation(({ path }: { path: string }) =>
      path === '/' ? Promise.resolve(ROOT_LISTING) : Promise.reject(new Error('unexpected')),
    )
    listAllowedRootsQuery.mockResolvedValue(['/mnt'])

    render(<PathBrowser nodeId="hub" value="" onChange={vi.fn()} />)

    await waitFor(() => expect(screen.getByRole('button', { name: '/recordings' })).toBeVisible())
    expect(screen.getByRole('button', { name: '/recordings-high' })).toBeVisible()
    expect(screen.getByRole('button', { name: '/mnt' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '/proc' })).toBeNull()
  })

  it('never overwrites the stored path just by opening the browser', async () => {
    browseQuery.mockImplementation(({ path }: { path: string }) =>
      Promise.resolve(path === '/' ? ROOT_LISTING : { ...ROOT_LISTING, path, entries: [] }),
    )
    listAllowedRootsQuery.mockResolvedValue(['/mnt'])
    const onChange = vi.fn()

    render(<PathBrowser nodeId="hub" value="/recordings-high/cam1" onChange={onChange} />)

    await waitFor(() => expect(screen.getByRole('button', { name: '/recordings' })).toBeVisible())
    expect(onChange).not.toHaveBeenCalled()
  })

  // A node still running a framework that confines browsing to the write roots
  // answers `/` with a refusal. The picker must keep working exactly as it did.
  it('falls back to the allowed roots when the node refuses to list /', async () => {
    browseQuery.mockImplementation(({ path }: { path: string }) =>
      path === '/'
        ? Promise.reject(new Error('path "/" is not within an allowed root'))
        : Promise.resolve({ ...ROOT_LISTING, path, entries: [] }),
    )
    listAllowedRootsQuery.mockResolvedValue(['/mnt', '/Volumes', '/media', '/home/dominevo'])

    render(<PathBrowser nodeId="hub" value="" onChange={vi.fn()} />)

    await waitFor(() => expect(screen.getByRole('button', { name: '/mnt' })).toBeVisible())
    expect(screen.getByRole('button', { name: '/Volumes' })).toBeVisible()
    expect(screen.getByRole('button', { name: '/home/dominevo' })).toBeVisible()
  })

  it('degrades to manual entry when the node hosts no browse provider', async () => {
    browseQuery.mockRejectedValue(new Error('Capability "filesystem-browse" not available on node'))
    listAllowedRootsQuery.mockRejectedValue(
      new Error('Capability "filesystem-browse" not available on node'),
    )

    render(<PathBrowser nodeId="macmini" value="" onChange={vi.fn()} />)

    await waitFor(() => expect(screen.getByText(/can't be browsed remotely/i)).toBeVisible())
    expect(screen.getByPlaceholderText('/absolute/path')).toBeVisible()
  })

  it('makes the same calls as the form always did: `/` for the chips, then the stored path', async () => {
    browseQuery.mockImplementation(({ path }: { path: string }) =>
      Promise.resolve(path === '/' ? ROOT_LISTING : { ...ROOT_LISTING, path, entries: [] }),
    )
    render(<PathBrowser nodeId="macmini" value="/recordings-high/cam1" onChange={vi.fn()} />)

    await waitFor(() => expect(browseQuery).toHaveBeenCalledTimes(2))
    expect(browseQuery.mock.calls.map(([input]) => input)).toEqual([
      { nodeId: 'macmini', path: '/' },
      { nodeId: 'macmini', path: '/recordings-high/cam1' },
    ])
    expect(listAllowedRootsQuery).not.toHaveBeenCalled()
  })

  it('creates a folder under the browsed path, then lists it and selects it', async () => {
    browseQuery.mockImplementation(({ path }: { path: string }) =>
      Promise.resolve(path === '/' ? ROOT_LISTING : { ...ROOT_LISTING, path, entries: [] }),
    )
    createDirMutate.mockResolvedValue({ ok: true })
    const onChange = vi.fn()
    render(<PathBrowser nodeId="hub" value="/recordings" onChange={onChange} />)
    await waitFor(() => expect(screen.getByText(/free \//)).toBeVisible())

    fireEvent.change(screen.getByPlaceholderText('new folder'), { target: { value: 'cam2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(createDirMutate).toHaveBeenCalledWith({ nodeId: 'hub', path: '/recordings/cam2' }),
    )
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('/recordings'))
  })
})
