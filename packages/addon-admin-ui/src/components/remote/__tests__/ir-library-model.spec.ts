import { type RemoteEditorConfig, EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'
import { type IrLibraryCommandOut, type RemoteBinding } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  bindAllDraft,
  bindingOfLearned,
  bindingOfLibraryCommand,
  boundRoleOf,
  commandNameFor,
  coverageRoleNames,
  draftBindingFor,
  libraryDraft,
  libraryMatches,
  retryAtOf,
  sendInputOf,
  skippedOf,
  withLibraryBindings,
  withLibraryDraft,
} from '../ir-library-model'
import type { BindableRole } from '../remote-config-model'

const raw = (seed: number): IrLibraryCommandOut['code'] => ({
  kind: 'raw',
  timings: [4500, -4500, 560, -(1690 + seed), 560, -560],
  settings: { carrierHz: 38000 },
})
const cmd = (name: string, seed: number): IrLibraryCommandOut => ({
  name,
  group: 'command',
  code: raw(seed),
})

const FLIPPER = [cmd('Power', 1), cmd('Vol_up', 2), cmd('Netflix', 3), cmd('Mute', 4)]
const role = (r: string, extra: Partial<BindableRole> = {}): BindableRole => ({
  role: r,
  name: null,
  custom: false,
  inLayout: true,
  ...extra,
})

describe('libraryDraft', () => {
  it('names a Flipper file buttons by the Flipper table and keeps unknown names as custom buttons', () => {
    const draft = libraryDraft('flipper', FLIPPER, 7)
    expect(Object.keys(draft.bindings).sort()).toEqual(
      ['custom:netflix', 'mute', 'power', 'volume_up'].sort(),
    )
    expect(draft.bindings['power']?.action.deviceId).toBe(7)
  })

  it('does not know a Flipper name when read as SmartIR (the format decides the role)', () => {
    const draft = libraryDraft('smartir', [cmd('Vol_up', 2)], 7)
    expect(draft.bindings['volume_up']).toBeUndefined()
  })
})

describe('draftBindingFor', () => {
  const draft = libraryDraft('flipper', FLIPPER, 7)
  it('finds a known role by key', () => {
    expect(draftBindingFor(draft, role('mute'))).toBe(draft.bindings['mute'])
  })
  it('finds a custom button by the name the file spells it, not by the remote key', () => {
    const custom = role('custom:nf_key', { custom: true, name: 'netflix ' })
    expect(draftBindingFor(draft, custom)).toBe(draft.bindings['custom:netflix'])
  })
  it('is undefined for a role the file does not serve', () => {
    expect(draftBindingFor(draft, role('home'))).toBeUndefined()
  })
})

describe('commandNameFor', () => {
  it('names the command a role came from', () => {
    expect(commandNameFor('flipper', FLIPPER, role('volume_up'))).toBe('Vol_up')
    expect(commandNameFor('flipper', FLIPPER, role('home'))).toBeNull()
  })
})

describe('bindingOfLibraryCommand', () => {
  it('sends the chosen command through the transmitter, whatever the command is called', () => {
    const binding = bindingOfLibraryCommand(cmd('on', 9), 7)
    expect(binding?.action).toMatchObject({
      deviceId: 7,
      cap: 'ir-transmitter',
      method: 'send',
      args: { timings: [4500, -4500, 560, -1699, 560, -560] },
    })
  })
})

describe('libraryMatches', () => {
  const draft = libraryDraft('flipper', FLIPPER, 7)
  const roles = [role('power'), role('mute'), role('home')]
  const bound: RemoteEditorConfig = {
    ...EMPTY_REMOTE_EDITOR_CONFIG,
    bindings: {
      power: { action: { kind: 'cap', deviceId: 1, cap: 'ir-transmitter', method: 'send' } },
    },
  }
  it('lists every role the file serves', () => {
    expect(libraryMatches(draft, roles, bound, false).map((m) => m.role)).toEqual(['power', 'mute'])
  })
  it('lists only the free ones when asked: a bound key is not overwritten', () => {
    expect(libraryMatches(draft, roles, bound, true).map((m) => m.role)).toEqual(['mute'])
  })
})

describe('withLibraryBindings', () => {
  it('takes the bindings in and remembers the file only when given one', () => {
    const draft = libraryDraft('flipper', FLIPPER, 7)
    const matches = libraryMatches(draft, [role('mute')], EMPTY_REMOTE_EDITOR_CONFIG, true)
    const ref = { sourceId: 'flipper-irdb', fileId: 'TVs/x.ir' }
    const kept = withLibraryBindings(EMPTY_REMOTE_EDITOR_CONFIG, matches, ref)
    expect(Object.keys(kept.bindings)).toEqual(['mute'])
    expect(kept.irLibraryFile).toEqual(ref)
    const forgot = withLibraryBindings(kept, [], null)
    expect(forgot.irLibraryFile).toEqual(ref)
  })
})

describe('bindAllDraft', () => {
  const draft = libraryDraft('flipper', FLIPPER, 7)
  const config = {
    ...EMPTY_REMOTE_EDITOR_CONFIG,
    bindings: { power: draft.bindings['power'] as RemoteBinding },
  }

  it('fills the free keys only, and adds a button for each command with no key', () => {
    const all = bindAllDraft(draft, [role('power'), role('volume_up')], config)
    // power is bound: left alone; volume_up is free: filled
    expect(Object.keys(all.bindings)).toEqual(['volume_up', 'custom:netflix'])
    expect(all.customButtons.map((b) => b.name)).toEqual(['Netflix'])
  })

  it('does not add a button the remote already has', () => {
    const withButton = { ...config, customButtons: [{ key: 'netflix', name: 'Netflix' }] }
    expect(bindAllDraft(draft, [role('volume_up')], withButton).customButtons).toEqual([])
  })

  it('applies through applyDraft: the existing binding survives and the file is remembered', () => {
    const ref = { sourceId: 'flipper-irdb', fileId: 'a.ir' }
    const all = bindAllDraft(draft, [role('power'), role('volume_up')], config)
    const next = withLibraryDraft(config, all, ref)
    expect(next.bindings['power']).toBe(config.bindings.power)
    expect(next.bindings['volume_up']).toBeDefined()
    expect(next.customButtons.map((b) => b.key)).toEqual(['netflix'])
    expect(next.irLibraryFile).toEqual(ref)
  })
})

describe('skippedOf', () => {
  it('lists each command once, the file own reasons first', () => {
    const draft = {
      bindings: {},
      customButtons: [],
      skipped: [
        { name: 'B', reason: 'conv' },
        { name: 'A', reason: 'dup' },
      ],
    }
    expect(skippedOf([{ name: 'A', reason: 'file' }], draft)).toEqual([
      { name: 'A', reason: 'file' },
      { name: 'B', reason: 'conv' },
    ])
  })
})

describe('boundRoleOf', () => {
  it('names the key that already sends the same pulse train', () => {
    const mute = bindingOfLibraryCommand(cmd('Mute', 4), 7)
    const other = bindingOfLibraryCommand(cmd('Power', 1), 7)
    if (mute === undefined || other === undefined) throw new Error('fixture: no binding')
    const config: RemoteEditorConfig = { ...EMPTY_REMOTE_EDITOR_CONFIG, bindings: { mute } }
    expect(boundRoleOf(config, mute)).toBe('mute')
    expect(boundRoleOf(config, other)).toBeNull()
  })
})

describe('sendInputOf', () => {
  it('sends a binding code through the transmitter it names, with its carrier', () => {
    const binding = bindingOfLibraryCommand(cmd('Power', 1), 7)
    expect(binding && sendInputOf(binding)).toEqual({
      deviceId: 7,
      timings: [4500, -4500, 560, -1691, 560, -560],
      settings: { carrierHz: 38000 },
    })
  })
  it('has nothing to send for a binding that carries no timings', () => {
    expect(
      sendInputOf({ action: { kind: 'cap', deviceId: 1, cap: 'light', method: 'toggle' } }),
    ).toBeNull()
  })
})

describe('bindingOfLearned', () => {
  it('keeps a native code as such, otherwise the measured timings and carrier', () => {
    const native = { format: 'tuya' as const, code: 'abc' }
    expect(bindingOfLearned({ native, timings: [1, -1], carrierHz: null }, 7).action.args).toEqual({
      native,
    })
    expect(
      bindingOfLearned({ native: null, timings: [900, -900], carrierHz: 36000 }, 7).action.args,
    ).toEqual({ timings: [900, -900], settings: { carrierHz: 36000 } })
  })
})

describe('errors', () => {
  it('carries retryAt only for a rate limit', () => {
    expect(retryAtOf({ reason: 'rate-limited', message: '', retryAt: 5 })).toBe(5)
    expect(retryAtOf({ reason: 'not-found', message: '' })).toBeNull()
  })
  it('asks coverage about the standard roles only', () => {
    expect(coverageRoleNames([role('power'), role('custom:x', { custom: true })])).toEqual([
      'power',
    ])
  })
})
