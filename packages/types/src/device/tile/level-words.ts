/**
 * The words a device LEVEL (S / M / L / Row, planning#1417) says that no hero text already says:
 * the header of each group and the label of each reading. One literal phrase each, so the catalog
 * extraction reads them (`heroPhrase` with a literal key and English); the hub renders them in the
 * caller's language when it builds a design.
 */

import type { Phrase } from '../../i18n/phrase.js'
import { heroPhrase } from '../hero/hero-draft.js'

/** The header of every group a level spec may name. */
export const LEVEL_GROUP_LABELS = {
  humidity: heroPhrase('level.group.humidity', 'Humidity'),
  battery: heroPhrase('level.group.battery', 'Battery'),
  signal: heroPhrase('level.group.signal', 'Signal'),
  trend: heroPhrase('level.group.trend', 'Last 24 hours'),
  usage: heroPhrase('level.group.usage', 'Usage'),
  power: heroPhrase('level.group.power', 'Power'),
  energy: heroPhrase('level.group.energy', 'Energy'),
  electrical: heroPhrase('level.group.electrical', 'Electrical'),
  comfort: heroPhrase('level.group.comfort', 'Comfort'),
  air: heroPhrase('level.group.air', 'Air'),
  particles: heroPhrase('level.group.particles', 'Particles'),
  temperature: heroPhrase('level.group.temperature', 'Temperature'),
  wind: heroPhrase('level.group.wind', 'Wind'),
  rain: heroPhrase('level.group.rain', 'Rain'),
  sun: heroPhrase('level.group.sun', 'Sun'),
  pressure: heroPhrase('level.group.pressure', 'Pressure'),
  solar: heroPhrase('level.group.solar', 'Solar'),
  grid: heroPhrase('level.group.grid', 'Grid'),
  home: heroPhrase('level.group.home', 'Home'),
  storage: heroPhrase('level.group.storage', 'Storage'),
  water: heroPhrase('level.group.water', 'Water'),
  food: heroPhrase('level.group.food', 'Food'),
  charge: heroPhrase('level.group.charge', 'Charge'),
  cpu: heroPhrase('level.group.cpu', 'CPU'),
  memory: heroPhrase('level.group.memory', 'Memory'),
  network: heroPhrase('level.group.network', 'Network'),
  position: heroPhrase('level.group.position', 'Position'),
  heatPump: heroPhrase('level.group.heatPump', 'Heat pump'),
  parts: heroPhrase('level.group.parts', 'Parts'),
} as const satisfies Readonly<Record<string, Phrase>>
export type LevelGroupId = keyof typeof LEVEL_GROUP_LABELS

/** The label of every reading a group may hold (a reading alone in its group shows only its value). */
export const LEVEL_READING_LABELS = {
  temperature: heroPhrase('level.reading.temperature', 'Temperature'),
  humidity: heroPhrase('level.reading.humidity', 'Humidity'),
  power: heroPhrase('level.reading.power', 'Power'),
  energy: heroPhrase('level.reading.energy', 'Energy'),
  voltage: heroPhrase('level.reading.voltage', 'Voltage'),
  current: heroPhrase('level.reading.current', 'Current'),
  battery: heroPhrase('level.reading.battery', 'Battery'),
  illuminance: heroPhrase('level.reading.illuminance', 'Light'),
  co2: heroPhrase('level.reading.co2', 'CO2'),
  voc: heroPhrase('level.reading.voc', 'VOC'),
  pm25: heroPhrase('level.reading.pm25', 'PM2.5'),
  pm10: heroPhrase('level.reading.pm10', 'PM10'),
  aqi: heroPhrase('level.reading.aqi', 'Index'),
  signal: heroPhrase('level.reading.signal', 'Signal'),
  target: heroPhrase('level.reading.target', 'Target'),
  pressure: heroPhrase('level.reading.pressure', 'Pressure'),
  wind: heroPhrase('level.reading.wind', 'Wind'),
  gust: heroPhrase('level.reading.gust', 'Gust'),
  rainRate: heroPhrase('level.reading.rainRate', 'Rate'),
  rainDay: heroPhrase('level.reading.rainDay', 'Today'),
  uv: heroPhrase('level.reading.uv', 'UV'),
  solar: heroPhrase('level.reading.solar', 'Radiation'),
  waterLevel: heroPhrase('level.reading.waterLevel', 'Level'),
  waterVolume: heroPhrase('level.reading.waterVolume', 'Volume'),
  foodLevel: heroPhrase('level.reading.foodLevel', 'Level'),
  range: heroPhrase('level.reading.range', 'Range'),
  cpu: heroPhrase('level.reading.cpu', 'CPU'),
  memory: heroPhrase('level.reading.memory', 'Memory'),
  netRx: heroPhrase('level.reading.netRx', 'Received'),
  netTx: heroPhrase('level.reading.netTx', 'Sent'),
  volume: heroPhrase('level.reading.volume', 'Volume'),
  position: heroPhrase('level.reading.position', 'Position'),
  brightness: heroPhrase('level.reading.brightness', 'Brightness'),
  charge: heroPhrase('level.reading.charge', 'Charge'),
  solarPower: heroPhrase('level.reading.solarPower', 'Solar'),
  gridPower: heroPhrase('level.reading.gridPower', 'Grid'),
  housePower: heroPhrase('level.reading.housePower', 'Home'),
  storageCharge: heroPhrase('level.reading.storageCharge', 'Battery'),
  storagePower: heroPhrase('level.reading.storagePower', 'Storage'),
  workloadTemp: heroPhrase('level.reading.workloadTemp', 'Temperature'),
} as const satisfies Readonly<Record<string, Phrase>>
export type LevelReadingLabelId = keyof typeof LEVEL_READING_LABELS

/** The label of the button that opens the device's own page (a control a compact level cannot draw). */
export const LEVEL_OPEN_LABEL: Phrase = heroPhrase('level.open', 'More')

/** The two buttons a detail-row toggle becomes: a design is state-free, so it names both ways. */
export const LEVEL_TOGGLE_ON_LABEL: Phrase = heroPhrase('level.toggle.on', 'On')
export const LEVEL_TOGGLE_OFF_LABEL: Phrase = heroPhrase('level.toggle.off', 'Off')

/** The words of a fan's oscillation groups at L (planning#1407); the axis names come from the hero model. */
export const LEVEL_OSCILLATION_FROM_LABEL: Phrase = heroPhrase('level.oscillation.from', 'From')
export const LEVEL_OSCILLATION_TO_LABEL: Phrase = heroPhrase('level.oscillation.to', 'To')
export const LEVEL_OSCILLATION_ANGLE_LABEL: Phrase = heroPhrase('level.oscillation.angle', 'Angle')
