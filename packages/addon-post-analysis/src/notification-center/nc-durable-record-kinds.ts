/**
 * Record kinds for NC live-state ledgers (records plan phase 3, steps 25–36).
 *
 * Hosted in the pipeline-analytics addon (`pipeline-analytics` owner stamp).
 * Declared by the hub; every node reads and writes them through `ctx.records`.
 */
import { defineRecordKinds, RECORD_MAX_DATA_BYTES, type RecordRetention } from '@dominevo/types'
import { DurableLedgerBodySchema } from '../durable/durable-record-body.js'

const ledger = (
  writeTrigger: string,
  database: 'settings' | 'events' = 'settings',
  retention: RecordRetention = {
    none: 'mirror load-all at boot; rows drop only via owner prune or device-removal hook',
  },
) => ({
  schema: DurableLedgerBodySchema,
  class: 'ledger' as const,
  database,
  writeTrigger,
  device: 'optional' as const,
  at: 'none' as const,
  retention,
})

/**
 * The shape the four QUERIED kinds share with the mirrors. Each spells its own
 * file, trigger, indexes and retention as literals (the records guards read them).
 * `device` and `at` stay what the first (empty) declaration said — the engine
 * refuses to change either — so every read is served by a DATA-field index, and
 * the camera rides the record envelope (`deviceId`) for the D865 removal.
 */
const QUERIED = {
  schema: DurableLedgerBodySchema,
  device: 'optional' as const,
  at: 'none' as const,
}

export const ncDurableRecordKinds = defineRecordKinds({
  liveness: ledger(
    'a liveness state TRANSITION the centre accepted (seed or flip); a no-flip writes nothing',
  ),
  'device-alerts': ledger('a sustained device alert episode the centre confirmed or cleared'),
  'system-state': ledger('a system-state subject flip the state summary accepted'),
  'alert-episodes': ledger(
    'an alert episode the centre notified (critical or error); its resolution deletes the row',
  ),
  'update-rollouts': ledger(
    'a node starts, lands or fails an update, an addon update lands, an available update is held or released',
  ),
  'recording-episodes': ledger(
    'a recording stall the centre announced; the camera recording again deletes the row',
  ),
  occupancy: ledger('a confirmed occupancy level write-through after the watcher decided an edge'),
  'sensor-dwell': ledger(
    'a sensor dwell episode started (since), a notice fired (count) or ended (row deleted), write-through',
  ),
  'device-prunes': ledger('one row recording what a deleted-device prune removed'),
  'state-summary-stamps': ledger('digest delivery stamps per rule kind'),
  meta: ledger('outbox boot-reconcile watermark and other single-key meta rows', 'settings', {
    none: 'one fixed key (watermark), overwritten in place, never deleted',
  }),
  snoozes: ledger('operator opens or closes a snooze window (write-through)'),
  'my-device-stops': ledger(
    'a person stops the notifications of one camera for themselves, or starts them again (row deleted); write-through',
    'settings',
    {
      none: 'one row per (person, camera) set by hand; rows drop on restart of the notifications or via the device-removal hook',
    },
  ),
  'detection-verdicts': ledger(
    'operator taps Correct or Wrong on a detection notification; one row per track',
  ),
  'count-verdicts': ledger(
    'a person says on a notification whether the count of its zone was right; one row per person and notification',
    'settings',
    { none: 'bounded by the answers people give by hand; rows drop via the device-removal hook' },
  ),
  // The four below are NOT DurableLedger mirrors: their owners query them (QUERIED).
  'snooze-suppressed': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger: 'aggregate count per (window, target, rule, camera) for suppressed notifications',
    indexes: [{ name: 'snooze', fields: ['snoozeId'] }],
    retention: {
      owner: 'notification-center',
      reason: 'deleted with its snooze window, 6 h after that window closes',
    },
  },
  'track-groups': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger: 'one row per grouped delivery window opened at admission time',
    indexes: [
      { name: 'open', fields: ['sealed'] },
      { name: 'opened', fields: ['openedAt'] },
      { name: 'device_opened', fields: ['deviceId', 'openedAt'] },
      { name: 'rule_opened', fields: ['ruleId', 'openedAt'] },
      { name: 'rule_device_opened', fields: ['ruleId', 'deviceId', 'openedAt'] },
    ],
    retention: {
      owner: 'notification-center',
      reason: 'ring: the newest NC_GROUP_MAX_ROWS_PER_DEVICE rows per camera, trimmed on write',
    },
  },
  outbox: {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger: 'one row per (rule, dedupRef, target) enqueued for delivery',
    // The history filters (rule / status / camera, any combination) each with the
    // fire time as the range and the order — eight indexes, the engine's maximum.
    indexes: [
      { name: 'created', fields: ['createdAt'] },
      { name: 'rule_created', fields: ['ruleId', 'createdAt'] },
      { name: 'status_created', fields: ['status', 'createdAt'] },
      { name: 'device_created', fields: ['deviceId', 'createdAt'] },
      { name: 'rule_status_created', fields: ['ruleId', 'status', 'createdAt'] },
      { name: 'rule_device_created', fields: ['ruleId', 'deviceId', 'createdAt'] },
      { name: 'status_device_created', fields: ['status', 'deviceId', 'createdAt'] },
      { name: 'rule_status_device_created', fields: ['ruleId', 'status', 'deviceId', 'createdAt'] },
    ],
    retention: {
      owner: 'notification-center',
      reason:
        'terminal (sent/dead) rows older than 7 days pruned at boot; a pending row retries to dead first',
    },
    // A payload carries the confirm verdict, the media ids and the rendered words.
    maxDataBytes: RECORD_MAX_DATA_BYTES,
  },
  // One row per (person, notification): the person's inbox (planning#1426). The outbox stays the
  // only truth for delivery; this is what the person SAW, with their own read state.
  inbox: {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    transactFamily: 'nc-inbox',
    writeTrigger:
      'a notification really SENT to a person (live, boot reconcile, first-start backfill) or a group post they received; read / delete taps',
    // Every filter combination the app offers, each starting with the person and ending with the
    // fire time (the range and the order) — eight indexes, the engine's maximum.
    indexes: [
      { name: 'user_created', fields: ['userId', 'createdAt'] },
      { name: 'user_group_created', fields: ['userId', 'groupId', 'createdAt'] },
      { name: 'user_unread_created', fields: ['userId', 'unread', 'createdAt'] },
      { name: 'user_group_unread_created', fields: ['userId', 'groupId', 'unread', 'createdAt'] },
      { name: 'user_critical_created', fields: ['userId', 'critical', 'createdAt'] },
      { name: 'user_media_created', fields: ['userId', 'hasMedia', 'createdAt'] },
      {
        name: 'user_critical_unread_created',
        fields: ['userId', 'critical', 'unread', 'createdAt'],
      },
      { name: 'user_media_unread_created', fields: ['userId', 'hasMedia', 'unread', 'createdAt'] },
    ],
    retention: {
      owner: 'notification-center',
      reason:
        'rows older than 35 days and the oldest past 5000 per person pruned on a schedule; a removed user or device drops its rows',
    },
  },
  // A deleted inbox row leaves its key here so a boot reconcile or the backfill never brings it back.
  'inbox-tombstones': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    transactFamily: 'nc-inbox',
    writeTrigger: 'the person deleted an inbox row',
    indexes: [{ name: 'user_created', fields: ['userId', 'createdAt'] }],
    retention: {
      owner: 'notification-center',
      reason: 'pruned with the inbox: older than 35 days, the horizon the reconcile reads back',
    },
  },
  // A `dlv_` delivery reference (what a push names) -> the person's inbox row, for the row's WHOLE life.
  // The delivery index forgets a reference after 24 hours; the person's row does not.
  'inbox-refs': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    transactFamily: 'nc-inbox',
    writeTrigger: 'an inbox row is written for a delivery that carries a reference',
    indexes: [{ name: 'user_created', fields: ['userId', 'createdAt'] }],
    retention: {
      owner: 'notification-center',
      reason:
        'removed with its row (delete, retention, cap, removed user or device); older than 35 days pruned with the inbox',
    },
  },
  'delivery-index': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      'one row per app delivery the push names (its owners, camera and media), upserted on each registration',
    retention: {
      owner: 'notification-center',
      reason:
        'a row is dropped 24 h after its last registration, and the oldest past 2000 rows, by the index itself',
    },
  },
  // What a person answered in a notification that asks (planning#1504): one row per (addon,
  // occurrence, person), each answered step with where its hand-over to the addon stands.
  'content-answers': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      'a person answers a step of a notification for the first time, or the hand-over of an answer to its addon moves',
    indexes: [{ name: 'due', fields: ['dueAt'] }],
    retention: { ttlMs: 604_800_000, from: 'write' },
  },
  // The frame, boxes and zones a notification showed, frozen at send so the app can answer them
  // later (planning#1499). The frame's bytes sit in the `artifacts` class next to the retrain copies.
  'review-sets': {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      'one row per (record, camera, subject) the first time an app notification with the correction tools is sent; an answer rewrites its box',
    indexes: [{ name: 'expires', fields: ['expiresAt'] }],
    retention: {
      owner: 'notification-center',
      reason:
        'a row and its frame go 24 h after the last registration, and the oldest past 500 sets; deleted with the camera by the device-removal hook',
    },
  },
  artifacts: {
    ...QUERIED,
    class: 'ledger',
    database: 'events',
    writeTrigger: 'retained notification artefact metadata indexed for lookup and expiry',
    indexes: [
      { name: 'captured', fields: ['capturedAt'] },
      { name: 'expires', fields: ['expiresAt'] },
    ],
    retention: {
      owner: 'notification-center',
      reason:
        'falls with its bytes: expired rows on every node, orphans against the shelf on the producer node',
    },
  },
})
