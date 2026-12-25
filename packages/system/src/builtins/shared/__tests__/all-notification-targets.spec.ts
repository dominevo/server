/** A target that is not in the read is "gone" only when every addon that may hold it answered. */
import { describe, expect, it } from 'vitest'
import { targetsHub } from './targets-hub.js'

const PHONE = { id: 'phone', name: 'Phone', kind: 'push', addonId: 'apps', enabled: true }
const CHAT = { id: 'chat', name: 'Chat', kind: 'chat', addonId: 'chats', enabled: true }

describe('every notification target', () => {
  it('is whole when every installed holder runs and answers', async () => {
    const read = await targetsHub([PHONE, { ...CHAT, ownerUserId: 'ann' }]).read()
    expect(read.targets.map(({ id, ownerUserId }) => [id, ownerUserId])).toEqual([
      ['phone', undefined],
      ['chat', 'ann'],
    ])
    expect(read.unreadable).toEqual([])
  })

  it('names an installed addon that is not running', async () => {
    const hub = targetsHub([PHONE, CHAT])
    hub.stopped = ['chats']
    const read = await hub.read()
    expect(read.targets.map((target) => target.id)).toEqual(['phone'])
    expect(read.unreadable).toEqual([{ addonId: 'chats', error: 'the addon is not running' }])
    expect(read.silent).toEqual([])
  })

  it('tells an addon that runs and does not answer from one that is not running', async () => {
    const hub = targetsHub([PHONE, CHAT, { ...CHAT, id: 'mail', addonId: 'mails' }])
    hub.stopped = ['chats']
    hub.silent = ['mails']
    const read = await hub.read()
    expect(read.unreadable.map((entry) => entry.addonId).sort()).toEqual(['chats', 'mails'])
    expect(read.silent).toEqual(['mails'])
  })

  it('is not whole while the roster cannot be read, and keeps what was read', async () => {
    const hub = targetsHub([PHONE])
    hub.failRoster = true
    const read = await hub.read()
    expect(read.targets.map((target) => target.id)).toEqual(['phone'])
    expect(read.unreadable).toEqual([
      { addonId: 'addon-roster', error: expect.stringContaining('the roster is down') },
    ])
    expect(read.silent).toEqual([])
  })
})
