// @vitest-environment jsdom
/**
 * The test dialog names the target ("Test "name" (kind)"), labels its title input "Title",
 * and says where a root-relative sample attachment path resolves.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const real = await importOriginal<typeof import('@dominevo/ui-library')>()
  return { ...real, useSystem: () => ({ trpcClient: {} }) }
})

import type { Target, TargetKind } from '@dominevo/types'
import { NotificationTestPanel } from '../NotificationTestPanel'

const TARGET: Target = {
  id: 't1',
  addonId: 'provider-homeassistant',
  name: 'Phone',
  kind: 'homeassistant',
  enabled: true,
  config: {},
}
const KIND: Pick<TargetKind, 'label' | 'caps'> = {
  label: 'Home Assistant',
  caps: {
    attachments: { mediaTypes: ['image'], mode: 'url', max: 1 },
    actions: 0,
    levels: [{ id: 'default', label: 'Default', ordinal: 1 }],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 500,
  },
}

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NotificationTestPanel
        target={TARGET}
        kind={KIND}
        open
        onClose={() => undefined}
      />
    </QueryClientProvider>,
  )
}

afterEach(cleanup)

describe('NotificationTestPanel', () => {
  it('interpolates the dialog title and never shows a raw template', () => {
    renderPanel()
    expect(screen.getByText('Test "Phone" (Home Assistant)')).toBeTruthy()
    expect(document.body.textContent).not.toContain('{{')
  })

  it('labels the title input "Title"', () => {
    renderPanel()
    expect(screen.getAllByText('Title').length).toBeGreaterThan(0)
  })

  it('explains that a relative attachment path resolves against the Public endpoint', () => {
    renderPanel()
    expect(document.body.textContent).toContain('Public endpoint')
  })
})
