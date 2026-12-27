/** The reason a condition stays unknown, from what the page knows of its devices. */
import type { AutomationWhen } from '@dominevo/types'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { tilesOf } from '../../__fixtures__/addon-widgets'
import { lampOn, lockUnknown } from '../../__fixtures__/tiles'
import { PageTilesContext, type TileRead } from '../../data/page-tiles'
import { useWhyUnknown } from '../use-why-unknown'

const WHEN: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }

function whyWith(read: TileRead): string {
  const { result } = renderHook(() => useWhyUnknown(), {
    wrapper: ({ children }) => (
      <PageTilesContext.Provider value={tilesOf(read)}>{children}</PageTilesContext.Provider>
    ),
  })
  return result.current(WHEN)
}

describe('why a condition is not known', () => {
  it('names the device that does not answer', () => {
    const tile = lockUnknown(101)
    expect(whyWith({ status: 'ok', tile })).toBe(`${tile.name} · ${tile.stateText.text}`)
  })

  it('says a device is not there, and blames none when all of them answer', () => {
    expect(whyWith({ status: 'gone' })).toMatch(/no longer there/)
    expect(whyWith({ status: 'ok', tile: lampOn(101) })).toMatch(/could not read/)
  })
})
