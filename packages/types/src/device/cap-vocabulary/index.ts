/**
 * The cap vocabulary (D920) — what every capability lets an operator DO to a
 * device and WATCH it for, in one cap-keyed map generated from the caps (D1050).
 */
export type {
  ResolvedBooleanTrigger,
  ResolvedEnumTrigger,
  ResolvedEnumValue,
  ResolvedEventTrigger,
  ResolvedNumericTrigger,
  ResolvedValueTrigger,
  ActionGateAnswer,
  ActionGateAnswerOf,
  DynamicOfferAnswer,
  DynamicOfferAnswerOf,
  ResolvedVocabAction,
  ResolvedVocabTrigger,
  VocabBindingsInput,
} from './resolve.js'
export {
  actionGateAnswerFrom,
  actionOfferedWith,
  actionsForDevice,
  deviceOffersActions,
  offeredActionsWith,
  renderVocabPhrase,
  triggersForDevice,
} from './resolve.js'
export type {
  ActionEffect,
  IndexedVocabAction,
  TapRunnableVocabAction,
  VocabActionRefusal,
  VocabCall,
} from './action-index.js'
export {
  actionEffect,
  allVocabActions,
  assertDeviceOffers,
  findVocabAction,
  tapRunnableVocabAction,
  VocabActionError,
  vocabActionIdFor,
  vocabCall,
} from './action-index.js'
export type { CommandEffect } from './command-catalog.js'
export {
  auditedFields,
  commandEffect,
  commandEffects,
  commandHoldMs,
  commandIdOf,
  commandLabel,
  commandLabelOfId,
  effectConditionHolds,
  isCommand,
  resolveSideEffect,
} from './command-catalog.js'
export type { CommandSlice } from './command-catalog.js'
export { VOCAB_TEMPLATES } from './templates.js'
export type {
  ActionArgKey,
  ActionArgs,
  BooleanOffer,
  CapEventName,
  CapMethodName,
  CapNestedNumericPath,
  CapStatusField,
  CapVocabularyEntry,
  CapVocabularyMap,
  DeviceCapVocabulary,
  DeviceVocabCapName,
  DynamicOffer,
  EnumOffer,
  EnumStateValue,
  LooseCapVocabularyEntry,
  LooseDynamicOffer,
  LooseVocabAction,
  LooseVocabActionGate,
  LooseVocabEffect,
  LooseVocabActionHold,
  LooseVocabSideEffect,
  VocabEffectCondition,
  LooseVocabOffer,
  LooseVocabOpenArg,
  LooseVocabStateTrigger,
  NumberOffer,
  SystemCapVocabulary,
  SystemVocabCapName,
  TextOffer,
  VocabAction,
  VocabCapName,
  VocabChoice,
  VocabEffectFor,
  VocabEffectValue,
  VocabEventTrigger,
  VocabIcon,
  VocabLocale,
  VocabOffer,
  VocabOpenArg,
  VocabStateTrigger,
} from './types.js'
export { CAP_VOCABULARY, CAP_VOCABULARY_BY_NAME } from './vocabulary.js'
export type { VocabEntryText, VocabText } from './vocab-text.js'
export { englishVocabText, vocabTextFor } from './vocab-text.js'
export type {
  CapVocabularyDecl,
  Declared,
  DeclaredCapVocabularyEntry,
  DeclaredVocabEventTrigger,
  DeviceCapVocabularyDecl,
  EventVocabularyDecl,
  LooseMethodActionDecl,
  MethodActionArgs,
  MethodActionDecl,
  MethodActionEffect,
  MethodActionGate,
  MethodActionOpenArg,
  SystemCapVocabularyDecl,
} from './declaration.js'
export { NOT_A_DEVICE } from './system-reasons.js'
