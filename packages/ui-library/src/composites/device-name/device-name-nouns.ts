/**
 * Short nouns and the stock words they replace.
 *
 * Long labels are the existing role and type names, both locales, so a stored
 * "Motion sensor" and a stored "Sensore di movimento" are the same stock word.
 * The short noun is what a list shows. Where the long label is already one
 * word it is the short noun. Aliases are provider stock words that are not the
 * label ("Illumination", "Last seen").
 */
import {
  englishLookup,
  frameworkStoreLookup,
  phraseText,
  type CatalogLookup,
  type Locale,
  type Phrase,
} from '@dominevo/types'
import { foldDeviceName, type DeviceNameNouns } from './format-device-name'

export interface DeviceNounSpec {
  readonly id: string
  readonly key: string
  /** The long label, read through the `vocab` catalog. */
  readonly label: Phrase
  /** The short noun a list shows. */
  readonly short: Phrase
  readonly aliases: readonly string[]
}

export const DEVICE_ROLE_NOUNS: readonly DeviceNounSpec[] = [
  {
    id: 'siren',
    key: 'uiLibrary.deviceMeta.noun.role.siren',
    label: { key: 'vocab:noun.role.siren', en: 'Siren' },
    short: { key: 'vocab:noun.role.siren.short', en: 'Siren' },
    aliases: [],
  },
  {
    id: 'floodlight',
    key: 'uiLibrary.deviceMeta.noun.role.floodlight',
    label: { key: 'vocab:noun.role.floodlight', en: 'Floodlight' },
    short: { key: 'vocab:noun.role.floodlight.short', en: 'Floodlight' },
    aliases: [],
  },
  {
    id: 'spotlight',
    key: 'uiLibrary.deviceMeta.noun.role.spotlight',
    label: { key: 'vocab:noun.role.spotlight', en: 'Spotlight' },
    short: { key: 'vocab:noun.role.spotlight.short', en: 'Spotlight' },
    aliases: [],
  },
  {
    id: 'pir-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.pirSensor',
    label: { key: 'vocab:noun.role.pirSensor', en: 'PIR sensor' },
    short: { key: 'vocab:noun.role.pirSensor.short', en: 'PIR' },
    aliases: [],
  },
  {
    id: 'chime',
    key: 'uiLibrary.deviceMeta.noun.role.chime',
    label: { key: 'vocab:noun.role.chime', en: 'Chime' },
    short: { key: 'vocab:noun.role.chime.short', en: 'Chime' },
    aliases: [],
  },
  {
    id: 'autotrack',
    key: 'uiLibrary.deviceMeta.noun.role.autotrack',
    label: { key: 'vocab:noun.role.autotrack', en: 'Auto-track' },
    short: { key: 'vocab:noun.role.autotrack.short', en: 'Auto-track' },
    aliases: [],
  },
  {
    id: 'nightvision',
    key: 'uiLibrary.deviceMeta.noun.role.nightvision',
    label: { key: 'vocab:noun.role.nightvision', en: 'Night vision' },
    short: { key: 'vocab:noun.role.nightvision.short', en: 'Night' },
    aliases: [],
  },
  {
    id: 'privacy-mask',
    key: 'uiLibrary.deviceMeta.noun.role.privacyMask',
    label: { key: 'vocab:noun.role.privacyMask', en: 'Privacy mask' },
    short: { key: 'vocab:noun.role.privacyMask.short', en: 'Privacy' },
    aliases: [],
  },
  {
    id: 'doorbell',
    key: 'uiLibrary.deviceMeta.noun.role.doorbell',
    label: { key: 'vocab:noun.role.doorbell', en: 'Doorbell' },
    short: { key: 'vocab:noun.role.doorbell.short', en: 'Doorbell' },
    aliases: [],
  },
  {
    id: 'cover-blind',
    key: 'uiLibrary.deviceMeta.noun.role.coverBlind',
    label: { key: 'vocab:noun.role.coverBlind', en: 'Blind' },
    short: { key: 'vocab:noun.role.coverBlind.short', en: 'Blind' },
    aliases: [],
  },
  {
    id: 'cover-shutter',
    key: 'uiLibrary.deviceMeta.noun.role.coverShutter',
    label: { key: 'vocab:noun.role.coverShutter', en: 'Shutter' },
    short: { key: 'vocab:noun.role.coverShutter.short', en: 'Shutter' },
    aliases: [],
  },
  {
    id: 'cover-awning',
    key: 'uiLibrary.deviceMeta.noun.role.coverAwning',
    label: { key: 'vocab:noun.role.coverAwning', en: 'Awning' },
    short: { key: 'vocab:noun.role.coverAwning.short', en: 'Awning' },
    aliases: [],
  },
  {
    id: 'cover-curtain',
    key: 'uiLibrary.deviceMeta.noun.role.coverCurtain',
    label: { key: 'vocab:noun.role.coverCurtain', en: 'Curtain' },
    short: { key: 'vocab:noun.role.coverCurtain.short', en: 'Curtain' },
    aliases: [],
  },
  {
    id: 'cover-garage',
    key: 'uiLibrary.deviceMeta.noun.role.coverGarage',
    label: { key: 'vocab:noun.role.coverGarage', en: 'Garage door' },
    short: { key: 'vocab:noun.role.coverGarage.short', en: 'Garage' },
    aliases: [],
  },
  {
    id: 'cover-gate',
    key: 'uiLibrary.deviceMeta.noun.role.coverGate',
    label: { key: 'vocab:noun.role.coverGate', en: 'Gate' },
    short: { key: 'vocab:noun.role.coverGate.short', en: 'Gate' },
    aliases: [],
  },
  {
    id: 'cover-door',
    key: 'uiLibrary.deviceMeta.noun.role.coverDoor',
    label: { key: 'vocab:noun.role.coverDoor', en: 'Door' },
    short: { key: 'vocab:noun.role.coverDoor.short', en: 'Door' },
    aliases: [],
  },
  {
    id: 'cover-window',
    key: 'uiLibrary.deviceMeta.noun.role.coverWindow',
    label: { key: 'vocab:noun.role.coverWindow', en: 'Window' },
    short: { key: 'vocab:noun.role.coverWindow.short', en: 'Window' },
    aliases: [],
  },
  {
    id: 'binary-helper',
    key: 'uiLibrary.deviceMeta.noun.role.binaryHelper',
    label: { key: 'vocab:noun.role.binaryHelper', en: 'Binary helper' },
    short: { key: 'vocab:noun.role.binaryHelper.short', en: 'Helper' },
    aliases: [],
  },
  {
    id: 'outlet',
    key: 'uiLibrary.deviceMeta.noun.role.outlet',
    label: { key: 'vocab:noun.role.outlet', en: 'Outlet' },
    short: { key: 'vocab:noun.role.outlet.short', en: 'Outlet' },
    aliases: [],
  },
  {
    id: 'switch-light',
    key: 'uiLibrary.deviceMeta.noun.role.switchLight',
    label: { key: 'vocab:noun.role.switchLight', en: 'On/off light' },
    short: { key: 'vocab:noun.role.switchLight.short', en: 'Light' },
    aliases: [],
  },
  {
    id: 'motion-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.motionSensor',
    label: { key: 'vocab:noun.role.motionSensor', en: 'Motion sensor' },
    short: { key: 'vocab:noun.role.motionSensor.short', en: 'Motion' },
    aliases: [],
  },
  {
    id: 'contact-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.contactSensor',
    label: { key: 'vocab:noun.role.contactSensor', en: 'Contact sensor' },
    short: { key: 'vocab:noun.role.contactSensor.short', en: 'Contact' },
    aliases: [],
  },
  {
    id: 'leak-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.leakSensor',
    label: { key: 'vocab:noun.role.leakSensor', en: 'Leak sensor' },
    short: { key: 'vocab:noun.role.leakSensor.short', en: 'Leak' },
    aliases: [],
  },
  {
    id: 'smoke-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.smokeSensor',
    label: { key: 'vocab:noun.role.smokeSensor', en: 'Smoke sensor' },
    short: { key: 'vocab:noun.role.smokeSensor.short', en: 'Smoke' },
    aliases: [],
  },
  {
    id: 'co-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.cOSensor',
    label: { key: 'vocab:noun.role.cOSensor', en: 'CO sensor' },
    short: { key: 'vocab:noun.role.cOSensor.short', en: 'CO' },
    aliases: [],
  },
  {
    id: 'gas-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.gasSensor',
    label: { key: 'vocab:noun.role.gasSensor', en: 'Gas sensor' },
    short: { key: 'vocab:noun.role.gasSensor.short', en: 'Gas' },
    aliases: [],
  },
  {
    id: 'tamper-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.tamperSensor',
    label: { key: 'vocab:noun.role.tamperSensor', en: 'Tamper sensor' },
    short: { key: 'vocab:noun.role.tamperSensor.short', en: 'Tamper' },
    aliases: [],
  },
  {
    id: 'vibration-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.vibrationSensor',
    label: { key: 'vocab:noun.role.vibrationSensor', en: 'Vibration sensor' },
    short: { key: 'vocab:noun.role.vibrationSensor.short', en: 'Vibration' },
    aliases: [],
  },
  {
    id: 'connectivity-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.connectivitySensor',
    label: { key: 'vocab:noun.role.connectivitySensor', en: 'Connectivity' },
    short: { key: 'vocab:noun.role.connectivitySensor.short', en: 'Connectivity' },
    aliases: [],
  },
  {
    id: 'sound-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.soundSensor',
    label: { key: 'vocab:noun.role.soundSensor', en: 'Sound sensor' },
    short: { key: 'vocab:noun.role.soundSensor.short', en: 'Sound' },
    aliases: [],
  },
  {
    id: 'binary-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.binarySensor',
    label: { key: 'vocab:noun.role.binarySensor', en: 'Binary sensor' },
    short: { key: 'vocab:noun.role.binarySensor.short', en: 'Binary' },
    aliases: [],
  },
  {
    id: 'temperature-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.temperatureSensor',
    label: { key: 'vocab:noun.role.temperatureSensor', en: 'Temperature' },
    short: { key: 'vocab:noun.role.temperatureSensor.short', en: 'Temperature' },
    aliases: [],
  },
  {
    id: 'humidity-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.humiditySensor',
    label: { key: 'vocab:noun.role.humiditySensor', en: 'Humidity' },
    short: { key: 'vocab:noun.role.humiditySensor.short', en: 'Humidity' },
    aliases: [],
  },
  {
    id: 'ambient-light-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.ambientLightSensor',
    label: { key: 'vocab:noun.role.ambientLightSensor', en: 'Ambient light' },
    short: { key: 'vocab:noun.role.ambientLightSensor.short', en: 'Light' },
    aliases: ['Illumination'],
  },
  {
    id: 'pressure-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.pressureSensor',
    label: { key: 'vocab:noun.role.pressureSensor', en: 'Pressure' },
    short: { key: 'vocab:noun.role.pressureSensor.short', en: 'Pressure' },
    aliases: [],
  },
  {
    id: 'wind-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.windSensor',
    label: { key: 'vocab:noun.role.windSensor', en: 'Wind' },
    short: { key: 'vocab:noun.role.windSensor.short', en: 'Wind' },
    aliases: [],
  },
  {
    id: 'rain-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.rainSensor',
    label: { key: 'vocab:noun.role.rainSensor', en: 'Rain' },
    short: { key: 'vocab:noun.role.rainSensor.short', en: 'Rain' },
    aliases: [],
  },
  {
    id: 'uv-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.uvSensor',
    label: { key: 'vocab:noun.role.uvSensor', en: 'UV index' },
    short: { key: 'vocab:noun.role.uvSensor.short', en: 'UV index' },
    aliases: [],
  },
  {
    id: 'solar-radiation-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.solarRadiationSensor',
    label: { key: 'vocab:noun.role.solarRadiationSensor', en: 'Solar radiation' },
    short: { key: 'vocab:noun.role.solarRadiationSensor.short', en: 'Solar radiation' },
    aliases: [],
  },
  {
    id: 'soil-moisture-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.soilMoistureSensor',
    label: { key: 'vocab:noun.role.soilMoistureSensor', en: 'Soil moisture' },
    short: { key: 'vocab:noun.role.soilMoistureSensor.short', en: 'Soil moisture' },
    aliases: [],
  },
  {
    id: 'power-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.powerSensor',
    label: { key: 'vocab:noun.role.powerSensor', en: 'Power' },
    short: { key: 'vocab:noun.role.powerSensor.short', en: 'Power' },
    aliases: [],
  },
  {
    id: 'energy-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.energySensor',
    label: { key: 'vocab:noun.role.energySensor', en: 'Energy' },
    short: { key: 'vocab:noun.role.energySensor.short', en: 'Energy' },
    aliases: [],
  },
  {
    id: 'voltage-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.voltageSensor',
    label: { key: 'vocab:noun.role.voltageSensor', en: 'Voltage' },
    short: { key: 'vocab:noun.role.voltageSensor.short', en: 'Voltage' },
    aliases: [],
  },
  {
    id: 'current-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.currentSensor',
    label: { key: 'vocab:noun.role.currentSensor', en: 'Current' },
    short: { key: 'vocab:noun.role.currentSensor.short', en: 'Current' },
    aliases: [],
  },
  {
    id: 'air-quality-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.airQualitySensor',
    label: { key: 'vocab:noun.role.airQualitySensor', en: 'Air quality' },
    short: { key: 'vocab:noun.role.airQualitySensor.short', en: 'Air quality' },
    aliases: [],
  },
  {
    id: 'ambient-monitor',
    key: 'uiLibrary.deviceMeta.noun.role.ambientMonitor',
    label: { key: 'vocab:noun.role.ambientMonitor', en: 'Ambient monitor' },
    short: { key: 'vocab:noun.role.ambientMonitor.short', en: 'Ambient' },
    aliases: [],
  },
  {
    id: 'battery-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.batterySensor',
    label: { key: 'vocab:noun.role.batterySensor', en: 'Battery' },
    short: { key: 'vocab:noun.role.batterySensor.short', en: 'Battery' },
    aliases: [],
  },
  {
    id: 'numeric-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.numericSensor',
    label: { key: 'vocab:noun.role.numericSensor', en: 'Numeric sensor' },
    short: { key: 'vocab:noun.role.numericSensor.short', en: 'Value' },
    aliases: [],
  },
  {
    id: 'enum-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.enumSensor',
    label: { key: 'vocab:noun.role.enumSensor', en: 'Enum sensor' },
    short: { key: 'vocab:noun.role.enumSensor.short', en: 'State' },
    aliases: [],
  },
  {
    id: 'datetime-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.dateTimeSensor',
    label: { key: 'vocab:noun.role.dateTimeSensor', en: 'Date / time' },
    short: { key: 'vocab:noun.role.dateTimeSensor.short', en: 'Time' },
    aliases: ['Last seen'],
  },
  {
    id: 'generic-sensor',
    key: 'uiLibrary.deviceMeta.noun.role.genericSensor',
    label: { key: 'vocab:noun.role.genericSensor', en: 'Sensor' },
    short: { key: 'vocab:noun.role.genericSensor.short', en: 'Sensor' },
    aliases: [],
  },
  {
    id: 'numeric-control',
    key: 'uiLibrary.deviceMeta.noun.role.numericControl',
    label: { key: 'vocab:noun.role.numericControl', en: 'Numeric control' },
    short: { key: 'vocab:noun.role.numericControl.short', en: 'Number' },
    aliases: [],
  },
  {
    id: 'select-control',
    key: 'uiLibrary.deviceMeta.noun.role.selectControl',
    label: { key: 'vocab:noun.role.selectControl', en: 'Select control' },
    short: { key: 'vocab:noun.role.selectControl.short', en: 'Select' },
    aliases: [],
  },
  {
    id: 'text-control',
    key: 'uiLibrary.deviceMeta.noun.role.textControl',
    label: { key: 'vocab:noun.role.textControl', en: 'Text control' },
    short: { key: 'vocab:noun.role.textControl.short', en: 'Text' },
    aliases: [],
  },
  {
    id: 'datetime-control',
    key: 'uiLibrary.deviceMeta.noun.role.dateTimeControl',
    label: { key: 'vocab:noun.role.dateTimeControl', en: 'Date / time control' },
    short: { key: 'vocab:noun.role.dateTimeControl.short', en: 'Time' },
    aliases: [],
  },
  {
    id: 'mobile-push-notifier',
    key: 'uiLibrary.deviceMeta.noun.role.mobilePushNotifier',
    label: { key: 'vocab:noun.role.mobilePushNotifier', en: 'Mobile push' },
    short: { key: 'vocab:noun.role.mobilePushNotifier.short', en: 'Push' },
    aliases: [],
  },
  {
    id: 'messaging-notifier',
    key: 'uiLibrary.deviceMeta.noun.role.messagingNotifier',
    label: { key: 'vocab:noun.role.messagingNotifier', en: 'Messaging' },
    short: { key: 'vocab:noun.role.messagingNotifier.short', en: 'Messaging' },
    aliases: [],
  },
  {
    id: 'email-notifier',
    key: 'uiLibrary.deviceMeta.noun.role.emailNotifier',
    label: { key: 'vocab:noun.role.emailNotifier', en: 'Email' },
    short: { key: 'vocab:noun.role.emailNotifier.short', en: 'Email' },
    aliases: [],
  },
  {
    id: 'generic-notifier',
    key: 'uiLibrary.deviceMeta.noun.role.genericNotifier',
    label: { key: 'vocab:noun.role.genericNotifier', en: 'Notifier' },
    short: { key: 'vocab:noun.role.genericNotifier.short', en: 'Notifier' },
    aliases: [],
  },
]

export const DEVICE_TYPE_NOUNS: readonly DeviceNounSpec[] = [
  {
    id: 'camera',
    key: 'uiLibrary.deviceMeta.noun.type.camera',
    label: { key: 'vocab:noun.type.camera', en: 'Camera' },
    short: { key: 'vocab:noun.type.camera.short', en: 'Camera' },
    aliases: [],
  },
  {
    id: 'light',
    key: 'uiLibrary.deviceMeta.noun.type.light',
    label: { key: 'vocab:noun.type.light', en: 'Light' },
    short: { key: 'vocab:noun.type.light.short', en: 'Light' },
    aliases: [],
  },
  {
    id: 'siren',
    key: 'uiLibrary.deviceMeta.noun.type.siren',
    label: { key: 'vocab:noun.type.siren', en: 'Siren' },
    short: { key: 'vocab:noun.type.siren.short', en: 'Siren' },
    aliases: [],
  },
  {
    id: 'switch',
    key: 'uiLibrary.deviceMeta.noun.type.switch',
    label: { key: 'vocab:noun.type.switch', en: 'Switch' },
    short: { key: 'vocab:noun.type.switch.short', en: 'Switch' },
    aliases: [],
  },
  {
    id: 'sensor',
    key: 'uiLibrary.deviceMeta.noun.type.sensor',
    label: { key: 'vocab:noun.type.sensor', en: 'Sensor' },
    short: { key: 'vocab:noun.type.sensor.short', en: 'Sensor' },
    aliases: [],
  },
  {
    id: 'thermostat',
    key: 'uiLibrary.deviceMeta.noun.type.thermostat',
    label: { key: 'vocab:noun.type.thermostat', en: 'Thermostat' },
    short: { key: 'vocab:noun.type.thermostat.short', en: 'Thermostat' },
    aliases: [],
  },
  {
    id: 'climate',
    key: 'uiLibrary.deviceMeta.noun.type.climate',
    label: { key: 'vocab:noun.type.climate', en: 'Air conditioner' },
    short: { key: 'vocab:noun.type.climate.short', en: 'Climate' },
    aliases: [],
  },
  {
    id: 'button',
    key: 'uiLibrary.deviceMeta.noun.type.button',
    label: { key: 'vocab:noun.type.button', en: 'Button' },
    short: { key: 'vocab:noun.type.button.short', en: 'Button' },
    aliases: [],
  },
  {
    id: 'event-emitter',
    key: 'uiLibrary.deviceMeta.noun.type.eventEmitter',
    label: { key: 'vocab:noun.type.eventEmitter', en: 'Event Emitter' },
    short: { key: 'vocab:noun.type.eventEmitter.short', en: 'Event' },
    aliases: [],
  },
  {
    id: 'update',
    key: 'uiLibrary.deviceMeta.noun.type.update',
    label: { key: 'vocab:noun.type.update', en: 'Update' },
    short: { key: 'vocab:noun.type.update.short', en: 'Update' },
    aliases: [],
  },
  {
    id: 'generic',
    key: 'uiLibrary.deviceMeta.noun.type.generic',
    label: { key: 'vocab:noun.type.generic', en: 'Generic' },
    short: { key: 'vocab:noun.type.generic.short', en: 'Generic' },
    aliases: [],
  },
  {
    id: 'notifier',
    key: 'uiLibrary.deviceMeta.noun.type.notifier',
    label: { key: 'vocab:noun.type.notifier', en: 'Notifier' },
    short: { key: 'vocab:noun.type.notifier.short', en: 'Notifier' },
    aliases: [],
  },
  {
    id: 'script',
    key: 'uiLibrary.deviceMeta.noun.type.script',
    label: { key: 'vocab:noun.type.script', en: 'Script' },
    short: { key: 'vocab:noun.type.script.short', en: 'Script' },
    aliases: [],
  },
  {
    id: 'automation',
    key: 'uiLibrary.deviceMeta.noun.type.automation',
    label: { key: 'vocab:noun.type.automation', en: 'Automation' },
    short: { key: 'vocab:noun.type.automation.short', en: 'Automation' },
    aliases: [],
  },
  {
    id: 'lock',
    key: 'uiLibrary.deviceMeta.noun.type.lock',
    label: { key: 'vocab:noun.type.lock', en: 'Lock' },
    short: { key: 'vocab:noun.type.lock.short', en: 'Lock' },
    aliases: [],
  },
  {
    id: 'cover',
    key: 'uiLibrary.deviceMeta.noun.type.cover',
    label: { key: 'vocab:noun.type.cover', en: 'Cover' },
    short: { key: 'vocab:noun.type.cover.short', en: 'Cover' },
    aliases: [],
  },
  {
    id: 'valve',
    key: 'uiLibrary.deviceMeta.noun.type.valve',
    label: { key: 'vocab:noun.type.valve', en: 'Valve' },
    short: { key: 'vocab:noun.type.valve.short', en: 'Valve' },
    aliases: [],
  },
  {
    id: 'humidifier',
    key: 'uiLibrary.deviceMeta.noun.type.humidifier',
    label: { key: 'vocab:noun.type.humidifier', en: 'Humidifier' },
    short: { key: 'vocab:noun.type.humidifier.short', en: 'Humidifier' },
    aliases: [],
  },
  {
    id: 'water-heater',
    key: 'uiLibrary.deviceMeta.noun.type.waterHeater',
    label: { key: 'vocab:noun.type.waterHeater', en: 'Water heater' },
    short: { key: 'vocab:noun.type.waterHeater.short', en: 'Heater' },
    aliases: [],
  },
  {
    id: 'fan',
    key: 'uiLibrary.deviceMeta.noun.type.fan',
    label: { key: 'vocab:noun.type.fan', en: 'Fan' },
    short: { key: 'vocab:noun.type.fan.short', en: 'Fan' },
    aliases: [],
  },
  {
    id: 'media-player',
    key: 'uiLibrary.deviceMeta.noun.type.mediaPlayer',
    label: { key: 'vocab:noun.type.mediaPlayer', en: 'Media player' },
    short: { key: 'vocab:noun.type.mediaPlayer.short', en: 'Player' },
    aliases: [],
  },
  {
    id: 'alarm-panel',
    key: 'uiLibrary.deviceMeta.noun.type.alarmPanel',
    label: { key: 'vocab:noun.type.alarmPanel', en: 'Alarm panel' },
    short: { key: 'vocab:noun.type.alarmPanel.short', en: 'Alarm' },
    aliases: [],
  },
  {
    id: 'control',
    key: 'uiLibrary.deviceMeta.noun.type.control',
    label: { key: 'vocab:noun.type.control', en: 'Control' },
    short: { key: 'vocab:noun.type.control.short', en: 'Control' },
    aliases: [],
  },
  {
    id: 'presence',
    key: 'uiLibrary.deviceMeta.noun.type.presence',
    label: { key: 'vocab:noun.type.presence', en: 'Presence' },
    short: { key: 'vocab:noun.type.presence.short', en: 'Presence' },
    aliases: [],
  },
  {
    id: 'weather',
    key: 'uiLibrary.deviceMeta.noun.type.weather',
    label: { key: 'vocab:noun.type.weather', en: 'Weather' },
    short: { key: 'vocab:noun.type.weather.short', en: 'Weather' },
    aliases: [],
  },
  {
    id: 'vacuum',
    key: 'uiLibrary.deviceMeta.noun.type.vacuum',
    label: { key: 'vocab:noun.type.vacuum', en: 'Vacuum' },
    short: { key: 'vocab:noun.type.vacuum.short', en: 'Vacuum' },
    aliases: [],
  },
  {
    id: 'lawn-mower',
    key: 'uiLibrary.deviceMeta.noun.type.lawnMower',
    label: { key: 'vocab:noun.type.lawnMower', en: 'Lawn mower' },
    short: { key: 'vocab:noun.type.lawnMower.short', en: 'Mower' },
    aliases: [],
  },
  {
    id: 'container',
    key: 'uiLibrary.deviceMeta.noun.type.container',
    label: { key: 'vocab:noun.type.container', en: 'Container' },
    short: { key: 'vocab:noun.type.container.short', en: 'Container' },
    aliases: [],
  },
  {
    id: 'image',
    key: 'uiLibrary.deviceMeta.noun.type.image',
    label: { key: 'vocab:noun.type.image', en: 'Image' },
    short: { key: 'vocab:noun.type.image.short', en: 'Image' },
    aliases: [],
  },
  {
    id: 'pet-feeder',
    key: 'uiLibrary.deviceMeta.noun.type.petFeeder',
    label: { key: 'vocab:noun.type.petFeeder', en: 'Pet feeder' },
    short: { key: 'vocab:noun.type.petFeeder.short', en: 'Feeder' },
    aliases: [],
  },
  {
    id: 'dishwasher',
    key: 'uiLibrary.deviceMeta.noun.type.dishwasher',
    label: { key: 'vocab:noun.type.dishwasher', en: 'Dishwasher' },
    short: { key: 'vocab:noun.type.dishwasher.short', en: 'Dishwasher' },
    aliases: [],
  },
]

export const FALLBACK_NOUN: DeviceNounSpec = {
  id: '',
  key: 'uiLibrary.deviceMeta.noun.fallback',
  label: { key: 'vocab:noun.fallback', en: 'Device' },
  short: { key: 'vocab:noun.fallback.short', en: 'Device' },
  aliases: [],
}

export type DeviceNameLocale = Locale

function findNoun(list: readonly DeviceNounSpec[], id: string | null): DeviceNounSpec | undefined {
  if (id === null || id.length === 0) return undefined
  return list.find((spec) => spec.id === id)
}

/** Role wins when it has a noun; otherwise the type. Unknown types fall back. */
export function nounSpecFor(role: string | null, type: string): DeviceNounSpec {
  if (role !== null) {
    const byRole = findNoun(DEVICE_ROLE_NOUNS, role)
    if (byRole !== undefined) return byRole
  }
  return findNoun(DEVICE_TYPE_NOUNS, type) ?? FALLBACK_NOUN
}

function stockPhrases(
  role: string | null,
  type: string,
  italian: CatalogLookup,
): readonly string[] {
  const phrases: string[] = []
  const specs = [findNoun(DEVICE_ROLE_NOUNS, role), findNoun(DEVICE_TYPE_NOUNS, type)]
  for (const spec of specs) {
    if (spec === undefined) continue
    phrases.push(
      phraseText(spec.label, englishLookup),
      phraseText(spec.label, italian),
      phraseText(spec.short, englishLookup),
      phraseText(spec.short, italian),
      ...spec.aliases,
    )
  }
  return phrases
}

/** `italian` is where the Italian side of the stock words is read (default: the framework store). */
export function isDeviceNameStock(
  text: string,
  role: string | null,
  type: string,
  italian: CatalogLookup = frameworkStoreLookup('it'),
): boolean {
  const folded = foldDeviceName(text)
  if (folded.length === 0) return true
  return stockPhrases(role, type, italian).some((phrase) => foldDeviceName(phrase) === folded)
}

/** The short noun of a spec in the language `lookup` serves. */
export function shortNounText(spec: DeviceNounSpec, lookup: CatalogLookup): string {
  return phraseText(spec.short, lookup)
}

/**
 * The short noun in the language the host loaded: the Italian catalog when the
 * host installed it (it loads only the active language), else English.
 */
export function activeShortNoun(spec: DeviceNounSpec): string {
  return shortNounText(spec, frameworkStoreLookup('it'))
}

/** Noun table for a locale. Tests and the viewer parity spec use this directly. */
export function deviceNameNouns(
  locale: DeviceNameLocale,
  lookup: CatalogLookup = frameworkStoreLookup(locale),
  italian: CatalogLookup = locale === 'it' ? lookup : frameworkStoreLookup('it'),
): DeviceNameNouns {
  return {
    shortNoun(role: string | null, type: string): string {
      return shortNounText(nounSpecFor(role, type), lookup)
    },
    isStockPhrase(text: string, role: string | null, type: string): boolean {
      return isDeviceNameStock(text, role, type, italian)
    },
  }
}
