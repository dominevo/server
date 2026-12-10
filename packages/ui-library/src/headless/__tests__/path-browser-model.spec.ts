import { describe, it, expect } from 'vitest'
import {
  decodePathList,
  encodePathList,
  joinPath,
  parentPath,
  pathBreadcrumb,
  removePathAt,
  appendPath,
  visiblePathRows,
} from '../path-browser-model'

describe('pathBreadcrumb', () => {
  it('has one crumb for the root', () => {
    expect(pathBreadcrumb('/')).toEqual([{ label: '/', path: '/' }])
  })
  it('walks a nested POSIX path', () => {
    expect(pathBreadcrumb('/mnt/My Media/tv')).toEqual([
      { label: '/', path: '/' },
      { label: 'mnt', path: '/mnt' },
      { label: 'My Media', path: '/mnt/My Media' },
      { label: 'tv', path: '/mnt/My Media/tv' },
    ])
  })
  it('walks a Windows drive path', () => {
    expect(pathBreadcrumb('C:\\Users\\me')).toEqual([
      { label: 'C:\\', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'me', path: 'C:\\Users\\me' },
    ])
  })
  it('ignores a trailing separator', () => {
    expect(pathBreadcrumb('/a/b/')).toEqual(pathBreadcrumb('/a/b'))
  })
})

describe('joinPath / parentPath', () => {
  it('joins with the separator of the base', () => {
    expect(joinPath('/', 'a')).toBe('/a')
    expect(joinPath('/a/', 'b')).toBe('/a/b')
    expect(joinPath('C:\\', 'x')).toBe('C:\\x')
    expect(joinPath('C:\\x', 'y')).toBe('C:\\x\\y')
  })
  it('takes the parent, stopping at the root', () => {
    expect(parentPath('/a/b')).toBe('/a')
    expect(parentPath('/a')).toBe('/')
    expect(parentPath('/')).toBe('/')
    expect(parentPath('C:\\x')).toBe('C:\\')
    expect(parentPath('C:\\')).toBe('C:\\')
  })
})

describe('lines codec', () => {
  const marked = '/mnt/My Media/tv\n\n/mnt/movies\n'
  it('round-trips a newline string byte-identically', () => {
    for (const text of [marked, '', '\n', '/a', '/a\n/b', '/a\r\n/b\r\n']) {
      expect(encodePathList(decodePathList(text, 'lines'), 'lines')).toBe(text)
    }
  })
  it('round-trips an array', () => {
    expect(decodePathList(['/a', '/b'], 'array')).toEqual(['/a', '/b'])
    expect(encodePathList(['/a', '/b'], 'array')).toEqual(['/a', '/b'])
  })
  it('shows only the non-blank rows, trimmed', () => {
    expect(visiblePathRows(decodePathList(marked, 'lines'))).toEqual([
      '/mnt/My Media/tv',
      '/mnt/movies',
    ])
  })
  it('an edit drops the blank lines and keeps the space inside a path', () => {
    const next = appendPath(decodePathList(marked, 'lines'), '/mnt/new')
    expect(encodePathList(next, 'lines')).toBe('/mnt/My Media/tv\n/mnt/movies\n/mnt/new')
    expect(encodePathList(removePathAt(decodePathList(marked, 'lines'), 0), 'lines')).toBe(
      '/mnt/movies',
    )
  })
  it('does not add a path twice', () => {
    expect(appendPath(['/a'], '/a')).toEqual(['/a'])
  })
})
