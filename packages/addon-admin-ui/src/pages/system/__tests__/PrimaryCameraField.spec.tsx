/** The "Primary camera" rows and the linked-cameras choice of a rule (planning#1249). */
import type { NcPrimaryCamera } from '@dominevo/types'
import { selectOption, selectRows } from '@dominevo/ui-library/testing'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithTemplateHub } from '../../../test-setup/device-template-hub'
import { ruleScopeDraftOf } from '../rule-scope-model'

interface FakeRead {
  readonly data: unknown
  readonly isError: boolean
  readonly refetch: () => Promise<void>
}
const refetch = vi.fn(async () => undefined)
const read = (data: unknown, isError = false): FakeRead => ({ data, isError, refetch })

const [HALL, PORCH, YARD, LOCK, DOOR] = [1, 2, 3, 10, 11]
const device = (id: number, name: string, type: string) => ({
  id,
  name,
  type,
  stableId: `demo:${String(id)}`,
  isCamera: type === 'camera',
  parentDeviceId: null,
})
const FLEET = [
  device(HALL, 'Hall', 'camera'),
  device(PORCH, 'Porch', 'camera'),
  device(YARD, 'Yard', 'camera'),
  device(LOCK, 'Front lock', 'lock'),
  device(DOOR, 'Garage door', 'cover'),
]
const LINKS = [
  { deviceId: HALL, devices: [{ deviceId: LOCK }, { deviceId: DOOR }] },
  { deviceId: PORCH, devices: [{ deviceId: LOCK }] },
  { deviceId: YARD, devices: [] },
]
let fleet = read(FLEET)
let links = read(LINKS)
let settings: unknown = null
const byCaps = vi.fn(async (_input: { readonly capNames: readonly string[] }) => [LOCK, DOOR])

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useDeviceManagerListAll: () => fleet,
  useDeviceManagerGetLinkedDevicesBatch: () => links,
  useAddonSettingsGetScopedSettings: () => ({ data: settings }),
  useSystem: () => ({
    trpcClient: { deviceManager: { listDeviceIdsByCaps: { query: byCaps } } },
  }),
}))

import { LinkedCamerasSelect } from '../LinkedCamerasSelect'
import { PrimaryCameraField } from '../PrimaryCameraField'

const EVERY = ruleScopeDraftOf<number>([], [])
const onChange = vi.fn()
const draw = (value?: readonly NcPrimaryCamera[], scope = EVERY) =>
  render(
    renderWithTemplateHub(
      <PrimaryCameraField
        scope={scope}
        sensorKinds={undefined}
        value={value}
        onChange={onChange}
      />,
    ),
  )
const rowOf = async (id: number) => within(await screen.findByTestId(`rule-primary-camera-${id}`))

beforeEach(() => {
  fleet = read(FLEET)
  links = read(LINKS)
  settings = null
  vi.clearAllMocks()
  byCaps.mockResolvedValue([LOCK, DOOR])
})
afterEach(cleanup)

describe('the primary camera', () => {
  it('has one row per device several cameras see: its name, how many, and which one leads', async () => {
    draw()
    const lock = await rowOf(LOCK)
    expect(lock.getByText('Front lock')).toBeTruthy()
    expect(lock.getByText('· 2 cameras')).toBeTruthy()
    const select = lock.getByRole('combobox', { name: 'Primary camera of Front lock' })
    expect(selectRows(select).map((row) => row.label)).toEqual([
      'Automatic (Hall)',
      'Hall',
      'Porch',
    ])
    expect(screen.queryByTestId(`rule-primary-camera-${DOOR}`)).toBeNull()
  })

  it('writes the choice, and Automatic takes it off, down to an empty list', async () => {
    const first = draw()
    selectOption((await rowOf(LOCK)).getByRole('combobox'), String(PORCH))
    expect(onChange).toHaveBeenLastCalledWith([{ deviceId: LOCK, cameraId: PORCH }])
    first.unmount()
    draw([{ deviceId: LOCK, cameraId: PORCH }])
    selectOption((await rowOf(LOCK)).getByRole('combobox'), '')
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('warns when the chosen camera is no longer linked, and names the one used meanwhile', async () => {
    draw([{ deviceId: LOCK, cameraId: YARD }])
    const lock = await rowOf(LOCK)
    const text = 'Yard is no longer linked to this device. For now Hall is used.'
    expect(lock.getByRole('combobox', { description: text }).textContent).toContain('Yard')
  })

  it('draws nothing at all when no device has several cameras', async () => {
    draw(undefined, ruleScopeDraftOf<number>([DOOR], []))
    expect(screen.getByRole('status')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('rule-primary-camera')).toBeNull())
  })

  it('says that it is still reading, never that there is none', async () => {
    links = read(undefined)
    draw([{ deviceId: LOCK, cameraId: PORCH }])
    await waitFor(() => expect(byCaps).toHaveBeenCalled())
    expect(screen.getByRole('status').textContent).toContain('Reading which cameras')
  })

  it('a failed read says so, shows the saved choices alone, and keeps the others on a change', async () => {
    links = read(undefined, true)
    draw([
      { deviceId: LOCK, cameraId: PORCH },
      { deviceId: 77, cameraId: 78 },
    ])
    const lock = await rowOf(LOCK)
    expect(screen.getByRole('alert').textContent).toContain('the choices stay saved')
    expect(screen.queryByTestId(`rule-primary-camera-${DOOR}`)).toBeNull()
    selectOption(lock.getByRole('combobox'), '')
    expect(onChange).toHaveBeenLastCalledWith([{ deviceId: 77, cameraId: 78 }])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalled()
  })

  it('a camera missing from the answer is a failed read, not an unlinked camera', async () => {
    links = read(LINKS.slice(0, 1))
    draw([{ deviceId: LOCK, cameraId: PORCH }])
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByText(/no longer linked/)).toBeNull()
  })
})

describe('the linked cameras of a rule', () => {
  const FORM = (value: string) => ({
    sections: [
      { id: 's', title: 's', fields: [{ type: 'select', key: 'linkedCamerasDefault', value }] },
    ],
  })
  const trigger = () => screen.getByTestId('rule-media-linked-cameras')

  it('an absent value names what the hub does, and choosing it stores nothing', () => {
    settings = FORM('mosaic')
    render(renderWithTemplateHub(<LinkedCamerasSelect value={undefined} onChange={onChange} />))
    expect(trigger().textContent).toBe('As the hub (mosaic)')
    selectOption(trigger(), 'each')
    expect(onChange).toHaveBeenLastCalledWith('each')
  })

  it('a stored value is shown as stored, and the hub is not guessed while unknown', () => {
    render(renderWithTemplateHub(<LinkedCamerasSelect value="mosaic" onChange={onChange} />))
    expect(trigger().textContent).toBe('Mosaic')
    expect(selectRows(trigger())[0]?.label).toBe('As the hub')
    selectOption(trigger(), '')
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })
})
