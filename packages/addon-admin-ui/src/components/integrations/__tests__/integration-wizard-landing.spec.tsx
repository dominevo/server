// @vitest-environment jsdom
/**
 * Where the REAL wizard ends. A host that stays on its own page (the Devices Add flow) passes
 * `onLanding` and takes the landing as its own modal; without it the wizard navigates to the
 * integration page, as the Integrations catalog expects.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfigUISchema } from '../../../types/config-ui'

const schema: ConfigUISchema = {
  sections: [
    {
      id: 'connection',
      title: 'Controller',
      columns: 1,
      fields: [
        { type: 'text', key: 'host', label: 'Host', placeholder: '192.0.2.20' },
        { type: 'password', key: 'systemPassword', label: 'System password' },
      ],
    },
  ],
}

const calls = vi.hoisted(() => ({
  createInstance: [] as unknown[],
  createAnswer: { id: 'int_0042' } as Record<string, unknown>,
  discover: [] as unknown[],
  discoveryMode: 'manual',
  navigated: [] as string[],
  legacyCreate: [] as unknown[],
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useIntegrationInstancesInstanceFormSchema: () => ({ data: schema }),
    useDeviceManagerAdoptDevice: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerDiscoverDevices: () => ({
      mutate: (input: unknown) => {
        calls.discover.push(input)
      },
      isPending: false,
      data: undefined,
    }),
    useIntegrationsCreate: () => ({
      mutateAsync: async (input: unknown) => {
        calls.legacyCreate.push(input)
        return { id: 'legacy' }
      },
      isPending: false,
      error: null,
    }),
    useIntegrationInstancesCreateInstance: () => ({
      mutateAsync: async (input: unknown) => {
        calls.createInstance.push(input)
        return calls.createAnswer
      },
      isPending: false,
      error: null,
      reset: vi.fn(),
    }),
    useDeviceManagerDiscoveryProviders: () => ({ data: { providers: [] } }),
    useIntegrationsGetAvailableTypes: () => ({
      data: [
        {
          addonId: 'bosch-shc',
          canTest: false,
          discoveryMode: calls.discoveryMode,
          mode: 'account',
        },
      ],
    }),
    useAddonsCustom: () => ({ mutateAsync: vi.fn(async () => ({ ok: true })) }),
    useIntegrationInstancesDescribe: () => ({
      data: {
        kinds: [{ id: 'default', label: 'Default', functionCap: 'device-provider', canTest: true }],
      },
    }),
    useIntegrationInstancesTestInstance: () => ({ mutate: vi.fn(), isPending: false }),
  }
})

// After a create the wizard resets to its picker, which reads installed addons over tRPC.
vi.mock('../ProviderPicker', () => ({ ProviderPicker: () => null }))

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => (to: string) => calls.navigated.push(to) }
})

import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { IntegrationWizard, type IntegrationWizardLanding } from '../IntegrationWizard'

function renderWizard(onLanding?: (landing: IntegrationWizardLanding) => void): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <IntegrationWizard
            open
            onClose={vi.fn()}
            {...(onLanding !== undefined ? { onLanding } : {})}
            seed={{
              addonId: 'bosch-shc',
              name: 'Bosch SHC [lab]',
              config: { host: '192.0.2.20' },
              originStableId: 'shc-aa:bb',
            }}
          />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('IntegrationWizard landing', () => {
  beforeEach(() => {
    calls.navigated.length = 0
    calls.createAnswer = { id: 'int_0042' }
    calls.discoveryMode = 'manual'
  })

  it('hands a created instance to the host as its Add device step, without navigating', async () => {
    const landings: IntegrationWizardLanding[] = []
    render(renderWizard((landing) => landings.push(landing)))
    fireEvent.click(screen.getByRole('button', { name: /forward|next/i }))
    await waitFor(() => expect(landings.length).toBe(1))
    expect(landings[0]).toEqual({
      kind: 'add-device',
      addonId: 'bosch-shc',
      integrationId: 'int_0042',
    })
    expect(calls.navigated).toEqual([])
  })

  it('hands an adopted camera to the host as a device landing, without navigating', async () => {
    calls.createAnswer = {
      id: 'int_default',
      redirected: { integrationId: 'int_default', deviceId: 77, deviceName: 'Porch', model: 'RLC' },
    }
    const landings: IntegrationWizardLanding[] = []
    render(renderWizard((landing) => landings.push(landing)))
    fireEvent.click(screen.getByRole('button', { name: /forward|next/i }))
    await screen.findByRole('status')
    fireEvent.click(screen.getByRole('button', { name: /open device/i }))
    expect(landings).toEqual([{ kind: 'device', deviceId: 77 }])
    expect(calls.navigated).toEqual([])
  })

  it('without a host landing, navigates to the integration page with the Add device flow open', async () => {
    render(renderWizard())
    fireEvent.click(screen.getByRole('button', { name: /forward|next/i }))
    await waitFor(() => expect(calls.navigated.length).toBe(1))
    expect(calls.navigated[0]).toContain('int_0042')
    expect(calls.navigated[0]).toContain('add=1')
  })
})
