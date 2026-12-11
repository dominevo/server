import { describe, expect, it } from 'vitest'
import { folderItems } from '../folder-items.js'
import { seasonOfFolder } from '../sidecars.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}

async function seriesOf(paths: string[]) {
  const out = await folderItems('/lib', paths, NO_DISK)
  return out.filter((item) => item.kind === 'series')
}

describe('series folder shapes', () => {
  it('strips a leading [SUB-ITA] tag from the series folder', async () => {
    const series = await seriesOf(['/lib/[SUB-ITA] Alpha Beat/Season 01/Zed - S01E01.mp4'])
    expect(series.map((s) => s.title)).toEqual(['Alpha Beat'])
  })

  it('strips a trailing (ITA) tag from the series folder', async () => {
    const series = await seriesOf(['/lib/Alpha Beat (ITA)/Season 01/Zed - S01E01.mp4'])
    expect(series.map((s) => s.title)).toEqual(['Alpha Beat'])
  })

  it('reads a season folder with a language tag as a season, its parent as the series', async () => {
    expect(seasonOfFolder('Stagione 2 - SUBITA')).toBe(2)
    expect(seasonOfFolder('Stagione 3')).toBe(3)
    const out = await folderItems(
      '/lib',
      ['/lib/Alpha Beat/Stagione 2 - SUBITA/Alpha Beat - S02E01.mp4'],
      NO_DISK,
    )
    expect(out.filter((i) => i.kind === 'series').map((s) => s.title)).toEqual(['Alpha Beat'])
    expect(out.find((i) => i.kind === 'episode')?.seasonNumber).toBe(2)
  })

  it('takes the series from an episode-style folder name, before the SxE token', async () => {
    for (const name of ['Alpha Beat – 3×01 – ITA', 'Alpha Beat - 3x01 - ITA']) {
      const series = await seriesOf([`/lib/${name}/Zed - S03E01.mp4`])
      expect(series.map((s) => s.title)).toEqual(['Alpha Beat'])
    }
  })

  it('reads a year suffix off the folder name', async () => {
    const series = await seriesOf(['/lib/Gamma Run 2014/Season 01/Zed - S01E01.mp4'])
    expect(series[0]?.title).toBe('Gamma Run')
    expect(series[0]?.year).toBe(2014)
  })
})
