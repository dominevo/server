/**
 * What the `notification-send` door reads from the hub, as the centre is handed it (planning#1504).
 */
import type {
  Alert,
  ArtifactRow,
  CatalogLang,
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
  NotificationAudienceInput,
  NotificationAudienceOutput,
  NotificationFace,
} from '@dominevo/types'
import type { NcAddonRosterEntry } from './addon-state.js'

export interface NcRaiseCentreDeps {
  /** The row of one hub artifact; `null` for an id the store does not hold. Throws when unread. */
  readonly describeArtifact: (artifactId: string) => Promise<ArtifactRow | null>
  /** The hub's addon roster: who is installed, under which name. */
  readonly listAddons: () => Promise<readonly NcAddonRosterEntry[]>
  /** Raise an administrator alert (an addon over its allowance). */
  readonly alert?: (alert: Alert) => Promise<void>
  /**
   * `notification-answers.deliver` of one addon: hand it an answer to a notification it raised.
   * Throws when the addon did not answer. Absent: answers are kept and handed to nobody.
   */
  readonly deliverAnswer?: (
    addonId: string,
    input: NotificationAnswerDeliverInput,
  ) => Promise<NotificationAnswerDeliverOutput>
  /** `apps.faceOf`: what the app an addon declares looks like. Absent: a raise names no face. */
  readonly appFace?: (
    addonId: string,
    appId: string | undefined,
    language: CatalogLang,
  ) => Promise<NotificationFace | null>
  /**
   * `notification-audience.whoMaySee` of one addon: who may be told about a subject of its own.
   * Throws when the addon did not answer. Absent: a notification with a subject reaches nobody.
   */
  readonly whoMaySee?: (
    addonId: string,
    input: NotificationAudienceInput,
  ) => Promise<NotificationAudienceOutput>
}
