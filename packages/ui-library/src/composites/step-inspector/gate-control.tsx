/**
 * GateControl — whether ONE camera runs a step: Auto (the catalog default) /
 * On / Off. A per-camera, node-independent switch, written at once (it is not
 * part of the inspector's draft). `package-detection` is driven by package
 * zones and shows a badge instead.
 *
 * Segments are 36 px tall on a phone and 32 px from `md` up — the matrix this
 * replaced drew 26 px ones.
 */
import { cn } from '../../lib/cn'
import { useUiText } from '../../contexts/ui-text'
import { type JSX } from 'react'
import { ViewSwitch } from '../view-switch'

/** The per-camera gate of a step. */
export type StepGate =
  | {
      readonly kind: 'gate'
      readonly effectiveOn: boolean
      readonly defaultOn: boolean
      readonly explicit: boolean
    }
  | { readonly kind: 'zone-driven' }

type GateChoice = 'auto' | 'on' | 'off'

/** What each segment writes: `null` = back to the catalog default. */
const GATE_VALUE: Readonly<Record<GateChoice, boolean | null>> = {
  auto: null,
  on: true,
  off: false,
}

export interface GateControlProps {
  readonly gate: StepGate
  readonly busy?: boolean
  /** `null` = back to the catalog default. */
  readonly onSet: (next: boolean | null) => void
}

function activeChoice(gate: Extract<StepGate, { kind: 'gate' }>): GateChoice {
  if (!gate.explicit) return 'auto'
  return gate.effectiveOn ? 'on' : 'off'
}

export function GateControl({ gate, busy = false, onSet }: GateControlProps): JSX.Element {
  const t = useUiText()
  if (gate.kind === 'zone-driven') {
    return (
      <span
        className="inline-flex items-center rounded-md border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-caption font-medium text-violet-400"
        title={t(
          'uiLibrary.gateControl.zoneDrivenTitle',
          'Runs where this camera has package zones — set on the Zones tab',
        )}
      >
        {t('uiLibrary.gateControl.zones', 'Zones')}
      </span>
    )
  }
  const active = activeChoice(gate)
  const defaultState = gate.defaultOn
    ? t('uiLibrary.gateControl.on', 'on')
    : t('uiLibrary.gateControl.off', 'off')
  return (
    <div className="flex items-center gap-2">
      <span
        title={t('uiLibrary.gateControl.catalogDefault', 'Catalog default: {{state}}', {
          state: defaultState,
        })}
      >
        {/* save-discard: a per-camera gate is written at once by design (not part of the inspector's draft) */}
        <ViewSwitch<GateChoice>
          ariaLabel={t('uiLibrary.gateControl.runsOnCamera', 'Runs on this camera')}
          value={active}
          onChange={(choice) => onSet(GATE_VALUE[choice])}
          disabled={busy}
          size="touch"
          activation="manual"
          options={[
            { id: 'auto', label: t('uiLibrary.gateControl.autoLabel', 'Auto') },
            { id: 'on', label: t('uiLibrary.gateControl.onLabel', 'On') },
            { id: 'off', label: t('uiLibrary.gateControl.offLabel', 'Off') },
          ]}
        />
      </span>
      <span className="hidden text-caption text-foreground-subtle @3xl/inspector:inline">
        {t('uiLibrary.gateControl.defaultState', 'default: {{state}}', { state: defaultState })}
      </span>
    </div>
  )
}

/** The gate as a short list-row badge. */
export function GateBadge({ gate }: { readonly gate: StepGate }): JSX.Element {
  const t = useUiText()
  if (gate.kind === 'zone-driven') {
    return (
      <span className="shrink-0 text-caption font-semibold uppercase text-violet-400">
        {t('uiLibrary.gateControl.zonesBadge', 'zones')}
      </span>
    )
  }
  const on = gate.effectiveOn
  return (
    <span
      className={cn(
        'shrink-0 rounded px-1.5 py-px text-caption font-semibold uppercase',
        on ? 'bg-emerald-500/15 text-emerald-500' : 'bg-muted text-foreground-subtle',
        gate.explicit && 'ring-1 ring-inset ring-current',
      )}
      title={
        gate.explicit
          ? t('uiLibrary.gateControl.setForCamera', 'Set for this camera')
          : t('uiLibrary.gateControl.catalogDefaultTitle', 'Catalog default')
      }
    >
      {on ? t('uiLibrary.gateControl.on', 'on') : t('uiLibrary.gateControl.off', 'off')}
    </span>
  )
}
