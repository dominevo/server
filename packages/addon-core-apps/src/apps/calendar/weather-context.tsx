/**
 * weather-context — whether this person has the weather at all, the places they can look at, and the place they last
 * chose on the Weather page.
 *
 * The weather is offered when the session holds `weather.view` AND the hub answers its places. A person without the
 * permission, or an older hub without the capability, has no weather anywhere: no entry, no icon, no call that fails.
 * Every other read waits for that answer, so nothing here ever holds back the calendar. A question that failed for another
 * reason says neither yes nor no: nothing new is offered or remembered, and it is asked again when the person opens another
 * section, or by the host when the connection comes back.
 *
 * What is remembered is kept per hub and person (`useKitStorage`): the chosen place, and whether the entry was there
 * last time, so the bar opens with it instead of growing one entry a moment later.
 */
import { logger, useCapQuery, useKitStorage } from '@dominevo/viewer-kit'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useCalendarSections } from './calendar-sections-context.js'
import { useKitFeature } from './kit-parts.js'
import type { HubRead } from './use-calendar-data.js'
import {
  HOME_PLACE_ID,
  NOTHING_REMEMBERED,
  parseWeatherMemory,
  probeOf,
  weatherAccess,
  type WeatherMemory,
} from './weather-access.js'
import type { WeatherPlace } from './weather-types.js'

const WEATHER_FEATURE = 'weather.view'
const STORAGE_NAMESPACE = 'calendar'
const MEMORY_KEY = 'weather'
const PLACES_STALE_MS = 30_000
const NO_INPUT = {}

export interface WeatherState {
  /** The weather has its entry in the bar. */
  readonly offered: boolean
  /** The hub answered that there is no weather for this person (not "not known yet"). */
  readonly absent: boolean
  /** The hub answered that it has the weather for this person: a forecast may be asked. */
  readonly readable: boolean
  readonly places: HubRead<readonly WeatherPlace[]>
  readonly placeId: string
  readonly choosePlace: (placeId: string) => void
  /** The sheet that adds a place is open, whichever page asked for it. */
  readonly adding: boolean
  readonly setAdding: (adding: boolean) => void
}

const noop = (): void => undefined
const NO_WEATHER: WeatherState = {
  offered: false,
  absent: false,
  readable: false,
  places: { data: undefined, isError: false, paused: false, refetch: noop },
  placeId: HOME_PLACE_ID,
  choosePlace: noop,
  adding: false,
  setAdding: noop,
}
const WeatherContext = createContext<WeatherState>(NO_WEATHER)

interface MemoryApi {
  readonly memory: WeatherMemory
  readonly remember: (patch: Partial<WeatherMemory>) => void
}

function useWeatherMemory(): MemoryApi {
  const storage = useKitStorage(STORAGE_NAMESPACE)
  const [memory, setMemory] = useState<WeatherMemory>(NOTHING_REMEMBERED)
  const latest = useRef(memory)
  // What was decided before the store answered goes on top of what it holds.
  const early = useRef<Partial<WeatherMemory>>({})
  const loaded = useRef(false)
  const show = useCallback((next: WeatherMemory): void => {
    latest.current = next
    setMemory(next)
  }, [])
  const write = useCallback(
    (next: WeatherMemory): void =>
      void storage
        .setItem(MEMORY_KEY, JSON.stringify(next))
        .catch((error: unknown) =>
          logger.warn('calendar', 'the weather place was not remembered', { error: String(error) }),
        ),
    [storage],
  )
  useEffect(() => {
    let current = true
    loaded.current = false
    early.current = {}
    show(NOTHING_REMEMBERED)
    if (!storage.ready) return undefined
    storage.getItem(MEMORY_KEY).then(
      (raw) => {
        if (!current) return
        const decided = Object.keys(early.current).length > 0
        const next = { ...parseWeatherMemory(raw), ...early.current }
        loaded.current = true
        show(next)
        if (decided) write(next)
      },
      (error: unknown) =>
        logger.warn('calendar', 'the weather place could not be read', { error: String(error) }),
    )
    return () => {
      current = false
    }
  }, [storage, show, write])
  const remember = useCallback(
    (patch: Partial<WeatherMemory>): void => {
      const next = { ...latest.current, ...patch }
      show(next)
      if (loaded.current) write(next)
      else early.current = { ...early.current, ...patch }
    },
    [show, write],
  )
  return { memory, remember }
}

export interface WeatherProviderProps {
  readonly children: React.ReactNode
}

export function WeatherProvider({ children }: WeatherProviderProps): React.JSX.Element {
  const feature = useKitFeature(WEATHER_FEATURE)
  const { memory, remember } = useWeatherMemory()
  const [adding, setAdding] = useState(false)
  const query = useCapQuery<readonly WeatherPlace[] | null>(
    'weatherForecast',
    'listPlaces',
    NO_INPUT,
    { enabled: feature === 'granted', retry: false, staleTimeMs: PLACES_STALE_MS },
  )
  const { data, isError, refetch } = query
  const probe = probeOf(query)
  const { offered, readable } = weatherAccess({ feature, probe, remembered: memory.offered })
  const settled =
    feature === 'denied' || (feature === 'granted' && (probe === 'has' || probe === 'missing'))
  useEffect(() => {
    if (settled && offered !== memory.offered) remember({ offered })
  }, [settled, offered, memory.offered, remember])

  const absent = settled && !offered

  const { active } = useCalendarSections()
  const section = useRef(active)
  useEffect(() => {
    // Only a change of section asks, never the failure itself: that would ask for ever.
    if (section.current === active) return
    section.current = active
    if (probe === 'failed') void refetch()
  }, [active, probe, refetch])

  const paused = query.isPending && !query.isFetching
  const places = useMemo<HubRead<readonly WeatherPlace[]>>(
    () => ({ data: data ?? undefined, isError, paused, refetch: () => void refetch() }),
    [data, isError, paused, refetch],
  )
  const choosePlace = useCallback((placeId: string): void => remember({ placeId }), [remember])
  const value = useMemo<WeatherState>(
    () => ({
      offered,
      absent,
      readable,
      places,
      placeId: memory.placeId,
      choosePlace,
      adding,
      setAdding,
    }),
    [offered, absent, readable, places, memory.placeId, choosePlace, adding],
  )
  return <WeatherContext.Provider value={value}>{children}</WeatherContext.Provider>
}

/** Without a provider above there is no weather. */
export function useWeather(): WeatherState {
  return useContext(WeatherContext)
}
