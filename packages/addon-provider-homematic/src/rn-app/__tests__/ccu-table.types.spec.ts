/**
 * The viewer declares `KitTableController<Row>`; the plugin hands it what `useDataTable` returns.
 * This pins that the headless controller is assignable with no cast.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { DataTableController } from '@dominevo/ui-library/headless'
import type { KitTableController } from '@dominevo/viewer-kit'
import type { CcuDeviceRow } from '../../ccu/ccu-schemas.js'

function asKitController(
  controller: DataTableController<CcuDeviceRow>,
): KitTableController<CcuDeviceRow> {
  return controller
}

describe('DataTableController against the plugin-declared KitTableController', () => {
  it('is assignable without a cast', () => {
    expectTypeOf<DataTableController<CcuDeviceRow>>().toMatchTypeOf<
      KitTableController<CcuDeviceRow>
    >()
    expect(typeof asKitController).toBe('function')
  })
})
