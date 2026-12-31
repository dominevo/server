/**
 * Stands for the host's kit in the specs. `host` is what a spec sets: who is signed in (their storage
 * and places), the hub's answers, the connection and whether the app is on screen.
 */
import {
  createElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

export { useKitValueDrag } from './value-drag'

export type FakeAnswer = (input: unknown) => unknown

export interface SentCommand {
  readonly path: string
  readonly input: object | undefined
  readonly options: { readonly signal?: AbortSignal; readonly deadlineMs?: number } | undefined
}

/** What the kit's `mutate` rejects with. */
export const commandError = (failure: 'not-sent' | 'refused' | 'unknown', code?: string): Error =>
  Object.assign(new Error(failure), { failure, ...(code !== undefined && { code }) })

interface FakeHost {
  person: string
  status: 'connected' | 'connecting' | 'offline'
  frameActive: boolean
  language: 'en' | 'it'
  /** The tag the phone writes its dates with; the language where a spec says none. */
  dateLocale: string | null
  /** The theme: a spec that looks at a colour names the tokens it wants to see. */
  mode: 'dark' | 'light'
  colors: Readonly<Record<string, string>>
  /** `capability.method` to what the hub answers; a method that is not here does not exist on it. */
  answers: Map<string, FakeAnswer>
  calls: string[]
  /** Person to place name to value: kept as the viewer keeps it, per person. */
  places: Map<string, Map<string, unknown>>
  warnings: string[]
  /** `capability.method` to what a command is answered, or throws. */
  commands: Map<string, FakeAnswer>
  /** Every command the app tried to send, a hub that was not there included. */
  attempts: string[]
  /** What the app logged as information, with the data it gave. */
  logs: { readonly message: string; readonly data: unknown }[]
  /** Every command that left, with its signal and deadline. */
  sent: SentCommand[]
  /** Who is told when devices change: the app registers, a spec fires. */
  deviceListeners: Set<(ids: readonly number[]) => void>
  /** Every key the remote pads sent, as `<device>:<key>`. */
  keys: string[]
  /** The height a box with this test id says it has. */
  heights: Map<string, number>
  /** The width a box with this test id says it has. */
  widths: Map<string, number>
  /** The devices whose page the app asked for, and what the viewer says of the asking. */
  opened: number[]
  openAnswer: 'opened' | 'pending' | 'unavailable'
  /** What a camera's picture says of itself. */
  pictureState: 'still' | 'live'
  notices: string[]
}

const fresh = (): FakeHost => ({
  person: 'a',
  status: 'connected',
  frameActive: true,
  language: 'en',
  dateLocale: null,
  mode: 'dark',
  colors: {},
  answers: new Map(),
  calls: [],
  places: new Map(),
  warnings: [],
  commands: new Map(),
  sent: [],
  attempts: [],
  logs: [],
  deviceListeners: new Set(),
  keys: [],
  heights: new Map(),
  widths: new Map(),
  opened: [],
  openAnswer: 'opened',
  pictureState: 'still',
  notices: [],
})

export let host: FakeHost = fresh()
const listeners = new Set<() => void>()
let version = 0

export function resetHost(): void {
  host = fresh()
  version += 1
}

/** A change of the host the screens must see: connection, frame. */
export function change(next: Partial<FakeHost>): void {
  Object.assign(host, next)
  version += 1
  for (const listener of listeners) listener()
}

const useHostState = (): number =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version,
  )

const client = {
  query: async (capability: string, method: string, input?: object): Promise<unknown> => {
    const path = `${capability}.${method}`
    host.calls.push(path)
    if (host.status !== 'connected') throw new Error('not connected')
    const answer = host.answers.get(path)
    return answer ? answer(input) : null
  },
  mutate: async (
    capability: string,
    method: string,
    input?: object,
    options?: { readonly signal?: AbortSignal; readonly deadlineMs?: number },
  ): Promise<unknown> => {
    const path = `${capability}.${method}`
    host.attempts.push(path)
    if (host.status !== 'connected') throw commandError('not-sent')
    host.sent.push({ path, input, options })
    const answer = host.commands.get(path)
    if (!answer) throw commandError('not-sent')
    return answer(input)
  },
}

export const useCapClient = () => client
export const useKitHubConnection = () => {
  useHostState()
  return { status: host.status, since: 0 }
}
export const useKitFrameActive = (): boolean => {
  useHostState()
  return host.frameActive
}
export function useKitDeviceChanges(
  ids: readonly number[],
  changed: (ids: readonly number[]) => void,
): void {
  const key = ids.join(',')
  useEffect(() => {
    const listen = (which: readonly number[]): void => {
      if (which.some((id) => key.split(',').includes(String(id)))) changed(which)
    }
    host.deviceListeners.add(listen)
    return () => void host.deviceListeners.delete(listen)
  }, [key, changed])
}

export function fireDeviceChange(...ids: number[]): void {
  for (const listener of host.deviceListeners) listener(ids)
}
export const useHubUrl = () => (path: string) =>
  path.startsWith('/') ? `https://hub.test${path}` : path
export const useAuthHeaders = () => (): Record<string, string> | undefined => ({
  Authorization: 'Bearer test',
})
export const useKitLanguage = () => ({ preference: host.language, resolved: host.language })

export const useDateLocale = (): string => host.dateLocale ?? host.language

export function useKitCatalog(catalogs: Record<string, Record<string, string>>) {
  const texts = catalogs[host.language] ?? catalogs['en'] ?? {}
  return (key: string, vars?: Record<string, string | number>): string => {
    const form = vars?.['count'] === 1 ? 'one' : 'other'
    const text = (vars?.['count'] === undefined ? undefined : texts[`${key}_${form}`]) ?? texts[key]
    return (text ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars?.[name] ?? ''))
  }
}

export function useKitPlace(name: string) {
  const [person] = useState(() => host.person)
  const places = host.places.get(person) ?? new Map<string, unknown>()
  host.places.set(person, places)
  const [value, setValue] = useState<unknown>(() => places.get(name) ?? null)
  return {
    ready: true,
    value,
    set: (next: unknown) => {
      places.set(name, next)
      setValue(next)
    },
  }
}

export const useKitTheme = () => ({
  mode: host.mode,
  colors: host.colors,
  spacing: { xs: 2, sm: 4, md: 8, lg: 12, xl: 16, '2xl': 24, '3xl': 32 },
  radius: { sm: 4, md: 6, lg: 8, xl: 12, tile: 24, pill: 999 },
  typography: {
    size: { xs: 11, sm: 12, md: 14, lg: 16, xl: 20 },
    weight: { regular: '500', medium: '600', bold: '700' },
  },
})

export const logger = {
  debug: () => {},
  info: (_scope: string, message: string, data?: unknown) => void host.logs.push({ message, data }),
  warn: (scope: string, message: string) => void host.warnings.push(`${scope}: ${message}`),
  error: () => {},
}

export const KitScreenScroll = ({ children }: { children?: ReactNode }): ReactElement =>
  createElement('div', { 'data-testid': 'scroll' }, children)

export const Section = ({
  title,
  children,
}: {
  title?: string
  children?: ReactNode
}): ReactElement =>
  createElement(
    'section',
    null,
    title === undefined ? null : createElement('h2', null, title),
    children,
  )

export const SkeletonBox = (): ReactElement => {
  useEffect(() => {}, [])
  return createElement('div', { 'data-testid': 'skeleton' })
}

export function EmptyState(props: {
  title: string
  body?: string
  action?: { label: string; onPress: () => void }
}): ReactElement {
  return createElement(
    'div',
    null,
    createElement('strong', null, props.title),
    props.body === undefined ? null : createElement('p', null, props.body),
    props.action === undefined
      ? null
      : createElement('button', { onClick: props.action.onPress }, props.action.label),
  )
}

export const Icon = ({ name, color }: { name: string; color?: string }): ReactElement =>
  createElement('i', { 'data-icon': name, 'data-color': color })

export const Sparkline = (props: {
  samples?: readonly (number | null)[]
  tone?: string
}): ReactElement =>
  createElement('div', {
    'data-testid': 'sparkline',
    'data-tone': props.tone,
    'data-samples': JSON.stringify(props.samples ?? []),
  })

export function SegmentedControl(props: {
  options: readonly { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}): ReactElement {
  return createElement(
    'div',
    null,
    ...props.options.map((one) =>
      createElement(
        'button',
        {
          key: one.value,
          'aria-pressed': one.value === props.value,
          onClick: () => props.onChange(one.value),
        },
        one.label,
      ),
    ),
  )
}

export function KitCameraPicture(props: {
  deviceId: number
  live: string
  playing?: boolean
  onStatusChange?: (status: { state: string }) => void
}) {
  const said = props.onStatusChange
  useEffect(() => {
    if (host.pictureState !== 'still') said?.({ state: host.pictureState })
  }, [said])
  return createElement('div', {
    'data-testid': 'picture',
    'data-live': props.live,
    'data-playing': String(props.playing === true),
  })
}

export function SheetModal({
  visible,
  dialogLabel,
  onClose,
  children,
}: {
  visible: boolean
  dialogLabel?: string
  /** The back gesture of the phone, and the backdrop. */
  onClose?: () => void
  children?: ReactNode
}): ReactElement | null {
  return visible
    ? createElement(
        'div',
        { role: 'dialog', 'aria-label': dialogLabel },
        createElement('span', { 'data-testid': 'modal-back', onClick: onClose }),
        children,
      )
    : null
}

export function SheetHeader(props: {
  title: string
  actions?: ReactNode
  onClose?: () => void
  closeLabel?: string
}): ReactElement {
  return createElement(
    'header',
    null,
    createElement('h2', null, props.title),
    props.actions,
    createElement('button', { 'aria-label': props.closeLabel, onClick: props.onClose }),
  )
}

export function Button(props: {
  label: string
  onPress: () => void
  disabled?: boolean
}): ReactElement {
  return createElement(
    'button',
    { onClick: props.onPress, disabled: props.disabled === true },
    props.label,
  )
}

/** How often the stub of the pad repeats a held key, ms. */
export const STUB_REPEAT_MS = 5

/**
 * Stands for the kit's pad with the one thing the app relies on: a held key repeats until the finger
 * lifts or the pad is taken away. What the kit does beyond that is specified in the viewer.
 */
export function KitRemotePad({ deviceId }: { deviceId: number }): ReactElement {
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const lift = (): void => clearInterval(timer.current)
  useEffect(() => lift, [])
  return createElement(
    'div',
    { 'data-testid': `remote-pad-${String(deviceId)}` },
    createElement(
      'button',
      {
        onPointerDown: () => {
          timer.current = setInterval(
            () => void host.keys.push(`${String(deviceId)}:up`),
            STUB_REPEAT_MS,
          )
        },
        onPointerUp: lift,
      },
      'Up',
    ),
  )
}

/** The pages of devices the app asked the viewer to open, and what the viewer answers. */
export const useKitOpenDevice =
  () =>
  (deviceId: number): string => {
    host.opened.push(deviceId)
    return host.openAnswer
  }

export const useNotice =
  () =>
  ({ title }: { title: string }): void =>
    void host.notices.push(title)
