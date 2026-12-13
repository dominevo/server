import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CapCall, CapCallResults } from '../cap-call'
import type { FieldWidgetRegistry } from '../field-kinds'
import { DEVICE_AGGREGATE_FIXTURE } from '../fixtures'
import { useSettingsForm } from '../use-settings-form'
import { deviceWriter } from '../writers'

const REGISTRY: FieldWidgetRegistry<true> = {
  text: true,
  number: true,
  boolean: true,
  select: true,
}
const writer = deviceWriter(DEVICE_AGGREGATE_FIXTURE, 7)

const OK: PromiseSettledResult<unknown> = {
  status: 'fulfilled',
  value: { success: true, failures: [] },
}

function setup(
  answer: (calls: readonly CapCall[]) => CapCallResults = (calls) => calls.map(() => OK),
) {
  const execute = vi.fn(async (calls: readonly CapCall[]) => answer(calls))
  const onSaved = vi.fn()
  const hook = renderHook(() =>
    useSettingsForm({
      schema: DEVICE_AGGREGATE_FIXTURE,
      writer,
      execute,
      registry: REGISTRY,
      isAdmin: true,
      onSaved,
    }),
  )
  return { ...hook, execute, onSaved }
}

function batchChanges(call: CapCall | undefined): readonly { key: string }[] {
  const changes = call?.input['changes']
  return Array.isArray(changes) ? changes : []
}

describe('useSettingsForm', () => {
  it('saves 3 edits across 2 writers as exactly one batch call', async () => {
    const { result, execute } = setup()
    act(() => {
      result.current.change('name', 'Gate')
      result.current.change('fps', 20)
      result.current.change('sensitivity', 'high')
    })
    expect([...result.current.pendingKeys].sort()).toEqual(['fps', 'name', 'sensitivity'])
    act(() => result.current.save())
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    expect(batchChanges(execute.mock.calls[0]?.[0][0]).map((c) => c.key)).toEqual([
      'name',
      'fps',
      'sensitivity',
    ])
    await waitFor(() => expect(result.current.pendingKeys).toEqual([]))
  })

  it('brings back only the keys of the failing writer', async () => {
    const { result, execute } = setup((calls) =>
      calls.map(() => ({
        status: 'fulfilled',
        value: {
          success: true,
          failures: [
            {
              writerCapName: 'motion-config',
              writerAddonId: 'provider-b',
              error: 'asleep',
            },
          ],
        },
      })),
    )
    act(() => {
      result.current.change('name', 'Gate')
      result.current.change('sensitivity', 'high')
    })
    act(() => result.current.save())
    await waitFor(() => expect(result.current.pendingKeys).toEqual(['sensitivity']))
    expect(execute).toHaveBeenCalledTimes(1)
    expect(result.current.writeErrors).toEqual({ sensitivity: 'asleep' })
    expect(result.current.values['sensitivity']).toBe('high')
  })

  it('acts on an immediate field at once, and never puts it in the Save batch', async () => {
    const { result, execute } = setup()
    act(() => {
      result.current.change('ledOn', false)
    })
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    expect(result.current.pendingKeys).toEqual([])
    act(() => result.current.change('name', 'Gate'))
    act(() => result.current.save())
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
    const saved = batchChanges(execute.mock.calls[1]?.[0][0]).map((c) => c.key)
    expect(saved).toEqual(['name'])
    expect(saved).not.toContain('ledOn')
  })

  it('blocks Save while a pending edit is invalid, and discard restores the server values', () => {
    const { result, execute } = setup()
    act(() => result.current.change('fps', 99))
    expect(result.current.errors['fps']).toEqual({
      code: 'above-max',
      limit: 30,
    })
    expect(result.current.canSave).toBe(false)
    act(() => result.current.save())
    expect(execute).not.toHaveBeenCalled()
    act(() => result.current.discard())
    expect(result.current.values['fps']).toBe(15)
    expect(result.current.pendingKeys).toEqual([])
  })
})
