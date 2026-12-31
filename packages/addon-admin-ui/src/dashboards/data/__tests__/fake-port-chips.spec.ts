import { DashboardContentSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { createFakePort, type FakePerson } from '../fake-port'

const SEEN = 1
const HIDDEN = 2

const view = { level: 'view', camera: false, chart: false } as const
const person: FakePerson = { id: 'alice', reach: new Map([[SEEN, view]]) }

describe('a copy of a dashboard with chips, on the fake hub', () => {
  it('drops the chip devices the person cannot see, as the hub does', async () => {
    const content = DashboardContentSchema.parse({
      title: 'Mine',
      pages: [
        {
          id: 'pageaaaa',
          title: 'Home',
          sections: [],
          layouts: { phone: { sections: [] } },
          chips: [
            { id: 'chip0001', source: 'device', devices: [HIDDEN] },
            { id: 'chip0002', source: 'people', devices: [SEEN, HIDDEN] },
          ],
        },
      ],
    })
    const port = createFakePort({ people: [person, { id: 'root', admin: true }], caller: 'root' })
    const made = await port.create(content)
    if (made.status !== 'saved') throw new Error(made.status)
    await port.share({ id: made.dashboard.id, userId: 'alice', level: 'view' })
    const copy = await port.as('alice').duplicate({ id: made.dashboard.id, title: 'Copy' })
    if (copy.status !== 'saved') throw new Error(copy.status)
    expect(copy.dashboard.content.pages[0]?.chips?.map((c) => [c.id, c.devices])).toEqual([
      ['chip0002', [SEEN]],
    ])
  })
})
