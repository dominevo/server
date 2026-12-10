import { describe, it, expect } from 'vitest'
import {
  hydrateSchema,
  isConfigNodePathField,
  type ConfigField,
  type ConfigNodePathField,
  type ConfigUISchema,
} from '../interfaces/config-ui.js'

const listField: ConfigNodePathField = {
  type: 'node-path',
  key: 'folderRoots',
  label: 'Folders',
  node: { kind: 'hub' },
  list: true,
  listStorage: 'lines',
  pick: 'directory',
}

const singleField: ConfigField = {
  type: 'node-path',
  key: 'seriesPathTo',
  label: 'Path',
  node: { kind: 'field', key: 'nodeId' },
  list: false,
  pick: 'directory',
  allowCreate: true,
}

describe('node-path field', () => {
  it('is recognised by its guard and by nothing else', () => {
    expect(isConfigNodePathField(listField)).toBe(true)
    expect(isConfigNodePathField(singleField)).toBe(true)
    expect(isConfigNodePathField({ type: 'text' })).toBe(false)
  })

  it('hydrates a stored newline string unchanged: trailing newline, blank line, a space in a path', () => {
    const stored = '/mnt/My Media/tv\n\n/mnt/movies\n'
    const schema: ConfigUISchema = {
      sections: [{ id: 's', title: 'S', fields: [listField, singleField] }],
    }
    const hydrated = hydrateSchema(schema, {
      folderRoots: stored,
      seriesPathTo: '/mnt/tv',
    })
    const [list, single] = hydrated.sections[0]!.fields
    expect(list).toMatchObject({ type: 'node-path', value: stored })
    expect(single).toMatchObject({ type: 'node-path', value: '/mnt/tv' })
  })

  it('does not touch the keychain marker or the array widget: no `storage`, no `multiple`', () => {
    const hydrated = hydrateSchema(
      { sections: [{ id: 's', title: 'S', fields: [listField] }] },
      { folderRoots: 'a\nb' },
    )
    const field = hydrated.sections[0]!.fields[0]!
    expect(field).toMatchObject({ value: 'a\nb', listStorage: 'lines' })
    expect('storage' in field).toBe(false)
    expect('multiple' in field).toBe(false)
  })
})
