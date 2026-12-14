// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deviceWriter, useSettingsForm, WEB_FIELD_WIDGETS } from '@dominevo/ui-library'
import type { CapCall, CapCallResults, SettingsFormController } from '@dominevo/ui-library'
import { DEVICE_AGGREGATE_FIXTURE } from '@dominevo/ui-library/headless/testing'

/**
 * A blocked or failed Save says why. The harness wires the engine the way the device Config tab
 * does (useSettingsForm + useFormProblems + TabbedSettingsForm), so the spec fails the moment
 * the problem line, the inline message or the disabled Save is unplugged.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, vars?: Record<string, unknown>) => {
      const text = typeof fallback === 'string' ? fallback : key
      return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars?.[name] ?? ''))
    },
  }),
}))

import { useFormProblems } from '../../../lib/use-form-problems'
import { TabbedSettingsForm } from '../TabbedSettingsForm'

const writer = deviceWriter(DEVICE_AGGREGATE_FIXTURE, 7)
const OK: PromiseSettledResult<unknown> = {
  status: 'fulfilled',
  value: { success: true, failures: [] },
}

let latest: SettingsFormController | undefined

function Harness({
  execute,
}: {
  readonly execute: (calls: readonly CapCall[]) => Promise<CapCallResults>
}) {
  const form = useSettingsForm({
    schema: DEVICE_AGGREGATE_FIXTURE,
    writer,
    execute,
    registry: WEB_FIELD_WIDGETS,
    isAdmin: true,
    onDroppedKeys: () => undefined,
  })
  const { problem, notice, fieldErrors } = useFormProblems(form)
  latest = form
  return (
    <TabbedSettingsForm
      schema={DEVICE_AGGREGATE_FIXTURE}
      values={form.values}
      pendingKeys={form.pendingKeys}
      onChange={form.changeMany}
      onSave={form.save}
      onDiscard={form.discard}
      disabled={form.saving}
      problem={problem}
      notice={notice}
      fieldErrors={fieldErrors}
    />
  )
}

afterEach(() => cleanup())

describe('a blocked or failed Save says why', () => {
  it('an invalid required field disables Save, says why in the bar and under the field, and writes nothing', () => {
    const execute = vi.fn(async (calls: readonly CapCall[]) => calls.map(() => OK))
    render(<Harness execute={execute} />)
    fireEvent.change(screen.getByDisplayValue('Front door'), { target: { value: '' } })

    const save = screen.getByRole('button', { name: 'Save' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    // The bar line and the inline message are two different elements.
    expect(screen.getByText('Name: Required')).toBeTruthy()
    expect(screen.getByText('Required')).toBeTruthy()

    fireEvent.click(save)
    expect(execute).not.toHaveBeenCalled()

    // Discard is the way out, and the message goes with the edit.
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByText('Name: Required')).toBeNull()
  })

  it('a provider failure on one key names it, shows its message, and re-pends only that key', async () => {
    const execute = vi.fn(async (calls: readonly CapCall[]) =>
      calls.map(
        (): PromiseSettledResult<unknown> => ({
          status: 'fulfilled',
          value: {
            success: true,
            failures: [
              {
                writerCapName: 'device-config',
                writerAddonId: 'provider-a',
                error: 'camera asleep',
              },
            ],
          },
        }),
      ),
    )
    render(<Harness execute={execute} />)
    fireEvent.change(screen.getByDisplayValue('Front door'), { target: { value: 'Gate' } })
    // A second edit, owned by the OTHER writer, whose write lands.
    act(() => latest?.change('sensitivity', 'high'))
    expect([...(latest?.pendingKeys ?? [])].sort()).toEqual(['name', 'sensitivity'])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText(/Could not save Name: camera asleep/)).toBeTruthy())
    // The failing key is back under the operator's hands with the provider's text beside it...
    expect(screen.getByText('camera asleep')).toBeTruthy()
    expect(screen.getByDisplayValue('Gate')).toBeTruthy()
    // ...and only it: the other writer's key landed and is not re-pended.
    expect(latest?.pendingKeys).toEqual(['name'])
    expect(execute).toHaveBeenCalledTimes(1)

    // A refusal is not a rule: Save stays enabled, and a second Save retries only the failing key.
    const retry = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(retry.disabled).toBe(false)
    fireEvent.click(retry)
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
    const changes = execute.mock.calls[1]?.[0][0]?.input['changes']
    expect(Array.isArray(changes) ? changes.map((c: { key: string }) => c.key) : []).toEqual([
      'name',
    ])

    // Editing the refused field retires its message.
    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('Gate'), { target: { value: 'Gate 2' } })
    })
    expect(screen.queryByText(/Could not save Name/)).toBeNull()
  })
})
