/**
 * What a device type and a role are called: the words a search finds a device by,
 * because a person types "contatto" and not `contact-sensor`. The English is here,
 * every other language is the `vocab` catalog (D1112).
 *
 * The same words the admin UI shows (`uiLibrary.deviceMeta`); a spec there fails
 * when the two differ.
 */
import { DeviceRole, DeviceType } from '../device/device-type.js'
import { phraseText, type Phrase } from '../i18n/phrase.js'
import type { CatalogLookup } from '../i18n/translation.js'

export const DEVICE_TYPE_NAMES: Readonly<Record<DeviceType, Phrase>> = {
  [DeviceType.Camera]: { key: 'vocab:deviceType.camera', en: 'Camera' },
  [DeviceType.Light]: { key: 'vocab:deviceType.light', en: 'Light' },
  [DeviceType.Siren]: { key: 'vocab:deviceType.siren', en: 'Siren' },
  [DeviceType.Switch]: { key: 'vocab:deviceType.switch', en: 'Switch' },
  [DeviceType.Sensor]: { key: 'vocab:deviceType.sensor', en: 'Sensor' },
  [DeviceType.Climate]: { key: 'vocab:deviceType.climate', en: 'Climate' },
  [DeviceType.Button]: { key: 'vocab:deviceType.button', en: 'Button' },
  [DeviceType.EventEmitter]: { key: 'vocab:deviceType.eventEmitter', en: 'Event Emitter' },
  [DeviceType.Update]: { key: 'vocab:deviceType.update', en: 'Update' },
  [DeviceType.Generic]: { key: 'vocab:deviceType.generic', en: 'Generic' },
  [DeviceType.Notifier]: { key: 'vocab:deviceType.notifier', en: 'Notifier' },
  [DeviceType.Script]: { key: 'vocab:deviceType.script', en: 'Script' },
  [DeviceType.Automation]: { key: 'vocab:deviceType.automation', en: 'Automation' },
  [DeviceType.Lock]: { key: 'vocab:deviceType.lock', en: 'Lock' },
  [DeviceType.Cover]: { key: 'vocab:deviceType.cover', en: 'Cover' },
  [DeviceType.Valve]: { key: 'vocab:deviceType.valve', en: 'Valve' },
  [DeviceType.Humidifier]: { key: 'vocab:deviceType.humidifier', en: 'Humidifier' },
  [DeviceType.WaterHeater]: { key: 'vocab:deviceType.waterHeater', en: 'Water heater' },
  [DeviceType.Fan]: { key: 'vocab:deviceType.fan', en: 'Fan' },
  [DeviceType.MediaPlayer]: { key: 'vocab:deviceType.mediaPlayer', en: 'Media player' },
  [DeviceType.AlarmPanel]: { key: 'vocab:deviceType.alarmPanel', en: 'Alarm panel' },
  [DeviceType.Control]: { key: 'vocab:deviceType.control', en: 'Control' },
  [DeviceType.Presence]: { key: 'vocab:deviceType.presence', en: 'Presence' },
  [DeviceType.Weather]: { key: 'vocab:deviceType.weather', en: 'Weather' },
  [DeviceType.WeatherStation]: { key: 'vocab:deviceType.weatherStation', en: 'Weather station' },
  [DeviceType.Vacuum]: { key: 'vocab:deviceType.vacuum', en: 'Vacuum' },
  [DeviceType.LawnMower]: { key: 'vocab:deviceType.lawnMower', en: 'Lawn mower' },
  [DeviceType.Container]: { key: 'vocab:deviceType.container', en: 'Container' },
  [DeviceType.Image]: { key: 'vocab:deviceType.image', en: 'Image' },
  [DeviceType.PetFeeder]: { key: 'vocab:deviceType.petFeeder', en: 'Pet feeder' },
  [DeviceType.PetFountain]: { key: 'vocab:deviceType.petFountain', en: 'Pet fountain' },
  [DeviceType.Dishwasher]: { key: 'vocab:deviceType.dishwasher', en: 'Dishwasher' },
  [DeviceType.Washer]: { key: 'vocab:deviceType.washer', en: 'Washing machine' },
  [DeviceType.Dryer]: { key: 'vocab:deviceType.dryer', en: 'Dryer' },
  [DeviceType.Gateway]: { key: 'vocab:deviceType.gateway', en: 'Gateway' },
  [DeviceType.HeatPump]: { key: 'vocab:deviceType.heatPump', en: 'Heat pump' },
  [DeviceType.Vehicle]: { key: 'vocab:deviceType.vehicle', en: 'Vehicle' },
  [DeviceType.PersonalDevice]: { key: 'vocab:deviceType.personalDevice', en: 'Personal device' },
  [DeviceType.EnergySystem]: { key: 'vocab:deviceType.energySystem', en: 'Energy system' },
  [DeviceType.Workload]: { key: 'vocab:deviceType.workload', en: 'Workload' },
}

export const DEVICE_ROLE_NAMES: Readonly<Record<DeviceRole, Phrase>> = {
  [DeviceRole.Siren]: { key: 'vocab:deviceRole.siren', en: 'Siren' },
  [DeviceRole.Floodlight]: { key: 'vocab:deviceRole.floodlight', en: 'Floodlight' },
  [DeviceRole.Spotlight]: { key: 'vocab:deviceRole.spotlight', en: 'Spotlight' },
  [DeviceRole.PirSensor]: { key: 'vocab:deviceRole.pirSensor', en: 'PIR sensor' },
  [DeviceRole.Chime]: { key: 'vocab:deviceRole.chime', en: 'Chime' },
  [DeviceRole.Autotrack]: { key: 'vocab:deviceRole.autotrack', en: 'Auto-track' },
  [DeviceRole.Nightvision]: { key: 'vocab:deviceRole.nightvision', en: 'Night vision' },
  [DeviceRole.PrivacyMask]: { key: 'vocab:deviceRole.privacyMask', en: 'Privacy mask' },
  [DeviceRole.Doorbell]: { key: 'vocab:deviceRole.doorbell', en: 'Doorbell' },
  [DeviceRole.CoverBlind]: { key: 'vocab:deviceRole.coverBlind', en: 'Blind' },
  [DeviceRole.CoverShutter]: { key: 'vocab:deviceRole.coverShutter', en: 'Shutter' },
  [DeviceRole.CoverAwning]: { key: 'vocab:deviceRole.coverAwning', en: 'Awning' },
  [DeviceRole.CoverCurtain]: { key: 'vocab:deviceRole.coverCurtain', en: 'Curtain' },
  [DeviceRole.CoverGarage]: { key: 'vocab:deviceRole.coverGarage', en: 'Garage door' },
  [DeviceRole.CoverGate]: { key: 'vocab:deviceRole.coverGate', en: 'Gate' },
  [DeviceRole.CoverDoor]: { key: 'vocab:deviceRole.coverDoor', en: 'Door' },
  [DeviceRole.CoverWindow]: { key: 'vocab:deviceRole.coverWindow', en: 'Window' },
  [DeviceRole.BinaryHelper]: { key: 'vocab:deviceRole.binaryHelper', en: 'Binary helper' },
  [DeviceRole.Outlet]: { key: 'vocab:deviceRole.outlet', en: 'Outlet' },
  [DeviceRole.SwitchHeater]: { key: 'vocab:deviceRole.switchHeater', en: 'Heater' },
  [DeviceRole.SwitchFan]: { key: 'vocab:deviceRole.switchFan', en: 'Fan' },
  [DeviceRole.SwitchLight]: { key: 'vocab:deviceRole.switchLight', en: 'On/off light' },
  [DeviceRole.PoePort]: { key: 'vocab:deviceRole.poePort', en: 'PoE port' },
  [DeviceRole.ClimateAc]: { key: 'vocab:deviceRole.climateAc', en: 'Air conditioner' },
  [DeviceRole.ClimateThermostat]: { key: 'vocab:deviceRole.climateThermostat', en: 'Thermostat' },
  [DeviceRole.ClimateFloor]: { key: 'vocab:deviceRole.climateFloor', en: 'Floor heating' },
  [DeviceRole.ClimateRadiator]: { key: 'vocab:deviceRole.climateRadiator', en: 'Radiator' },
  [DeviceRole.ClimateHeater]: { key: 'vocab:deviceRole.climateHeater', en: 'Heater' },
  [DeviceRole.ClimateHeatPumpCircuit]: {
    key: 'vocab:deviceRole.climateHeatPumpCircuit',
    en: 'Heat pump circuit',
  },
  [DeviceRole.ClimateVehicle]: { key: 'vocab:deviceRole.climateVehicle', en: 'Car climate' },
  [DeviceRole.LockVehicle]: { key: 'vocab:deviceRole.lockVehicle', en: 'Car lock' },
  [DeviceRole.MediaPlayerTv]: { key: 'vocab:deviceRole.mediaPlayerTv', en: 'Television' },
  [DeviceRole.MotionSensor]: { key: 'vocab:deviceRole.motionSensor', en: 'Motion sensor' },
  [DeviceRole.ContactSensor]: { key: 'vocab:deviceRole.contactSensor', en: 'Contact sensor' },
  [DeviceRole.LeakSensor]: { key: 'vocab:deviceRole.leakSensor', en: 'Leak sensor' },
  [DeviceRole.SmokeSensor]: { key: 'vocab:deviceRole.smokeSensor', en: 'Smoke sensor' },
  [DeviceRole.COSensor]: { key: 'vocab:deviceRole.coSensor', en: 'CO sensor' },
  [DeviceRole.GasSensor]: { key: 'vocab:deviceRole.gasSensor', en: 'Gas sensor' },
  [DeviceRole.TamperSensor]: { key: 'vocab:deviceRole.tamperSensor', en: 'Tamper sensor' },
  [DeviceRole.VibrationSensor]: { key: 'vocab:deviceRole.vibrationSensor', en: 'Vibration sensor' },
  [DeviceRole.ConnectivitySensor]: {
    key: 'vocab:deviceRole.connectivitySensor',
    en: 'Connectivity',
  },
  [DeviceRole.SoundSensor]: { key: 'vocab:deviceRole.soundSensor', en: 'Sound sensor' },
  [DeviceRole.BinarySensor]: { key: 'vocab:deviceRole.binarySensor', en: 'Binary sensor' },
  [DeviceRole.TemperatureSensor]: { key: 'vocab:deviceRole.temperatureSensor', en: 'Temperature' },
  [DeviceRole.HumiditySensor]: { key: 'vocab:deviceRole.humiditySensor', en: 'Humidity' },
  [DeviceRole.AmbientLightSensor]: {
    key: 'vocab:deviceRole.ambientLightSensor',
    en: 'Ambient light',
  },
  [DeviceRole.PressureSensor]: { key: 'vocab:deviceRole.pressureSensor', en: 'Pressure' },
  [DeviceRole.WindSensor]: { key: 'vocab:deviceRole.windSensor', en: 'Wind' },
  [DeviceRole.RainSensor]: { key: 'vocab:deviceRole.rainSensor', en: 'Rain' },
  [DeviceRole.UvSensor]: { key: 'vocab:deviceRole.uvSensor', en: 'UV index' },
  [DeviceRole.SolarRadiationSensor]: {
    key: 'vocab:deviceRole.solarRadiationSensor',
    en: 'Solar radiation',
  },
  [DeviceRole.SoilMoistureSensor]: {
    key: 'vocab:deviceRole.soilMoistureSensor',
    en: 'Soil moisture',
  },
  [DeviceRole.PowerSensor]: { key: 'vocab:deviceRole.powerSensor', en: 'Power' },
  [DeviceRole.EnergySensor]: { key: 'vocab:deviceRole.energySensor', en: 'Energy' },
  [DeviceRole.VoltageSensor]: { key: 'vocab:deviceRole.voltageSensor', en: 'Voltage' },
  [DeviceRole.CurrentSensor]: { key: 'vocab:deviceRole.currentSensor', en: 'Current' },
  [DeviceRole.AirQualitySensor]: { key: 'vocab:deviceRole.airQualitySensor', en: 'Air quality' },
  [DeviceRole.AmbientMonitor]: { key: 'vocab:deviceRole.ambientMonitor', en: 'Ambient monitor' },
  [DeviceRole.BatterySensor]: { key: 'vocab:deviceRole.batterySensor', en: 'Battery' },
  [DeviceRole.NumericSensor]: { key: 'vocab:deviceRole.numericSensor', en: 'Numeric sensor' },
  [DeviceRole.EnumSensor]: { key: 'vocab:deviceRole.enumSensor', en: 'Enum sensor' },
  [DeviceRole.DateTimeSensor]: { key: 'vocab:deviceRole.datetimeSensor', en: 'Date / time' },
  [DeviceRole.GenericSensor]: { key: 'vocab:deviceRole.genericSensor', en: 'Sensor' },
  [DeviceRole.NumericControl]: { key: 'vocab:deviceRole.numericControl', en: 'Numeric control' },
  [DeviceRole.SelectControl]: { key: 'vocab:deviceRole.selectControl', en: 'Select control' },
  [DeviceRole.TextControl]: { key: 'vocab:deviceRole.textControl', en: 'Text control' },
  [DeviceRole.DateTimeControl]: {
    key: 'vocab:deviceRole.datetimeControl',
    en: 'Date / time control',
  },
  [DeviceRole.MobilePushNotifier]: {
    key: 'vocab:deviceRole.mobilePushNotifier',
    en: 'Mobile push',
  },
  [DeviceRole.MessagingNotifier]: { key: 'vocab:deviceRole.messagingNotifier', en: 'Messaging' },
  [DeviceRole.EmailNotifier]: { key: 'vocab:deviceRole.emailNotifier', en: 'Email' },
  [DeviceRole.GenericNotifier]: { key: 'vocab:deviceRole.genericNotifier', en: 'Notifier' },
  [DeviceRole.IrTransmitter]: { key: 'vocab:deviceRole.irTransmitter', en: 'IR/RF transmitter' },
  [DeviceRole.Vm]: { key: 'vocab:deviceRole.vm', en: 'Virtual machine' },
  [DeviceRole.AppContainer]: { key: 'vocab:deviceRole.appContainer', en: 'Container' },
  [DeviceRole.Lxc]: { key: 'vocab:deviceRole.lxc', en: 'LXC container' },
  [DeviceRole.App]: { key: 'vocab:deviceRole.app', en: 'App' },
  [DeviceRole.Host]: { key: 'vocab:deviceRole.host', en: 'Host' },
  [DeviceRole.Ups]: { key: 'vocab:deviceRole.ups', en: 'UPS' },
  [DeviceRole.PersonalPhone]: { key: 'vocab:deviceRole.phone', en: 'Phone' },
  [DeviceRole.PersonalTablet]: { key: 'vocab:deviceRole.tablet', en: 'Tablet' },
  [DeviceRole.PersonalEReader]: { key: 'vocab:deviceRole.eReader', en: 'E-reader' },
  [DeviceRole.PersonalWatch]: { key: 'vocab:deviceRole.watch', en: 'Watch' },
  [DeviceRole.PersonalOther]: { key: 'vocab:deviceRole.other', en: 'Other device' },
}

const TYPE_NAMES: ReadonlyMap<string, Phrase> = new Map(Object.entries(DEVICE_TYPE_NAMES))
const ROLE_NAMES: ReadonlyMap<string, Phrase> = new Map(Object.entries(DEVICE_ROLE_NAMES))

/**
 * Everything a device's kind is called: in English, and in the language of each
 * lookup. The hub passes every language it ships, since it does not know which one
 * the asker reads; a page passes its own. A type or a role this build does not know
 * adds nothing.
 */
export function deviceKindNames(
  type: string,
  role: string | null | undefined,
  lookups: readonly CatalogLookup[],
): readonly string[] {
  const phrases = [TYPE_NAMES.get(type), ROLE_NAMES.get(role ?? '')]
  return phrases.flatMap((phrase) =>
    phrase === undefined
      ? []
      : [phrase.en, ...new Set(lookups.map((lookup) => phraseText(phrase, lookup)))],
  )
}
