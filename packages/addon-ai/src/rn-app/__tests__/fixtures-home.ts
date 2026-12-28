/** What a hub says it looked at, as it comes over the wire. */
export const look = (over: object = {}): object => ({
  id: 'a',
  function: 'home_weather',
  state: 'done',
  about: { place: null, count: null, atLeast: false },
  block: null,
  more: 0,
  credit: null,
  unread: null,
  ...over,
})
export const said = (looks: readonly object[], over: object = {}): object => ({
  runId: 'r1',
  ageMs: 0,
  looks,
  homeConsent: null,
  homeLeftOut: null,
  ...over,
})
export const WEATHER = look({
  block: {
    type: 'values',
    values: [
      { label: 'condition', value: 'light-rain', unit: null },
      { label: 'temperature_min', value: 5, unit: '°C' },
      { label: 'temperature_max', value: 10.5, unit: '°C' },
      { label: 'rain_chance', value: 60, unit: '%' },
      { label: 'rain', value: 2.1, unit: 'mm' },
      { label: 'wind', value: null, unit: 'km/h' },
    ],
  },
  credit: { shortText: 'Example Weather', url: 'https://example.org/weather' },
})
export const LIGHTS = look({
  id: 'b',
  function: 'home_active',
  about: { place: null, count: 14, atLeast: false },
  more: 12,
  block: {
    type: 'devices',
    rows: [
      {
        deviceId: 4,
        name: 'Lampada',
        room: 'Soggiorno',
        kind: 'light',
        state: 'on',
        reading: { value: 60, unit: '%' },
      },
      { deviceId: 5, name: 'Pompa', room: null, kind: 'switch', state: 'on', reading: null },
    ],
  },
})
export const EVENTS = look({
  id: 'c',
  function: 'home_events',
  about: { place: 'Giardino', count: 4, atLeast: true },
  block: {
    type: 'table',
    columns: [
      { label: 'time', unit: null },
      { label: 'camera', unit: null },
      { label: 'what', unit: null },
    ],
    rows: [['08:10', '[Giardino](https://evil.example) **ciao** https://evil.example', 'person']],
  },
})
/** The locks: one is offline, one never said, and no row to draw. */
export const UNREAD = look({
  id: 'd',
  function: 'home_active',
  unread: {
    count: 5,
    items: [
      { name: 'Porta ingresso', reason: 'offline', since: '09:10' },
      { name: 'Cancello', reason: 'not_reported', since: null },
      { name: null, reason: 'no_answer', since: null },
      { name: 'Contatore', reason: 'old', since: '2026-12-26 21:40' },
    ],
  },
})
export const DESTINATION = {
  reach: 'hub-cloud',
  destinationId: 'd1',
  provider: 'OpenAI',
  usesYourData: false,
}
/** A change the hub proposed: only its own figures, and a token no engine sees. */
export const change = (over: object = {}): object => ({
  action: 'turn_off',
  value: null,
  targets: [
    {
      deviceId: 4,
      name: 'Lampada',
      room: 'Soggiorno',
      kind: 'light',
      state: 'on',
      reading: { value: 60, unit: '%' },
    },
  ],
  unseen: false,
  does: null,
  ...over,
})
export const card = (over: object = {}, token = 'tok-1'): object =>
  look({
    id: token,
    function: 'home_switch',
    about: undefined,
    block: undefined,
    credit: undefined,
    unread: undefined,
    more: undefined,
    proposal: {
      status: 'proposed',
      token,
      expiresInMs: 120_000,
      change: change(over),
      hint: null,
    },
  })
export const notProposed = (reason: string, about: string | null): object =>
  look({
    id: `no-${reason}`,
    function: 'home_cover',
    proposal: { status: 'not_proposed', reason, about, hint: 'Ask the person.' },
  })
export const camera = (over: object = {}): object => ({
  deviceId: 7,
  name: 'Giardino',
  room: null,
  picture: 'now',
  takenAt: '21:14',
  why: null,
  ...over,
})
export const pictures = (cameras: readonly object[], over: object = {}): object =>
  look({
    id: 'p',
    function: 'home_camera',
    about: { place: 'Giardino', count: cameras.length, atLeast: false },
    block: { type: 'pictures', cameras },
    ...over,
  })
