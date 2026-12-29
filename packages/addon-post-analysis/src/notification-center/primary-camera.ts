/**
 * The PRIMARY camera a rule chose for a device linked to several (D1321).
 *
 * The choice is per RULE, and one sensor event is evaluated by many rules over one capture, so it
 * is applied to the subject each rule judges: the chosen camera moves to the front of the linked
 * list, and everything that reads "the first camera" (the picture that leads, the live view, the
 * controls, what the notification opens on) follows it. The captures of a set start together, so
 * the order of the list costs no picture any time.
 *
 * A choice that names a camera the event does not show (unlinked since, or muted) changes nothing;
 * the caller says so once.
 */
import type { IScopedLogger, NcMediaPolicy, NcPrimaryCamera, NcRule } from '@dominevo/types'
import type { NcLinkedStills } from './linked-stills.js'
import type { NcRuleSubject } from './rule-engine.js'

/** The shelf's half: the same photographs with another camera first. */
export type NcReorderStills = (stills: NcLinkedStills, primaryCameraId: number) => NcLinkedStills

export interface NcPrimaryCameraOutcome {
  readonly subject: NcRuleSubject
  /** A choice that could not be honoured: its camera is not among the ones the event shows. */
  readonly ignored?: NcPrimaryCamera
}

/** The device a choice is keyed by: the sensor of a linked set. */
function sourceOf(subject: NcRuleSubject): number | undefined {
  return subject.linkedSensorId
}

export function primaryCameraOf(
  media: NcMediaPolicy,
  sourceDeviceId: number,
): NcPrimaryCamera | undefined {
  return media.primaryCameras?.find((choice) => choice.deviceId === sourceDeviceId)
}

function firstInList(ids: readonly number[], first: number): readonly number[] {
  return [first, ...ids.filter((id) => id !== first)]
}

/** The subject as ONE rule judges it: its chosen camera leads the linked set. */
export function withPrimaryCamera(
  rule: Pick<NcRule, 'media'>,
  subject: NcRuleSubject,
  reorder: NcReorderStills | undefined,
): NcPrimaryCameraOutcome {
  const source = sourceOf(subject)
  const linked = subject.linkedCameraIds
  if (source === undefined || linked === undefined || linked.length === 0) return { subject }
  const choice = primaryCameraOf(rule.media, source)
  if (choice === undefined) return { subject }
  if (!linked.includes(choice.cameraId)) return { subject, ignored: choice }
  if (linked[0] === choice.cameraId) return { subject }
  const { trackId: _markerOfTheOtherCamera, linkedStills, ...rest } = subject
  const stills =
    linkedStills === undefined
      ? undefined
      : (reorder?.(linkedStills, choice.cameraId) ?? linkedStills)
  return {
    subject: {
      ...rest,
      deviceId: choice.cameraId,
      linkedCameraIds: firstInList(linked, choice.cameraId),
      ...(stills === undefined ? {} : { linkedStills: stills }),
    },
  }
}

/** Bound on the choices remembered as reported: past it the oldest may be said again. */
const REPORTED_MAX = 500

export interface NcPrimaryCameraDeps {
  readonly reorder: () => NcReorderStills | undefined
  readonly isMuted: (deviceId: number) => boolean
  readonly logger: IScopedLogger
}

/**
 * Applies each rule's choice. One that cannot be honoured is said once on the device it is about,
 * and again only after it was honoured meanwhile.
 */
export class NcPrimaryCameras {
  private readonly reported = new Set<string>()

  constructor(
    private readonly deps: NcPrimaryCameraDeps,
    private readonly max: number = REPORTED_MAX,
  ) {}

  subjectFor(rule: NcRule, subject: NcRuleSubject): NcRuleSubject {
    const source = sourceOf(subject)
    const choice = source === undefined ? undefined : primaryCameraOf(rule.media, source)
    if (choice === undefined) return subject
    const outcome = withPrimaryCamera(rule, subject, this.deps.reorder())
    const key = `${rule.id}|${String(choice.deviceId)}|${String(choice.cameraId)}`
    if (outcome.ignored === undefined) this.reported.delete(key)
    else if (this.isNew(key)) {
      this.deps.logger.info('the primary camera a rule chose is not shown: the first one leads', {
        tags: { deviceId: choice.deviceId },
        meta: {
          ruleId: rule.id,
          rule: rule.name,
          cameraId: choice.cameraId,
          reason: this.deps.isMuted(choice.cameraId) ? 'muted' : 'not-linked',
        },
      })
    }
    return outcome.subject
  }

  private isNew(key: string): boolean {
    if (this.reported.has(key)) return false
    this.reported.add(key)
    if (this.reported.size > this.max) {
      const [oldest] = this.reported
      if (oldest !== undefined) this.reported.delete(oldest)
    }
    return true
  }
}

// ── the stored field ────────────────────────────────────────────────────────

/** The policy without an empty list: nothing chosen has one form, the absent key. */
export function withoutEmptyPrimaryCameras(media: NcMediaPolicy): NcMediaPolicy {
  if (media.primaryCameras === undefined || media.primaryCameras.length > 0) return media
  const { primaryCameras: _empty, ...rest } = media
  return rest
}

/**
 * The media an UPDATE stores: the patch's, with the stored primary cameras kept when the patch does
 * not name them. A client that rebuilds the policy field by field, or does not know this one, must
 * not erase the choice; an empty list is how a client clears it.
 */
export function patchedMedia(patch: NcMediaPolicy, stored: NcMediaPolicy): NcMediaPolicy {
  if (patch.primaryCameras !== undefined || stored.primaryCameras === undefined) return patch
  return { ...patch, primaryCameras: stored.primaryCameras }
}

/** Every device id the choices name. */
export function primaryCameraDeviceIds(media: NcMediaPolicy): readonly number[] {
  return (media.primaryCameras ?? []).flatMap((c) => [c.deviceId, c.cameraId])
}

/** The choices without the ones that name a deleted device; `null` = nothing to change. */
export function primaryCamerasWithout(
  media: NcMediaPolicy,
  isDead: (id: number) => boolean,
): readonly NcPrimaryCamera[] | null {
  const kept = (media.primaryCameras ?? []).filter(
    (c) => !isDead(c.deviceId) && !isDead(c.cameraId),
  )
  return kept.length === (media.primaryCameras ?? []).length ? null : kept
}

/** The choices with `from` replaced by `to`; `null` = nothing to change. One entry per device: the first wins. */
export function primaryCamerasMoved(
  media: NcMediaPolicy,
  from: number,
  to: number,
): readonly NcPrimaryCamera[] | null {
  const choices = media.primaryCameras ?? []
  if (!choices.some((c) => c.deviceId === from || c.cameraId === from)) return null
  const own = choices.filter((c) => c.deviceId !== from)
  const inherited = choices.filter((c) => c.deviceId === from)
  const moved = [...own, ...inherited].map((c) => ({
    deviceId: c.deviceId === from ? to : c.deviceId,
    cameraId: c.cameraId === from ? to : c.cameraId,
  }))
  return moved.filter((c, i) => moved.findIndex((x) => x.deviceId === c.deviceId) === i)
}
