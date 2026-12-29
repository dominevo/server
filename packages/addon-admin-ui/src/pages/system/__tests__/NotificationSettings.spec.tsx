/// <reference types="@testing-library/jest-dom" />

import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

const FORM: ConfigUISchemaWithValues = {
  sections: [
    {
      id: 'alerts',
      title: 'Alerts',
      fields: [{ type: 'text', key: 'digestTitle', label: 'Digest title', value: 'Daily digest' }],
    },
  ],
}
const PICTURES: ConfigUISchemaWithValues = {
  sections: [
    {
      id: 'camera-pictures',
      title: 'Pictures',
      fields: [{ type: 'text', key: 'linkedCamerasDefault', label: 'Pictures', value: 'each' }],
    },
  ],
}
const query = vi.fn(async (input: { readonly cap: string }) =>
  input.cap === 'notification-rules' ? PICTURES : FORM,
)
const mutate = vi.fn(async () => ({ success: true }))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useSystem: () => ({
      trpcClient: {
        addonSettings: {
          getScopedSettings: { query },
          updateScopedSettings: { mutate },
        },
      },
    }),
  }
})

import { NotificationSettingsPage } from '../NotificationSettings'

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NotificationSettingsPage />
    </QueryClientProvider>,
  )

describe('System → Notifications → Settings', () => {
  it("draws the alert center's cluster form, asked through the scoped read", async () => {
    renderPage()
    expect(await screen.findByDisplayValue('Daily digest')).toBeInTheDocument()
    await waitFor(() =>
      expect(query).toHaveBeenCalledWith({
        addonId: 'alert-center',
        cap: 'alerts',
        scope: 'cluster',
      }),
    )
  })

  it('draws the form of the pictures of several cameras, before the alerts', async () => {
    renderPage()
    const pictures = await screen.findByDisplayValue('each')
    const alerts = await screen.findByDisplayValue('Daily digest')
    expect(pictures.compareDocumentPosition(alerts)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(query).toHaveBeenCalledWith({
      addonId: 'pipeline-analytics',
      cap: 'notification-rules',
      scope: 'cluster',
    })
  })
})
