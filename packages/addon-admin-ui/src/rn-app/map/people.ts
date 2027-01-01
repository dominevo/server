/** Who is at home: each person by their initial and where they are. Nobody known is ever guessed. */
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { PeopleRead } from '../../dashboards/data/people'
import { textSetting } from '../../dashboards/model/widget-name'
import { type Seen, seenOf } from '../../dashboards/widgets/people/whereabouts'
import type { PeopleTileData, PersonData } from '../tiles/PeopleTile'
import { labelOf } from '../tiles/rules'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { quietTile } from './plain'
import { stateOf } from './state'

export type PeopleDrawn =
  | { readonly kind: 'people'; readonly data: PeopleTileData }
  /** `retry`: a press reads again. */
  | { readonly kind: 'drawn'; readonly drawn: Drawn; readonly retry?: 'people' | 'tiles' }

function placeOf({ where }: Seen, { text }: MapContext): string {
  switch (where.at) {
    case 'home':
      return text('dashboardsApp.people.atHome')
    case 'away':
      return text('dashboardsApp.people.out')
    case 'place':
      return where.place
    case 'unknown':
      return text('dashboardsApp.tile.unknown')
  }
}

const TONES = { home: 'success', place: 'info', away: 'neutral', unknown: 'neutral' } as const

const initialOf = (name: string): string => ([...name.trim()][0] ?? '?').toLocaleUpperCase()

function personOf(person: Seen, context: MapContext): PersonData {
  const place = placeOf(person, context)
  return {
    key: person.key,
    deviceId: person.deviceId,
    initial: initialOf(person.name),
    place,
    tone: TONES[person.where.at],
    ...(person.where.at === 'unknown' && { unsure: true }),
    spoken: labelOf(
      person.name,
      place,
      context.stale ? context.text('dashboardsApp.tile.old') : '',
    ),
  }
}

export function peopleDrawn(
  context: MapContext,
  read: PeopleRead,
  tileOf: (deviceId: number) => TileRead,
): PeopleDrawn {
  const { text, widget } = context
  const name = textSetting(widget, 'title') ?? text('dashboardsApp.widget.people')
  const note = (line: string, retry?: 'people' | 'tiles'): PeopleDrawn => ({
    kind: 'drawn',
    drawn: quietTile(context, { name, line, icon: 'users' }, 'unknown'),
    ...(retry && { retry }),
  })
  if (read.status === 'pending') return note(text('dashboardsApp.tile.loading'))
  if (read.status === 'failed') return note(text('dashboardsApp.tile.unread'), 'people')
  const found = seenOf(read.people, tileOf, read.home)
  if (found.status === 'pending') return note(text('dashboardsApp.tile.loading'))
  if (found.status === 'failed') return note(text('dashboardsApp.tile.unread'), 'tiles')
  if (found.seen.length === 0) {
    return {
      kind: 'drawn',
      drawn: quietTile(context, { name, line: text('dashboardsApp.people.nobody'), icon: 'users' }),
    }
  }
  return {
    kind: 'people',
    data: {
      ...stateOf(context),
      size: drawingSize(context.size, 1),
      people: found.seen.map((person) => personOf(person, context)),
    },
  }
}
