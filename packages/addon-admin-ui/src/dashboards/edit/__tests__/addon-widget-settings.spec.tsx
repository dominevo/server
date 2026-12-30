/** The settings of a widget of an addon: the form its schema draws, and nothing it did not ask. */
import type { WidgetMetadataEntry } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { render } from '../../__fixtures__/in-host'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addonWidget, listed } from '../../__fixtures__/addon-widgets'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { AddonWidgetSettings } from '../AddonWidgetSettings'
import type { WidgetContent } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const form = vi.hoisted(() => ({ broken: false }))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const library = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...library,
    useTrpcClient: () => ({
      deviceTiles: { listSections: { query: async () => NO_CONTAINERS } },
    }),
    ConfigFormBuilder: (props: ComponentProps<typeof library.ConfigFormBuilder>) => {
      if (form.broken) throw new Error('boom')
      return <library.ConfigFormBuilder {...props} />
    },
    DeviceValuePicker: (props: {
      fixedTypes?: readonly string[]
      onChange: (picked: { deviceId: number }) => void
    }) => (
      <button
        type="button"
        title={props.fixedTypes?.join()}
        onClick={() => props.onChange({ deviceId: 102 })}
      >
        Pick 102
      </button>
    ),
  }
})

const SCHEMA: NonNullable<WidgetMetadataEntry['configSchema']> = {
  sections: [
    {
      id: 'main',
      title: 'Main',
      fields: [
        { type: 'text', key: 'city', label: 'City' },
        { type: 'boolean', key: 'seconds', label: 'Seconds' },
      ],
    },
  ],
}
const EDITING = {
  callerId: 'alice',
  dashboardId: 'dash1',
  isAdmin: true,
  breakpoint: 'desktop',
} as const
const NEEDS_DEVICE = { deviceContext: true, integrationContext: false }

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function open(entry: WidgetMetadataEntry, widget = addonWidget('clock001', [101], { kept: 1 })) {
  const onDone = vi.fn<(change: WidgetContent) => void>()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddonWidgetSettings
        widget={widget}
        entry={entry}
        name="Clock"
        ownName="Clock"
        pages={[]}
        editing={EDITING}
        onDone={onDone}
        onClose={() => undefined}
      />
    </QueryClientProvider>,
  )
  return () => {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    return onDone.mock.lastCall?.[0]
  }
}

it('stores what was typed, next to what the form does not know', () => {
  const done = open(listed({ configSchema: SCHEMA }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rome' } })
  expect(done()).toMatchObject({ config: { kept: 1, city: 'Rome' }, devices: [101] })
})

it('asks for a device only when the widget needs one', () => {
  open(listed({ configSchema: SCHEMA }))
  expect(screen.queryByRole('button', { name: 'Pick 102' })).toBeNull()
  cleanup()
  const done = open(listed({ requires: NEEDS_DEVICE }))
  fireEvent.click(screen.getByRole('button', { name: 'Pick 102' }))
  expect(done()?.devices).toEqual([102])
})

it('says why there are no settings when they cannot be read, and keeps what is stored', () => {
  const broken: WidgetMetadataEntry = Object.assign(listed({ requires: NEEDS_DEVICE }), {
    configSchema: { sections: 'broken' },
  })
  const done = open(broken)
  expect(screen.getByRole('alert').textContent).toContain('settings of this widget cannot be read')
  expect(vi.mocked(console.warn).mock.calls[0]?.join(' ')).toContain('demo/clock')
  expect(done()).toMatchObject({ config: { kept: 1 }, devices: [101] })
})

it('stores nothing for a value that was left undefined: a dashboard is JSON', () => {
  const widget = addonWidget('clock001', [101], { kept: 1, city: undefined })
  expect(open(listed({ configSchema: SCHEMA }), widget)()?.config).toStrictEqual({ kept: 1 })
})

it('draws a form that broke again once the addon declares another one', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const settings = (configSchema: typeof SCHEMA) => (
    <AddonWidgetSettings
      widget={addonWidget('clock001')}
      entry={listed({ configSchema })}
      name="Clock"
      ownName="Clock"
      pages={[]}
      editing={EDITING}
      onDone={() => undefined}
      onClose={() => undefined}
    />
  )
  form.broken = true
  const { rerender } = render(settings(SCHEMA))
  form.broken = false
  rerender(settings(SCHEMA))
  expect(screen.getByRole('alert')).toBeTruthy()
  rerender(settings({ sections: [...SCHEMA.sections] }))
  expect(screen.getByRole('textbox')).toBeTruthy()
})

it('offers another device of the kinds it is for only', () => {
  open(listed({ requires: { ...NEEDS_DEVICE, deviceTypes: ['camera'] } }))
  expect(screen.getByRole('button', { name: 'Pick 102' }).title).toBe('camera')
})
