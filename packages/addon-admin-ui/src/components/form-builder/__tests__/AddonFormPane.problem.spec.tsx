// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigUISchemaWithValues } from '@dominevo/types'

/**
 * The addon settings panel saves from what each pane reports, not through the engine's Save, so a
 * pane holding a broken rule must report it: the panel's Save bar reads `problem`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Record<string, unknown>) =>
      typeof fallback === 'string'
        ? fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars?.[name] ?? ''))
        : key,
  }),
}))

import { AddonFormPane, type AddonFormPaneState } from '../AddonFormPane'

const SCHEMA: ConfigUISchemaWithValues = {
  sections: [
    {
      id: 'main',
      title: 'Main',
      fields: [{ type: 'number', key: 'port', label: 'Port', min: 1, max: 65535, value: 8080 }],
    },
  ],
}

afterEach(() => cleanup())

describe('AddonFormPane problem report', () => {
  it('reports why the pending edit cannot be saved, and shows it under the field', async () => {
    const onStateChange = vi.fn<(state: AddonFormPaneState) => void>()
    render(
      <AddonFormPane
        addonId="demo"
        schema={SCHEMA}
        serverValues={{ port: 8080 }}
        onImmediateSave={() => undefined}
        onStateChange={onStateChange}
      />,
    )
    fireEvent.change(screen.getByDisplayValue('8080'), { target: { value: '70000' } })
    await waitFor(() => {
      const last = onStateChange.mock.calls.at(-1)?.[0]
      expect(last?.pendingKeys).toEqual(['port'])
      expect(last?.problem).toBe('Port: At most 65535')
    })
    expect(screen.getByText('At most 65535')).toBeTruthy()
  })
})
