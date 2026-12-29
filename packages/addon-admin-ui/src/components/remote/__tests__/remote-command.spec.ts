import { describe, expect, it } from 'vitest'
import { bindingOfCommand, commandOfBinding } from '../remote-command'

describe('remote command translation', () => {
  it('a command with no action chosen yet is no binding, and does not throw', () => {
    expect(
      bindingOfCommand({ kind: 'command', target: { kind: 'devices', ids: [7] }, actionId: '' }),
    ).toBeNull()
  })

  it('a binding the vocabulary does not cover opens as an empty command, and stays unbound', () => {
    const step = commandOfBinding({
      kind: 'cap',
      deviceId: 7,
      cap: 'no-such-cap',
      method: 'nothing',
    })
    expect(step.actionId).toBe('')
    expect(bindingOfCommand(step)).toBeNull()
  })

  it('a timed "Turn on" is the call the hub keeps the deadline of, and reads back', () => {
    const step = {
      kind: 'command' as const,
      target: { kind: 'devices' as const, ids: [7] },
      actionId: 'switch.on',
      onFor: { seconds: 90 },
    }
    const binding = bindingOfCommand(step)
    expect(binding).toEqual({
      kind: 'cap',
      deviceId: 7,
      cap: 'timed-run',
      method: 'turnOnFor',
      args: { seconds: 90 },
    })
    expect(binding === null ? null : commandOfBinding(binding)).toEqual(step)
  })

  it('a button saved with the older timed call reads as the same command', () => {
    expect(
      commandOfBinding({
        kind: 'cap',
        deviceId: 7,
        cap: 'timed-run',
        method: 'runFor',
        args: { duration: 5, unit: 'min' },
      }),
    ).toMatchObject({ actionId: 'switch.on', onFor: { seconds: 300 } })
  })

  it('a picked action becomes its cap method', () => {
    const action = bindingOfCommand({
      kind: 'command',
      target: { kind: 'devices', ids: [7] },
      actionId: 'switch.on',
    })
    expect(action).toMatchObject({ kind: 'cap', deviceId: 7, cap: 'switch' })
  })
})
