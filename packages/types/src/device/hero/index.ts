/** The device hero model (D1023): pure data, shared by the admin and the viewer. */
export { batteryTone } from './battery-tone.js'
export { buildHeroModel, type HeroModelInput } from './build-hero-model.js'
export {
  HERO_CAP_COVERAGE,
  LATER_PHASE,
  NOT_A_HERO_FACT,
  type HeroCapCoverage,
} from './hero-cap-coverage.js'
export {
  HERO_CAP_CONTRIBUTIONS,
  type HeroContribution,
} from './hero-contributions.js'
export type {
  HeroContext,
  HeroFragment,
  StateReading,
  StateSource,
} from './hero-fragment.js'
export {
  HERO_LAYOUT_BY_TYPE,
  HERO_LAYOUT_DEFAULT,
  resolveHeroLayout,
  type HeroLayout,
} from './hero-layout.js'
export {
  allHeroLooks,
  HERO_LOOK_BY_ROLE,
  HERO_LOOK_BY_TYPE,
  HERO_LOOK_DEFAULT,
  resolveHeroLook,
} from './hero-look.js'
export {
  HERO_ROW_IDS,
  HERO_ROW_LABELS,
  heroArgsWithValue,
  type HeroAction,
  type HeroAngleStep,
  type HeroOscillationAxis,
  type HeroSpan,
  type HeroArgs,
  type HeroBackground,
  type HeroBadge,
  type HeroCall,
  type HeroConfirm,
  type HeroConsumableItem,
  type HeroConsumablesSlot,
  type HeroConsumptionSlot,
  type HeroControl,
  type HeroDetail,
  type HeroFact,
  type HeroSideTile,
  type HeroSideTiles,
  type HeroModel,
  type HeroOwnPowerSlot,
  type HeroPowerSupplySlot,
  type HeroProvenance,
  type HeroRemoteSlot,
  REMOTE_OPEN_ACTION_ID,
  type HeroRow,
  type HeroRowId,
  type HeroTimedRunSlot,
} from './hero-model.js'
export {
  HERO_ANIMATIONS,
  HERO_BACKGROUNDS,
  HERO_STATES,
  HERO_TONES,
  type HeroAnimation,
  type HeroBackgroundToken,
  type HeroLook,
  type HeroState,
  type HeroTone,
  type StateLook,
} from './hero-state.js'
export {
  HERO_SCENE_BY_ROLE,
  HERO_SCENE_BY_TYPE,
  HERO_SCENES,
  HERO_SCENE_MODES,
  resolveHeroSceneId,
  type HeroScene,
  type HeroSceneId,
  type HeroSceneMode,
} from './hero-scene.js'
export {
  HeroRowModelSchema,
  heroRemoteOpen,
  projectDeviceRow,
  type HeroRowModel,
} from './hero-row.js'
export {
  HERO_MEASUREMENT_BANDS,
  HERO_MEASUREMENT_QUANTITIES,
  HERO_MEASUREMENT_SINCE_KINDS,
  HeroMeasurementReadingSchema,
  HeroMeasurementSchema,
  HeroMeasurementsSchema,
  HERO_LEAD_QUANTITY_BY_ROLE,
  airQualityMeasurement,
  contactMeasurement,
  illuminanceMeasurement,
  motionMeasurement,
  orderedMeasurements,
  emptyMeasurement,
  measurementFitsRole,
  humidityMeasurement,
  powerMeasurement,
  temperatureBand,
  temperatureMeasurement,
  textMeasurement,
  type HeroMeasurement,
  type HeroMeasurementBand,
  type HeroMeasurementQuantity,
  type HeroMeasurementReading,
  type HeroMeasurementSinceKind,
} from './hero-measurement.js'
export {
  NOT_REPORTED,
  isNotReported,
  heroTextIn,
  sameInEveryLocale,
  HeroTextSchema,
  type HeroText,
} from './hero-text.js'
export {
  HERO_PHRASE_PREFIX,
  NOT_REPORTED_PHRASE,
  heroEnglish,
  heroPhrase,
  heroValue,
  isNotReportedPhrase,
  type Draft,
  type HeroPhrase,
} from './hero-draft.js'
export {
  resolveHeroMeasurement,
  resolveHeroModel,
  resolveHeroRow,
  resolveHeroText,
  type HeroLookups,
} from './hero-resolve.js'
export * from './media-player-view.js'
export {
  OSCILLATION_SPAN_PRESETS,
  oscillationControlsOf,
  type AngleStep,
  type OscillationControls,
  type ResolvedSpan,
} from './fan-oscillation.js'
export { resolveOwnPower } from './own-power.js'
export { climateOnModeOf, recordedOnMode } from './climate-view.js'
export { waterHeaterOnModeOf } from './hero-contributions-climate.js'
export {
  heatPumpActiveCircuitOf,
  heatPumpActivityOf,
  WATER_HEATER_OFF_MODE,
  waterHeaterActivityOf,
  waterHeaterHeatOf,
  type HeatPumpActivity,
  type WaterHeaterActivity,
} from './heating-activity.js'
export {
  type AlarmActivity,
  type AlarmReading,
  alarmReadingOf,
  UNKNOWN_ALARM,
  UNKNOWN_ARM_MODES,
} from './hero-page-alarm.js'
export {
  type AppliancePhase,
  dishwasherPhase,
  plugAppliancePhase,
  programDisplayLabel,
} from './hero-page-appliance.js'
export {
  CLIMATE_DEFAULT_SCALE,
  climateDialKindOf,
  climateMovesToTarget,
} from './hero-page-climate.js'
export { type HeroPageAnswers, type LinkedDoor } from './hero-page-parts.js'
export type {
  HeroPageAppliance,
  HeroPageAlarm,
  HeroPageMedia,
  HeroPageControl,
  HeroPageFan,
  HeroPageLight,
  HeroPageLock,
  HeroPageParts,
  HeroPageReading,
  HeroPageClimate,
  HeroPageClimateScale,
  HeroPageSiren,
  HeroPageSirenAmount,
  HeroRgb,
} from './hero-page-schema.js'
