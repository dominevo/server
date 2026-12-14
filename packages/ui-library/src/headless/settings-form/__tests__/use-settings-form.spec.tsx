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
      onDroppedKeys: IGNORE_DROPPED,
      onSaved,
    }),
  )
  return { ...hook, execute, onSaved }
}

function batchChanges(call: CapCall | undefined): readonly { key: string }[] {
  const changes = call?.input['changes']
  return Array.isArray(changes) ? changes : []
}

const IGNORE_DROPPED = (): void => undefined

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

  it('skips a key no writer owns: reported, out of pending, Save not pinned', async () => {
    const onDroppedKeys = vi.fn()
    const execute = vi.fn(async (calls: readonly CapCall[]) => calls.map(() => OK))
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        writer,
        execute,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys,
      }),
    )
    act(() => {
      result.current.change('ghost', 'x')
      result.current.change('name', 'Gate')
    })
    act(() => result.current.save())
    await waitFor(() => expect(result.current.pendingKeys).toEqual([]))
    expect(onDroppedKeys).toHaveBeenCalledWith(['ghost'])
    expect(batchChanges(execute.mock.calls[0]?.[0][0]).map((c) => c.key)).toEqual(['name'])
    expect(result.current.canSave).toBe(false)
    expect(result.current.writeErrors).toEqual({})
  })

  it('reports saving while the write travels', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const execute = vi.fn(async (calls: readonly CapCall[]) => {
      await gate
      return calls.map(() => OK)
    })
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        writer,
        execute,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
      }),
    )
    expect(result.current.saving).toBe(false)
    act(() => result.current.change('name', 'Gate'))
    act(() => result.current.save())
    await waitFor(() => expect(result.current.saving).toBe(true))
    await act(async () => {
      release?.()
      await gate
    })
    await waitFor(() => expect(result.current.saving).toBe(false))
  })

  it('lets the parent own the flush: the patch goes to it, the overlay clears at once', () => {
    const onDeferredSave = vi.fn()
    const onImmediateSave = vi.fn()
    const execute = vi.fn(async (calls: readonly CapCall[]) => calls.map(() => OK))
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        writer,
        execute,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
        onDeferredSave,
        onImmediateSave,
      }),
    )
    act(() => {
      result.current.change('name', 'Gate')
      result.current.change('ledOn', false)
    })
    expect(onImmediateSave).toHaveBeenCalledWith({ ledOn: false })
    act(() => result.current.save())
    expect(onDeferredSave).toHaveBeenCalledWith({ name: 'Gate' })
    expect(result.current.pendingKeys).toEqual([])
    expect(result.current.saving).toBe(false)
    expect(execute).not.toHaveBeenCalled()
  })

  it('keeps saving true and the saved value on screen until onSaved resolves', async () => {
    let release: (() => void) | undefined
    const reread = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSaved = vi.fn(() => reread)
    const execute = vi.fn(async (calls: readonly CapCall[]) => calls.map(() => OK))
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        writer,
        execute,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
        onSaved,
      }),
    )
    act(() => result.current.change('name', 'Gate'))
    act(() => result.current.save())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(execute).toHaveBeenCalledTimes(1)
    expect(result.current.saving).toBe(true)
    expect(result.current.values['name']).toBe('Gate')
    await act(async () => {
      release?.()
      await reread
    })
    await waitFor(() => expect(result.current.saving).toBe(false))
  })

  it('calls onSaved after an immediate write has landed', async () => {
    const order: string[] = []
    const execute = vi.fn(async (calls: readonly CapCall[]) => {
      order.push('write')
      return calls.map(() => OK)
    })
    const onSaved = vi.fn(async () => {
      order.push('reread')
    })
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        writer,
        execute,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
        onSaved,
      }),
    )
    act(() => result.current.change('ledOn', false))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(order).toEqual(['write', 'reread'])
  })

  it('shows a not-in-options error for a value outside the options without blocking Save', () => {
    const { result } = setup()
    act(() => result.current.change('sensitivity', 'unlisted'))
    expect(result.current.errors['sensitivity']).toEqual({ code: 'not-in-options' })
    expect(result.current.canSave).toBe(true)
  })

  it('runs with no writer and no executor when the parent owns both flushes', () => {
    const onDeferredSave = vi.fn()
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
        onDeferredSave,
        onImmediateSave: vi.fn(),
      }),
    )
    act(() => result.current.change('name', 'Gate'))
    act(() => result.current.save())
    expect(onDeferredSave).toHaveBeenCalledWith({ name: 'Gate' })
  })

  it('overlays the supplied server values instead of the schema ones', () => {
    const { result } = renderHook(() =>
      useSettingsForm({
        schema: DEVICE_AGGREGATE_FIXTURE,
        serverValues: { name: 'From the whole form', hiddenGate: 'x' },
        registry: REGISTRY,
        isAdmin: true,
        onDroppedKeys: IGNORE_DROPPED,
        onDeferredSave: vi.fn(),
        onImmediateSave: vi.fn(),
      }),
    )
    expect(result.current.values['name']).toBe('From the whole form')
    expect(result.current.values['hiddenGate']).toBe('x')
  })
})
