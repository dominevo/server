// @vitest-environment jsdom
/**
 * A `node-path` field: the stored value keeps its shape (a string, a `string[]`, one path per line),
 * the folder dialog picks from the host's source for the field's node, and without a host source the
 * field is plain text.
 */
import type { ConfigNodePathField } from '@dominevo/types'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { FormField } from '../config-form-field'
import { NodePathSourceProvider } from '../../contexts/node-path-source'
import type { PathListing, PathSource } from '../../headless/path-browser-model'

beforeAll(() => {
  // jsdom does not implement <dialog>.showModal()/close(); stub them so the Dialog primitive runs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
  }
})

const TREE: Readonly<Record<string, readonly string[]>> = {
  '/': ['media', 'mnt'],
  '/media': ['My Shows', 'tv'],
}

function listing(path: string): PathListing {
  return {
    path,
    entries: (TREE[path] ?? []).map((name) => ({
      name,
      path: `${path === '/' ? '' : path}/${name}`,
    })),
    freeBytes: 1_000_000_000,
    totalBytes: 2_000_000_000,
  }
}

function makeSource(): PathSource {
  return {
    roots: async () => ['/media', '/mnt'],
    browse: async (path) => listing(path),
  }
}

const single: ConfigNodePathField = {
  type: 'node-path',
  key: 'seriesPathTo',
  label: 'Path on this hub',
  node: { kind: 'hub' },
  list: false,
  pick: 'directory',
}
const lines: ConfigNodePathField = {
  type: 'node-path',
  key: 'folderRoots',
  label: 'Folders to walk',
  node: { kind: 'hub' },
  list: true,
  listStorage: 'lines',
  pick: 'directory',
}
const array: ConfigNodePathField = { ...lines, key: 'paths', listStorage: 'array' }

function renderField(
  field: ConfigNodePathField,
  values: Record<string, unknown>,
  onChange = vi.fn(),
  sourceFor: ((nodeId: string) => PathSource | null) | null = () => makeSource(),
) {
  const ui = <FormField field={field} values={values} onChange={onChange} />
  render(
    sourceFor ? <NodePathSourceProvider sourceFor={sourceFor}>{ui}</NodePathSourceProvider> : ui,
  )
  return onChange
}

async function pick(root: string, buttonName: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: buttonName }))
  const dialog = await screen.findByRole('dialog', { hidden: true })
  fireEvent.click(await within(dialog).findByRole('button', { name: root, hidden: true }))
  const select = within(dialog).getByRole('button', { name: 'Select', hidden: true })
  // Navigation reports the path once the listing has answered.
  await waitFor(() => expect((select as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(select)
}

describe('node-path field with a host source', () => {
  it('never reports a change by being drawn or by opening the dialog', async () => {
    const onChange = renderField(single, { seriesPathTo: '/media/tv' })
    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }))
    await screen.findByRole('dialog', { hidden: true })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a single path: browse, pick a root, Select commits it under the field key', async () => {
    const onChange = renderField(single, { seriesPathTo: '' })
    await pick('/mnt', 'Browse…')
    expect(onChange).toHaveBeenCalledWith('seriesPathTo', '/mnt')
  })

  it('lines storage shows the non-blank rows and keeps a path with a space', () => {
    renderField(lines, { folderRoots: '/mnt/My Media/tv\n\n/mnt/movies\n' })
    expect(screen.getByText('/mnt/My Media/tv')).toBeTruthy()
    expect(screen.getByText('/mnt/movies')).toBeTruthy()
  })

  it('lines storage: removing a row writes the remaining lines, no blank line', () => {
    const onChange = renderField(lines, { folderRoots: '/mnt/My Media/tv\n\n/mnt/movies\n' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove /mnt/My Media/tv' }))
    expect(onChange).toHaveBeenCalledWith('folderRoots', '/mnt/movies')
  })

  it('lines storage: adding a folder appends one line', async () => {
    const onChange = renderField(lines, { folderRoots: '/mnt/My Media/tv\n' })
    await pick('/mnt', 'Add folder…')
    expect(onChange).toHaveBeenCalledWith('folderRoots', '/mnt/My Media/tv\n/mnt')
  })

  it('array storage reads and writes a string[]', async () => {
    const onChange = renderField(array, { paths: ['/a', '/b'] })
    fireEvent.click(screen.getByRole('button', { name: 'Remove /a' }))
    expect(onChange).toHaveBeenCalledWith('paths', ['/b'])
  })

  it('asks the host for the node another field holds, else the hub', () => {
    const sourceFor = vi.fn(() => makeSource())
    const bound: ConfigNodePathField = { ...single, node: { kind: 'field', key: 'nodeId' } }
    const { unmount } = render(
      <NodePathSourceProvider sourceFor={sourceFor}>
        <FormField field={bound} values={{ nodeId: 'macmini' }} onChange={vi.fn()} />
      </NodePathSourceProvider>,
    )
    expect(sourceFor).toHaveBeenLastCalledWith('macmini')
    unmount()
    render(
      <NodePathSourceProvider sourceFor={sourceFor}>
        <FormField field={bound} values={{}} onChange={vi.fn()} />
      </NodePathSourceProvider>,
    )
    expect(sourceFor).toHaveBeenLastCalledWith('hub')
  })
})

describe('node-path field without a host source', () => {
  it('a single path is a text input', () => {
    const onChange = renderField(single, { seriesPathTo: '/a' }, vi.fn(), null)
    fireEvent.change(screen.getByDisplayValue('/a'), { target: { value: '/b' } })
    expect(onChange).toHaveBeenCalledWith('seriesPathTo', '/b')
    expect(screen.queryByRole('button', { name: 'Browse…' })).toBeNull()
  })

  it('a lines list is a textarea that keeps the stored text as is', async () => {
    const stored = '/mnt/My Media/tv\n\n/mnt/movies\n'
    const onChange = renderField(lines, { folderRoots: stored }, vi.fn(), null)
    const box = screen.getByRole('textbox')
    expect((box as HTMLTextAreaElement).value).toBe(stored)
    fireEvent.change(box, { target: { value: `${stored}/new` } })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('folderRoots', `${stored}/new`))
  })

  it('the lines textarea says the format', () => {
    renderField(lines, { folderRoots: '' }, vi.fn(), null)
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe(
      'One absolute path per line',
    )
  })
})
