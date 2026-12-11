import { describe, expect, it } from 'vitest'
import { buildFileRows, buildHostRows } from '../net-model.js'
import {
  buildFileTable,
  buildHostTable,
  buildKnownHostRows,
  buildKnownHostTable,
  compareFiles,
  definitionText,
} from '../net-tables.js'
import { hostFixture, knownFixture } from './net-fixtures.js'

const hostLabels = {
  label: 'Name',
  address: 'Address',
  system: 'System',
  reach: 'Reached from',
  offers: 'Offers',
  key: 'Key',
  filterSystem: 'System',
  filterKey: 'Confirmed',
  systemName: (s: string) => s.toUpperCase(),
  keyName: (r: { keyState: string }) => (r.keyState === 'pinned' ? 'yes' : 'no'),
}

describe('the hosts table', () => {
  const rows = buildHostRows(
    [
      hostFixture({ id: 'a', label: 'Zed' }),
      hostFixture({ id: 'b', label: 'alpha', system: 'nas' }),
    ],
    [knownFixture({ hostId: 'a' })],
    undefined,
  )
  const table = buildHostTable(hostLabels)
  it('a plain column shows what the definition says, not an empty cell', () => {
    const text = definitionText(table, 'system')
    expect(rows.map(text)).toEqual(['LINUX', 'NAS'])
    expect(definitionText(table, 'offers')(rows[0]!)).toBe('ssh · sftp')
    expect(definitionText(table, 'missing')(rows[0]!)).toBeNull()
  })
  it('sorts the key column confirmed first', () => {
    const key = table.columns.find((c) => c.id === 'key')
    expect(key?.value?.(rows[0]!)).toBeLessThan(Number(key?.value?.(rows[1]!)))
  })
  it('filters on the system and on a confirmed key', () => {
    const bySystem = table.filters?.find((f) => f.id === 'system')
    expect(bySystem?.kind).toBe('enum')
    const confirmed = table.filters?.find((f) => f.id === 'key')
    expect(confirmed?.kind === 'boolean' && rows.map((r) => confirmed.test(r))).toEqual([
      true,
      false,
    ])
  })
})

describe('the files table', () => {
  const rows = buildFileRows([
    { name: 'b', kind: 'file', size: 1, modifiedAt: null },
    { name: 'a', kind: 'folder', size: null, modifiedAt: null },
  ])
  it('keeps folders before files in either direction', () => {
    const [folder, file] = [rows.find((r) => r.isFolder)!, rows.find((r) => !r.isFolder)!]
    expect(compareFiles(folder, file)).toBeLessThan(0)
    expect(compareFiles(file, folder)).toBeGreaterThan(0)
    const table = buildFileTable({
      name: 'n',
      size: 's',
      modified: 'm',
      sizeText: () => null,
      whenText: () => null,
    })
    expect(table.columns.find((c) => c.id === 'name')?.compare).toBe(compareFiles)
  })
})

describe('the confirmed keys table', () => {
  it('shows the host, the address with its port and a short fingerprint', () => {
    const rows = buildKnownHostRows([knownFixture()], (id) => (id === 'h1' ? 'Router' : id))
    const table = buildKnownHostTable({ host: 'Host', address: 'Address', key: 'Key' })
    expect(definitionText(table, 'host')(rows[0]!)).toBe('Router')
    expect(definitionText(table, 'address')(rows[0]!)).toBe('192.0.2.10:22')
    expect(definitionText(table, 'key')(rows[0]!)).toBe('ssh-ed25519 · SHA256:abcdefgh…456789')
  })
})
