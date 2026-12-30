import type { DoorbellCallOptions } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildDoorbellCallConfigSchema,
  parseDoorbellCallFormPatch,
} from '../doorbell-call-config-schema.js'

const options: DoorbellCallOptions = {
  supported: true,
  candidates: [
    { recipient: 'user:alice', label: 'alice (every phone)' },
    { recipient: 'device:31', label: 'Alice phone' },
  ],
  entries: [{ recipient: 'device:31', mode: 'both' }],
}

describe('doorbell-call derived form', () => {
  it('offers no section for a doorbell with no camera behind it', () => {
    expect(buildDoorbellCallConfigSchema({ ...options, supported: false })).toBeNull()
  })

  it('renders the list as rows of a recipient and a mode, with the stored entries as value', () => {
    const schema = buildDoorbellCallConfigSchema(options)
    const field = schema?.sections[0]?.fields[0]
    expect(field).toMatchObject({
      type: 'editable-array',
      key: 'doorbellCall_entries',
      default: [{ id: 'device:31', recipient: 'device:31', mode: 'both' }],
      defaultItem: { mode: 'call' },
    })
    if (field?.type !== 'editable-array') throw new Error('not an editable array')
    const [recipient, mode] = field.itemFields
    expect(recipient).toMatchObject({ type: 'select', key: 'recipient' })
    expect(mode).toMatchObject({ type: 'select', key: 'mode' })
    if (recipient?.type !== 'select' || mode?.type !== 'select') throw new Error('not selects')
    expect(recipient.options.map((option) => option.value)).toEqual(['user:alice', 'device:31'])
    expect(mode.options.map((option) => option.value)).toEqual(['call', 'notification', 'both'])
  })

  it('names the recipients a call would not ring, above the list', () => {
    const schema = buildDoorbellCallConfigSchema({
      ...options,
      candidates: [
        { recipient: 'user:alice', label: 'alice', canBeCalled: true },
        { recipient: 'user:bob', label: 'bob', canBeCalled: false },
        { recipient: 'device:31', label: 'Alice phone', canBeCalled: true },
        { recipient: 'device:32', label: 'Alice tablet', canBeCalled: false },
        { recipient: 'device:41', label: 'Unknown phone' },
      ],
    })
    const fields = schema?.sections[0]?.fields ?? []
    expect(fields.map((field) => field.type)).toEqual(['info', 'editable-array'])
    expect(fields[0]).toMatchObject({
      type: 'info',
      variant: 'warning',
      labelKey: 'server:fields.doorbellCall_notCallable.label',
      content: 'bob, Alice tablet',
    })
  })

  it('shows no hint when every recipient can be called, or when the provider did not say', () => {
    const fields = buildDoorbellCallConfigSchema(options)?.sections[0]?.fields ?? []
    expect(fields.map((field) => field.type)).toEqual(['editable-array'])
    expect(parseDoorbellCallFormPatch({ doorbellCall_notCallable: 'bob' })).toEqual({})
  })

  it('names the phones registered for calls only, and says "Notification" does not reach them', () => {
    const schema = buildDoorbellCallConfigSchema({
      ...options,
      candidates: [
        { recipient: 'user:alice', label: 'alice', canBeCalled: true },
        { recipient: 'device:31', label: 'Alice phone', canBeCalled: true, callsOnly: true },
        { recipient: 'device:32', label: 'Alice tablet', canBeCalled: true },
      ],
    })
    const fields = schema?.sections[0]?.fields ?? []
    expect(fields.map((field) => field.type)).toEqual(['info', 'editable-array'])
    expect(fields[0]).toMatchObject({
      type: 'info',
      key: 'doorbellCall_callsOnly',
      variant: 'info',
      labelKey: 'server:fields.doorbellCall_callsOnly.label',
      content: 'Alice phone',
    })
    expect(parseDoorbellCallFormPatch({ doorbellCall_callsOnly: 'Alice phone' })).toEqual({})
  })

  it('does not say "Notification" reaches a phone registered for calls only', () => {
    const description = buildDoorbellCallConfigSchema(options)?.sections[0]?.description
    expect(description).toContain('registered for calls only never gets one')
  })

  it('keeps a stored entry whose recipient is no longer offered, so a save does not drop it unseen', () => {
    const schema = buildDoorbellCallConfigSchema({
      ...options,
      entries: [{ recipient: 'device:99', mode: 'call' }],
    })
    const field = schema?.sections[0]?.fields[0]
    if (field?.type !== 'editable-array') throw new Error('not an editable array')
    const recipient = field.itemFields[0]
    if (recipient?.type !== 'select') throw new Error('not a select')
    expect(recipient.options.map((option) => option.value)).toContain('device:99')
  })

  it('parses the rows into entries: a row with no mode is a call, a row with no recipient is left out, a repeated recipient keeps its last row', () => {
    expect(
      parseDoorbellCallFormPatch({
        doorbellCall_entries: [
          { id: 'x', recipient: 'user:alice' },
          { recipient: '', mode: 'both' },
          { recipient: 'device:31', mode: 'notification' },
          { recipient: 'device:31', mode: 'both' },
          { recipient: 'device:32', mode: 'shout' },
        ],
      }),
    ).toEqual({
      entries: [
        { recipient: 'user:alice', mode: 'call' },
        { recipient: 'device:31', mode: 'both' },
        { recipient: 'device:32', mode: 'call' },
      ],
    })
  })

  it('an emptied list is an empty list, and a patch without the field changes nothing', () => {
    expect(parseDoorbellCallFormPatch({ doorbellCall_entries: [] })).toEqual({
      entries: [],
    })
    expect(parseDoorbellCallFormPatch({ other: 1 })).toEqual({})
  })
})
