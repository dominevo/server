/** The chips of a page with what they show now. */
import { type DashboardPage, type DashboardWidget, dashboardChipsOf } from '@dominevo/types/client'
import { useMemo } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { PageTiles } from '../../dashboards/data/page-tiles'
import { usePeopleRead } from '../../dashboards/data/people'
import type { Outcome } from '../commands/outcome'
import { type ChipRead, deviceChip, peopleChip } from '../map/chips'
import { PERSON } from '../native-host'
import { useWords } from '../words'
import { useBatteryValues } from './use-battery-values'

export function useChips(
  page: DashboardPage,
  tiles: PageTiles,
  stale: boolean,
  outcomes: ReadonlyMap<number, Outcome>,
): readonly ChipRead[] {
  const text = useWords()
  const { language } = useDashboardHost()
  const chips = useMemo(() => dashboardChipsOf(page), [page])
  // Who is of the house is read as the web's people widget reads it.
  const households = useMemo(
    () =>
      chips
        .filter((chip) => chip.source === 'people')
        .map(
          (chip): DashboardWidget => ({
            id: chip.id,
            source: 'core',
            widgetId: 'people',
            devices: [...chip.devices],
            config: {},
          }),
        ),
    [chips],
  )
  const people = usePeopleRead(PERSON, households)
  const charged = useMemo(
    () =>
      chips
        // The people of a house are many, and their chip says who is home, never a charge.
        .filter((chip) => chip.source === 'device' && chip.show === 'battery')
        .flatMap((chip) => chip.devices),
    [chips],
  )
  const batteries = useBatteryValues(charged)
  return chips.map((chip) => {
    const words = { text, language, stale: stale || people.stale || batteries.stale }
    if (chip.source === 'people') {
      const household = households.find((one) => one.id === chip.id)
      return household ? peopleChip(chip, words, people.readOf(household), tiles.tileOf) : null
    }
    const [deviceId = -1] = chip.devices
    return deviceChip(chip, words, {
      tile: tiles.tileOf(deviceId),
      battery: batteries.of(deviceId),
      command: outcomes.get(deviceId)?.status,
    })
  })
}
