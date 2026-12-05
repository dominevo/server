/**
 * The viewer declares `KitTableController<Row>` (the shape its `DataList` reads); the plugin hands it
 * what `useDataTable` returns. This pins that the headless controller is assignable to the declared
 * shape with no cast: a field the library renames or retypes stops this file compiling.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { MeshNode } from '@dominevo/types'
import type { DataTableController } from '@dominevo/ui-library/headless'
import type { KitTableController } from '@dominevo/viewer-kit'

function asKitController(controller: DataTableController<MeshNode>): KitTableController<MeshNode> {
  return controller
}

describe('DataTableController against the plugin-declared KitTableController', () => {
  it('is assignable without a cast', () => {
    expectTypeOf<DataTableController<MeshNode>>().toMatchTypeOf<KitTableController<MeshNode>>()
    expect(typeof asKitController).toBe('function')
  })
})
