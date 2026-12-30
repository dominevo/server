/** A hub as the app sees it: the two dashboard reads and the tiles, over the fake kit. */
import type { DashboardContent } from '@dominevo/types/client'
import { HOME } from '../../dashboards/__fixtures__/documents'
import { camera, lampOn, offline } from '../../dashboards/__fixtures__/tiles'
import { type FakeAnswer, host } from './host-stubs/viewer-kit'

export interface Held {
  readonly id: string
  readonly title: string
  readonly content?: DashboardContent
}

const meta = (id: string) => ({
  id,
  ownerUserId: 'u',
  access: 'owner',
  revision: 1,
  updatedAt: 1,
})

const NAMES: Readonly<Record<number, string>> = { 1: 'Oven', 2: 'Kitchen camera', 3: 'Hall lamp' }

const tileOf = (id: number) =>
  id === 2 ? camera(id, NAMES[id]) : id === 3 ? lampOn(id, NAMES[id]) : offline(id, NAMES[id])

export function tileAnswer(input: unknown): unknown {
  const ids: readonly number[] = Reflect.get(Object(input), 'deviceIds')
  return { unchanged: false, revision: 'r', tiles: ids.map(tileOf) }
}

/** `held` is read at every call: a spec takes a dashboard away by changing it. */
export function serveDashboards(held: () => readonly Held[]): void {
  const answers: Record<string, FakeAnswer> = {
    'dashboards.list': () =>
      held().map(({ id, title, content }) => ({
        ...meta(id),
        title,
        pages: (content ?? HOME).pages.map((page) => ({ id: page.id, title: page.title })),
      })),
    'dashboards.get': (input) => {
      const id = Reflect.get(Object(input), 'id')
      const found = held().find((one) => one.id === id)
      return found
        ? {
            status: 'ok',
            dashboard: {
              ...meta(found.id),
              updatedBy: 'u',
              content: { ...(found.content ?? HOME), title: found.title },
            },
          }
        : { status: 'not-found' }
    },
    'deviceTiles.getTiles': tileAnswer,
    'deviceTiles.listSections': () => ({ cameras: [], devices: [], locations: [], containers: [] }),
  }
  for (const [path, answer] of Object.entries(answers)) host.answers.set(path, answer)
}
