/**
 * What the Chat covers of a home (planning#1691): the REVIEWED list behind `docs/reference/assistant.md`.
 *
 * Every device-facing capability has an entry: what the Chat reads of it, what it may propose, what is
 * left out on purpose with the reason, and what is simply not there yet. `check-chat-coverage` refuses a
 * capability without one and an entry that says something the functions do not do, so a new capability
 * is decided about in the change that adds it. Words for the people who use the app: no internals.
 */

export const AREAS = {
  lights: 'Lights and switches',
  openings: 'Doors, windows, covers and locks',
  climate: 'Climate and water',
  safety: 'Alarm and safety',
  sensors: 'Sensors',
  cameras: 'Cameras',
  media: 'TV, music and messages',
  appliances: 'Appliances and pets',
  energy: 'Energy',
  weather: 'Weather',
  people: 'People and vehicles',
  runs: 'Scenes, scripts and automations',
  care: 'Batteries, faults and updates',
  setup: 'Setting up devices',
} as const
export type Area = keyof typeof AREAS

/** Why something is left out on purpose. A new reason is a decision: it is added here and reviewed. */
export const LEFT_OUT = {
  by_hand: 'A mistake there can do harm or open the house: it is done by hand in the app.',
  setup: 'It sets up a device and is done once, on the page of the device.',
  access: 'It holds passwords, codes or access to a device.',
  position: 'Where a person or a vehicle is stays on its own page.',
  live: 'Live video and talking need a page of their own.',
  destructive: 'It deletes, restarts or updates: it is done on purpose, by hand.',
  system: 'The system uses it by itself: there is nothing to ask.',
} as const
export type LeftOutReason = keyof typeof LEFT_OUT

export interface CoverageEntry {
  readonly area: Area
  /** What it is, for a person. */
  readonly name: string
  /** Functions that read it. */
  readonly reads?: readonly string[]
  /** Functions that may propose a change of it; the person confirms each one. */
  readonly proposes?: readonly string[]
  readonly leftOut?: { readonly what: string; readonly why: LeftOutReason }
  /** Not there yet, and nothing speaks against it. */
  readonly missing?: string
}

const STATE = ['home_devices', 'home_active'] as const
/** What a sensor senses is said of it, and is never among what is on. */
const SENSED = ['home_devices'] as const
const plumbing = (area: Area, name: string): CoverageEntry => ({
  area,
  name,
  leftOut: { what: 'All of it', why: 'system' },
})
const setup = (area: Area, name: string): CoverageEntry => ({
  area,
  name,
  leftOut: { what: 'Changing it', why: 'setup' },
})

/** Every capability a device can have, by its name. */
export const DEVICE_COVERAGE: Readonly<Record<string, CoverageEntry>> = {
  // Lights and switches
  switch: {
    area: 'lights',
    name: 'On and off',
    reads: STATE,
    proposes: ['home_switch'],
    leftOut: {
      what: 'A switch that protects something, or cutting the power and back',
      why: 'by_hand',
    },
  },
  brightness: { area: 'lights', name: 'Brightness', reads: STATE, missing: 'Changing it' },
  color: { area: 'lights', name: 'Colour of a light', missing: 'Reading and changing it' },
  button: { area: 'lights', name: 'Buttons', missing: 'Pressing one' },
  'motion-trigger': setup('lights', 'Turning on with movement'),

  // Openings
  contact: { area: 'openings', name: 'Door and window contacts', reads: STATE },
  cover: {
    area: 'openings',
    name: 'Shutters, blinds, curtains and awnings',
    reads: STATE,
    proposes: ['home_cover'],
    leftOut: { what: 'Garage doors, gates and doors', why: 'by_hand' },
  },
  'lock-control': {
    area: 'openings',
    name: 'Locks',
    reads: STATE,
    leftOut: { what: 'Locking, unlocking and opening', why: 'by_hand' },
  },
  'lock-credentials': {
    area: 'openings',
    name: 'Codes and users of a lock',
    leftOut: { what: 'All of it', why: 'access' },
  },

  // Climate and water
  'climate-control': {
    area: 'climate',
    name: 'Thermostats and air conditioners',
    reads: STATE,
    proposes: ['home_temperature'],
    missing: 'Mode, fan and presets',
  },
  'heating-valve': { area: 'climate', name: 'Heating valves', missing: 'How far one is open' },
  humidifier: { area: 'climate', name: 'Humidifiers', reads: STATE, missing: 'Changing it' },
  'fan-control': { area: 'climate', name: 'Speed of a fan', missing: 'Reading and changing it' },
  'heat-pump-status': { area: 'climate', name: 'Heat pumps', missing: 'Reading its figures' },
  'heat-pump-control': {
    area: 'climate',
    name: 'Modes of a heat pump',
    leftOut: { what: 'Changing them', why: 'by_hand' },
  },
  'water-heater': {
    area: 'climate',
    name: 'Water heaters',
    missing: 'Reading its temperature',
    leftOut: { what: 'Changing it', why: 'by_hand' },
  },
  valve: {
    area: 'climate',
    name: 'Water and gas valves',
    reads: STATE,
    leftOut: { what: 'Opening and closing', why: 'by_hand' },
  },

  // Alarm and safety
  'alarm-panel': {
    area: 'safety',
    name: 'The alarm',
    reads: STATE,
    leftOut: { what: 'Arming, disarming and setting it off', why: 'by_hand' },
  },
  siren: {
    area: 'safety',
    name: 'Sirens',
    reads: STATE,
    leftOut: { what: 'Sounding and silencing', why: 'by_hand' },
  },
  smoke: { area: 'safety', name: 'Smoke', reads: SENSED },
  gas: { area: 'safety', name: 'Gas', reads: SENSED },
  flood: { area: 'safety', name: 'Water leaks', reads: SENSED },
  'carbon-monoxide': { area: 'safety', name: 'Carbon monoxide', missing: 'Reading it' },
  tamper: { area: 'safety', name: 'Tampering with a device', missing: 'Reading it' },

  // Sensors
  'temperature-sensor': { area: 'sensors', name: 'Temperature', reads: SENSED },
  'humidity-sensor': { area: 'sensors', name: 'Humidity', reads: SENSED },
  motion: { area: 'sensors', name: 'Movement', reads: SENSED },
  binary: { area: 'sensors', name: 'Sensors that say yes or no', reads: SENSED },
  'air-quality-sensor': { area: 'sensors', name: 'Air quality', missing: 'Reading it' },
  'ambient-light-sensor': { area: 'sensors', name: 'Light level', missing: 'Reading it' },
  'pressure-sensor': { area: 'sensors', name: 'Pressure', missing: 'Reading it' },
  'numeric-sensor': { area: 'sensors', name: 'Sensors with a figure', missing: 'Reading it' },
  'enum-sensor': { area: 'sensors', name: 'Sensors with a word', missing: 'Reading it' },
  vibration: { area: 'sensors', name: 'Vibration', missing: 'Reading it' },
  connectivity: { area: 'sensors', name: 'Sensors of a connection', missing: 'Reading it' },
  'event-emitter': {
    area: 'sensors',
    name: 'Remotes and their presses',
    missing: 'The last press',
  },
  control: {
    area: 'sensors',
    name: 'Values and choices a device offers',
    missing: 'Reading and changing them',
  },

  // Cameras
  snapshot: { area: 'cameras', name: 'The picture of a camera', reads: ['home_camera'] },
  'pipeline-analytics': {
    area: 'cameras',
    name: 'What the cameras saw',
    reads: ['home_events'],
    leftOut: { what: 'Deleting events', why: 'destructive' },
    missing: 'Days before today',
  },
  doorbell: { area: 'cameras', name: 'Doorbells', missing: 'The last ring' },
  videoclips: { area: 'cameras', name: 'Clips', missing: 'Finding and showing one' },
  recording: { area: 'cameras', name: 'Recorded video', missing: 'Showing an earlier moment' },
  'scene-monitor': { area: 'cameras', name: 'Watched scenes', missing: 'Reading how one is' },
  'audio-metrics': { area: 'cameras', name: 'Sound level', missing: 'Reading it' },
  ptz: {
    area: 'cameras',
    name: 'Moving a camera',
    missing: 'Moving it',
  },
  navigation: {
    area: 'cameras',
    name: 'Driving a camera on wheels',
    missing: 'Driving it',
  },
  'webrtc-session': {
    area: 'cameras',
    name: 'Live video',
    leftOut: { what: 'Watching live', why: 'live' },
  },
  intercom: {
    area: 'cameras',
    name: 'Talking through a camera',
    leftOut: { what: 'Talking', why: 'live' },
  },
  'privacy-mask': setup('cameras', 'Covered parts of the picture'),
  'camera-credentials': {
    area: 'cameras',
    name: 'Access data of a camera',
    leftOut: { what: 'All of it', why: 'access' },
  },
  'camera-grid-layout': setup('cameras', 'Layout of the cameras'),
  'day-night': setup('cameras', 'Day and night mode'),
  'image-settings': setup('cameras', 'Picture settings'),
  osd: setup('cameras', 'Text on the picture'),
  'stream-params': setup('cameras', 'Video quality'),
  'motion-zones': setup('cameras', 'Movement zones of a camera'),
  zones: setup('cameras', 'Zones'),
  'zone-rules': setup('cameras', 'Rules of the zones'),
  'native-object-detection': setup('cameras', 'Detection in the camera'),
  'ptz-autotrack': setup('cameras', 'Following a subject'),
  'recording-onboard': setup('cameras', 'Recording in the camera'),
  'doorbell-call': setup('cameras', 'Calls of a doorbell'),
  'device-extension': setup('cameras', 'Extra parts of a camera'),
  'audio-analysis': plumbing('cameras', 'Recognition of sounds'),
  'camera-pipeline-config': plumbing('cameras', 'How a camera is analysed'),
  'camera-streams': plumbing('cameras', 'Video streams'),
  'detection-pipeline': plumbing('cameras', 'Recognition in pictures'),
  'motion-detection': plumbing('cameras', 'Recognition of movement'),
  'low-power-sleep': plumbing('cameras', 'Sleep of a battery camera'),
  'recording-signal': plumbing('cameras', 'Marks for recording'),
  'stream-catalog': plumbing('cameras', 'List of the video streams'),
  'stream-signals': plumbing('cameras', 'State of the video streams'),
  'zone-analytics': plumbing('cameras', 'Counts of the zones'),

  // TV, music and messages
  'media-player': {
    area: 'media',
    name: 'TVs and speakers',
    reads: STATE,
    missing: 'Volume, channel and what plays',
  },
  'do-not-disturb': { area: 'media', name: 'Do not disturb', missing: 'Reading and changing it' },
  notifier: { area: 'media', name: 'Messages to a device', missing: 'Sending one' },
  image: { area: 'media', name: 'Pictures a device shows', missing: 'Showing it' },
  'ir-transmitter': {
    area: 'media',
    name: 'Infrared remotes',
    leftOut: { what: 'Learning codes', why: 'setup' },
    missing: 'Sending a code',
  },

  // Appliances and pets
  'running-state': { area: 'appliances', name: 'Running or not', reads: STATE },
  'vacuum-control': {
    area: 'appliances',
    name: 'Robot vacuums',
    reads: STATE,
    missing: 'Starting and sending it back',
  },
  'lawn-mower-control': {
    area: 'appliances',
    name: 'Robot mowers',
    reads: STATE,
    missing: 'Starting and sending it back',
  },
  dishwasher: {
    area: 'appliances',
    name: 'Programs of an appliance',
    missing: 'Program and time left, and starting it',
  },
  'device-runs': { area: 'appliances', name: 'Finished washes', missing: 'Reading them' },
  'pet-feeder': {
    area: 'appliances',
    name: 'Pet feeders',
    missing: 'The last meal and the food left, and giving a meal',
  },
  'pet-fountain': { area: 'appliances', name: 'Pet fountains', missing: 'Reading its water' },
  'pump-cycle': setup('appliances', 'Pump times of a fountain'),
  'timed-run': setup('appliances', 'Timed runs of a fountain'),

  // Energy
  'energy-system': { area: 'energy', name: 'Solar, battery and grid', reads: ['home_energy'] },
  'power-meter': { area: 'energy', name: 'Use of one device', missing: 'Reading it' },
  meter: { area: 'energy', name: 'Water, gas and other meters', missing: 'Reading them' },
  'power-source': {
    area: 'energy',
    name: 'The power a device hangs on',
    leftOut: { what: 'Cutting it', why: 'destructive' },
  },

  // Weather
  weather: { area: 'weather', name: 'Weather services', reads: ['home_weather'] },
  'weather-station': {
    area: 'weather',
    name: 'The weather station of the home',
    reads: ['home_weather'],
  },

  // People and vehicles
  presence: { area: 'people', name: 'Who is at home', missing: 'Reading it' },
  location: {
    area: 'people',
    name: 'Position on the map',
    leftOut: { what: 'All of it', why: 'position' },
  },
  vehicle: {
    area: 'people',
    name: 'Vehicles',
    missing: 'Charge and range',
    leftOut: { what: 'Where it is', why: 'position' },
  },

  // Scenes, scripts and automations
  'script-runner': { area: 'runs', name: 'Scripts', proposes: ['home_run'] },
  'automation-control': {
    area: 'runs',
    name: 'Automations of a connected system',
    proposes: ['home_run'],
    missing: 'Turning one on or off',
  },

  // Batteries, faults and updates
  battery: { area: 'care', name: 'Batteries', reads: ['home_batteries'] },
  consumables: {
    area: 'care',
    name: 'Filters and other parts that wear',
    reads: ['home_batteries'],
    missing: 'Marking one as replaced',
  },
  'device-status': { area: 'care', name: 'Reachable or not', reads: STATE },
  error: { area: 'care', name: 'Faults a device reports', missing: 'Reading them' },
  'network-link': { area: 'care', name: 'Signal of a device', missing: 'Reading it' },
  update: {
    area: 'care',
    name: 'Updates of a device',
    missing: 'Saying that there is one',
    leftOut: { what: 'Installing it', why: 'destructive' },
  },
  reboot: {
    area: 'care',
    name: 'Restarting a device',
    leftOut: { what: 'All of it', why: 'destructive' },
  },
  workload: {
    area: 'care',
    name: 'Containers and virtual machines',
    missing: 'Saying which run',
    leftOut: { what: 'Starting and stopping', why: 'destructive' },
  },

  // Setting up devices
  accessories: setup('setup', 'Parts of a device'),
  resync: setup('setup', 'Reading a device again'),
  'device-ops': setup('setup', 'Settings and removal of a device'),
  'device-admin-link': plumbing('setup', 'Link to the page of a device'),
  'device-state-refresh': plumbing('setup', 'Refresh of the state'),
  'device-transitions': plumbing('setup', 'History of the state'),
  'feature-probe': plumbing('setup', 'What a device can do'),
  'group-active': plumbing('setup', 'State of a group'),
  'group-commands': plumbing('setup', 'Commands of a group'),
  'group-status': plumbing('setup', 'Members of a group'),
}

/** What is not a device: reviewed by hand, and complete only as far as the functions go. */
export const HOME_COVERAGE: readonly CoverageEntry[] = [
  { area: 'weather', name: 'The forecast', reads: ['home_weather'] },
  {
    area: 'people',
    name: 'Calendars',
    reads: ['home_calendar'],
    missing: 'Adding and changing an event',
  },
  {
    area: 'runs',
    name: 'Actions and scenes',
    proposes: ['home_run'],
    leftOut: { what: 'One that reaches something done by hand', why: 'by_hand' },
  },
  { area: 'runs', name: 'Automations and schedules', missing: 'Creating and changing one' },
  { area: 'media', name: 'Notifications', missing: 'Rules, silence and sending one' },
]
