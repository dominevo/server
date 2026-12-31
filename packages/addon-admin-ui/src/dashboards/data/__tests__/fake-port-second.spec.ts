import { DashboardContentSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { devicesOf } from '../../model/widget-name'
import { createFakePort, type FakePerson } from '../fake-port'

const PLUG = 1
const METER = 2

const view = { level: 'view', camera: false, chart: false } as const
const command = { level: 'command', camera: false, chart: false } as const
const person: FakePerson = { id: 'alice', reach: new Map([[PLUG, command]]) }

const content = DashboardContentSchema.parse({
  title: 'Mine',
  pages: [
    {
      id: 'pageaaaa',
      title: 'Home',
      sections: [
        {
          id: 'sectionaaaa',
          title: '',
          widgets: [{ ...widget('widget000', 'device-tile', [PLUG]), second: { device: METER } }],
        },
      ],
      layouts: {
        phone: {
          sections: [
            {
              id: 'sectionaaaa',
              x: 0,
              y: 0,
              w: 4,
              widgets: [{ id: 'widget000', x: 0, y: 0, w: 1, h: 1 }],
            },
          ],
        },
      },
    },
  ],
})

describe('the second device of a tile', () => {
  it('is read with the devices of the page', () => {
    const [page] = content.pages
    expect(page && devicesOf(page)).toEqual([PLUG, METER])
  })

  it('is not copied to who cannot see it, as the hub does', async () => {
    const reach = new Map([...(person.reach ?? []), [METER, view] as const])
    const port = createFakePort({
      people: [person, { id: 'root', admin: true }, { id: 'bea', reach }],
      caller: 'root',
    })
    const made = await port.create(content)
    if (made.status !== 'saved') throw new Error(made.status)
    const widgetsFor = async (userId: string) => {
      await port.share({ id: made.dashboard.id, userId, level: 'view' })
      const copy = await port.as(userId).duplicate({ id: made.dashboard.id, title: 'Copy' })
      if (copy.status !== 'saved') throw new Error(copy.status)
      return copy.dashboard.content.pages[0]?.sections[0]?.widgets[0]
    }
    expect(await widgetsFor('alice')).not.toHaveProperty('second')
    expect(await widgetsFor('bea')).toHaveProperty('second')
  })
})
