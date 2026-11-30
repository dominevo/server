/**
 * Pending fleet keeps the stored name. An answered fleet applies the rule.
 * `#id` is only for a lookup by id that has not answered.
 */
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { clearFrameworkStore, installFrameworkCatalog } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DeviceFleetProvider } from '../device-fleet'
import { DeviceName } from '../DeviceName'
import type { DeviceNameFields } from '../format-device-name'
import { useDeviceLabelById } from '../use-device-label'

const parent: DeviceNameFields = {
  id: 201,
  name: 'Porch motion sensor',
  type: 'container',
  stableId: 'p201',
  parentDeviceId: null,
}
const motion: DeviceNameFields = {
  id: 202,
  name: 'Motion',
  type: 'sensor',
  role: 'motion-sensor',
  parentDeviceId: 201,
  stableId: 'm202',
  location: 'Porch',
}
const battery: DeviceNameFields = {
  id: 203,
  name: 'Battery',
  type: 'sensor',
  role: 'battery-sensor',
  parentDeviceId: 201,
  stableId: 'b203',
}

function paint(node: ReactNode, devices: readonly DeviceNameFields[] | null): void {
  render(<DeviceFleetProvider devices={devices}>{node}</DeviceFleetProvider>)
}

function ById({ id }: { readonly id: number }): ReactNode {
  const label = useDeviceLabelById(id, 'compact')
  return <span>{label}</span>
}

describe('DeviceName', () => {
  beforeEach(() => {
    const file = path.resolve(process.cwd(), '../types/i18n/vocab/it.json')
    installFrameworkCatalog('vocab', 'it', JSON.parse(readFileSync(file, 'utf8')))
    document.documentElement.lang = 'it'
  })

  afterEach(() => {
    clearFrameworkStore()
    document.documentElement.lang = ''
  })

  it('renders the stored name while the fleet has not answered', () => {
    paint(<DeviceName device={motion} form="compact" />, null)
    expect(screen.getByText('Motion')).toBeTruthy()
    expect(screen.queryByText('#202')).toBeNull()
  })

  it('uses the fleet once it has answered', () => {
    paint(<DeviceName device={motion} form="full" />, [parent, motion, battery])
    expect(screen.getByText('Porch motion sensor · Movimento')).toBeTruthy()
  })

  it('a passed parent does not wait for the fleet', () => {
    paint(
      <DeviceName device={motion} form="nested" parent={parent} siblings={[motion, battery]} />,
      null,
    )
    expect(screen.getByText('Movimento')).toBeTruthy()
  })

  it('useDeviceLabelById is #id until the list answers, then the label', () => {
    paint(<ById id={202} />, null)
    expect(screen.getByText('#202')).toBeTruthy()
  })

  it('useDeviceLabelById names a device the list answered with', () => {
    paint(<ById id={202} />, [parent, motion, battery])
    expect(screen.getByText('Porch motion sensor')).toBeTruthy()
  })
})
