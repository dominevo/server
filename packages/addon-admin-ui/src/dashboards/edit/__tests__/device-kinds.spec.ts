import { afterEach, expect, it, vi } from 'vitest'
import { listed } from '../../__fixtures__/addon-widgets'
import { deviceKindsOf } from '../device-kinds'

const askFor = (...deviceTypes: readonly string[]) =>
  deviceKindsOf(
    listed({
      requires: {
        deviceContext: true,
        integrationContext: false,
        ...(deviceTypes.length > 0 && { deviceTypes }),
      },
    }),
  )

afterEach(() => void vi.restoreAllMocks())

it('offers the kinds the widget names, and every kind when it names none', () => {
  expect(askFor('camera')).toEqual(['camera'])
  expect(askFor()).toBeUndefined()
})

it('ignores a kind it does not know, and says so', () => {
  const said = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
  expect(askFor('camera', 'teleporter')).toEqual(['camera'])
  expect(said).toHaveBeenLastCalledWith(expect.stringContaining('teleporter'))
  // An empty list of devices would leave a widget nobody can add.
  expect(askFor('teleporter')).toBeUndefined()
})
