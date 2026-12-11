import { describe, expect, it } from 'vitest'
import { movieRootsOf } from '../settings.js'

const arr = (pathFrom: string, pathTo: string) => ({
  baseUrl: 'http://arr',
  apiKey: 'k',
  pathFrom,
  pathTo,
})

describe('movieRootsOf', () => {
  it('puts the scanner-walked folder roots first and leaves video roots out', () => {
    expect(
      movieRootsOf({
        movies: arr('/from', '/mapped'),
        folderRoots: ['/lib/a', '/lib/videos', '/lib/b'],
        videoRoots: ['/lib/videos'],
      }),
    ).toEqual(['/lib/a', '/lib/b', '/mapped'])
  })

  it('uses the source path only when the movie source is enabled', () => {
    expect(movieRootsOf({ movies: null, folderRoots: [], videoRoots: [] })).toEqual([])
  })

  it('falls back to the source pathFrom when no mapping is set', () => {
    expect(movieRootsOf({ movies: arr('/from', ''), folderRoots: [] })).toEqual(['/from'])
  })
})
