/**
 * One alert per addon whose devices the hub could not give an integration (D1259). Raised when the
 * set of devices changes, closed when none is left. What is only not known yet (an addon still
 * starting) raises nothing, and closes nothing.
 */
import {
  type Alert,
  type DeviceOwnerIssue,
  type DeviceOwnerLeftReason,
  errMsg,
  type IScopedLogger,
} from '@dominevo/types'

const ALERT_PREFIX = 'device-owner-missing:'
const ALERT_SCAN_LIMIT = 500

/** Why, in words; null = not known yet. */
const WHY: Readonly<Record<DeviceOwnerLeftReason, string | null>> = {
  'several-integrations': 'The addon has several integrations and they could belong to any.',
  'connection-or-single':
    'They could be part of a recorder or stand alone, and the hub cannot tell which.',
  'connection-gone':
    'The integration they came from no longer exists, and the hub does not put them in another one by itself.',
  'needs-integration': 'The addon needs an integration first: create it on the Integrations page.',
  'other-addon': 'The integration they name belongs to another addon.',
  'no-integrations': 'The integration they name no longer exists.',
  'addon-not-ready': null,
  'addon-not-installed': null,
  'being-added': null,
}

export interface OwnershipAlertsIo {
  readonly list: (limit: number) => Promise<readonly Alert[]>
  readonly raise: (alert: Alert) => Promise<void>
  readonly close: (alertId: string, at: number) => Promise<void>
  readonly addonName: (addonId: string) => Promise<string>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

interface Group {
  readonly why: string
  readonly issues: readonly DeviceOwnerIssue[]
}

function signatureOf(issues: readonly DeviceOwnerIssue[]): string {
  return issues
    .map((issue) => issue.deviceId)
    .sort((a, b) => a - b)
    .join(',')
}

export class OwnershipAlerts {
  /** The devices of each alert that is open, by addon; null until the open ones were read. */
  private told: Map<string, string> | null = null

  constructor(private readonly io: OwnershipAlertsIo) {}

  /** Takes every device left without a valid integration. Never throws: it only reports. */
  async tell(left: readonly DeviceOwnerIssue[]): Promise<void> {
    try {
      const told = (this.told ??= await this.open())
      const { known, unknown } = this.group(left)
      for (const [addonId, group] of known) {
        const signature = signatureOf(group.issues)
        if (told.get(addonId) === signature) continue
        await this.io.raise(await this.build(addonId, group, signature))
        told.set(addonId, signature)
      }
      for (const addonId of [...told.keys()]) {
        if (known.has(addonId) || unknown.has(addonId)) continue
        await this.io.close(`${ALERT_PREFIX}${addonId}`, this.now())
        told.delete(addonId)
      }
    } catch (err) {
      this.io.logger.warn('device ownership: the alert could not be updated', {
        meta: { error: errMsg(err) },
      })
    }
  }

  private async open(): Promise<Map<string, string>> {
    const alerts = await this.io.list(ALERT_SCAN_LIMIT)
    return new Map(
      alerts
        .filter((alert) => alert.id.startsWith(ALERT_PREFIX) && alert.status === 'active')
        .map((alert) => [
          alert.id.slice(ALERT_PREFIX.length),
          String(alert.metadata?.['devices'] ?? ''),
        ]),
    )
  }

  private group(left: readonly DeviceOwnerIssue[]): {
    readonly known: ReadonlyMap<string, Group>
    readonly unknown: ReadonlySet<string>
  } {
    const known = new Map<string, Group>()
    const unknown = new Set<string>()
    for (const issue of left) {
      const why = issue.repair.kind === 'none' ? WHY[issue.repair.reason] : null
      if (why === null) {
        unknown.add(issue.addonId)
        continue
      }
      const group = known.get(issue.addonId)
      known.set(issue.addonId, {
        why: group?.why ?? why,
        issues: [...(group?.issues ?? []), issue],
      })
    }
    return { known, unknown }
  }

  private async build(addonId: string, group: Group, signature: string): Promise<Alert> {
    const now = this.now()
    const addon = await this.io.addonName(addonId)
    return {
      id: `${ALERT_PREFIX}${addonId}`,
      category: 'device-owner',
      severity: 'warning',
      title: `Devices of "${addon}" without an integration`,
      message: `${group.issues.map((issue) => issue.name).join(', ')}. ${group.why}`,
      status: 'active',
      read: false,
      createdAt: now,
      updatedAt: now,
      source: { type: 'addon', id: addonId },
      metadata: { devices: signature },
    }
  }

  private now(): number {
    return (this.io.now ?? Date.now)()
  }
}
