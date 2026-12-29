/**
 * This editor's form as `@dominevo/types` judges "Opens on" (`opens-on-choices.ts`, planning#1715):
 * which choices are possible, and why the others are not, is answered there for every editor.
 */
import { eventRuleOpensOn, opensOnDevices, ruleOpensOnBlocks } from '@dominevo/types/client'
import type { OpensOnBlocks, OpensOnSubject } from '@dominevo/types'
import type { Target, TargetKind } from './nc-wire.js'
import { ruleFormKind, type NcRuleFormState } from './rule-editor.js'
import { projectRuleScope } from './rule-scope-model.js'

/** A device as far as this question reads it; `isCamera` absent = the hub did not say. */
export interface OpensOnDevice {
  readonly id: number
  readonly isCamera?: boolean | undefined
}

function subjectOf(form: NcRuleFormState): OpensOnSubject {
  return {
    kind: ruleFormKind(form),
    systemEvent: form.conditions.systemEvent,
    devices: projectRuleScope(form.deviceScope).include,
    sendsClip: form.media.clip === true,
    sendsGif: form.media.gif === true,
  }
}

/** The devices whose type decides `live`: the ones the editor has to read. */
export function opensOnDeviceIds(form: NcRuleFormState): readonly number[] {
  return opensOnDevices(subjectOf(form))
}

/**
 * `devices` undefined = not read yet. A device missing from the answer (one this person may not see)
 * is unknown, not "no camera". `debugOn`: a destination of the rule has its debug tools on.
 */
export function eventRuleOpensOnBlocks(
  form: NcRuleFormState,
  devices: readonly OpensOnDevice[] | undefined,
  debugOn: boolean,
): OpensOnBlocks {
  const mayBeCamera = (id: number): boolean =>
    devices?.find((device) => device.id === id)?.isCamera !== false
  return ruleOpensOnBlocks(eventRuleOpensOn(subjectOf(form), mayBeCamera), debugOn)
}

/** The app's own notifier declares this media type: only its opened view can start on the debug tools. */
const OPENED_VIEW_MEDIA = 'live-grant'

/** Whether a destination has an opened view; a kind the hub does not describe may have one. */
export function openedViewOf(
  targets: readonly Target[],
  kinds: readonly TargetKind[] | undefined,
): (targetId: string) => boolean {
  return (targetId) => {
    const target = targets.find((candidate) => candidate.id === targetId)
    const declared = kinds?.find(
      (kind) => kind.kind === target?.kind && kind.addonId === target.addonId,
    )
    return declared?.caps.attachments.mediaTypes.includes(OPENED_VIEW_MEDIA) ?? true
  }
}
