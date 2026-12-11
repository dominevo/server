/**
 * automation-actions — the writes of the Automations section (a program: run, enable / disable, delete,
 * create or change the key-event program; a link: create, change the press profile, delete), each behind
 * the operator's confirmation. Every one resolves `true` when the CCU did it and reloads what it changed.
 */
import { useCallback, useMemo } from 'react'
import {
  OkResultSchema,
  type CcuLink,
  type CcuProgram,
  type ProgramKey,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { linkTitle } from './ccu-automations.js'
import { useCcuWrite } from './ccu-api.js'
import type { LinkDraft } from './LinkSheet.js'
import type { ProgramDraft } from './ProgramSheet.js'
import { useCcuT } from './use-ccu-t.js'

export interface AutomationActions {
  readonly runProgram: (program: CcuProgram) => Promise<boolean>
  readonly setProgramActive: (program: CcuProgram, active: boolean) => Promise<boolean>
  readonly deleteProgram: (program: CcuProgram) => Promise<boolean>
  readonly saveProgram: (program: CcuProgram | null, draft: ProgramDraft) => Promise<boolean>
  readonly saveLink: (link: CcuLink | null, draft: LinkDraft) => Promise<boolean>
  readonly deleteLink: (link: CcuLink) => Promise<boolean>
}

export function useAutomationActions(
  trpc: CcuTrpc,
  integrationId: string,
  keys: readonly ProgramKey[],
  reloadPrograms: () => void,
  reloadLinks: () => void,
  /** How an address reads in a confirmation (a channel name when the CCU holds one). */
  labelOf: (address: string) => string,
): AutomationActions {
  const t = useCcuT()
  const write = useCcuWrite(trpc)

  const programAct = useCallback(
    async (
      program: CcuProgram,
      action: 'runCcuProgram' | 'setCcuProgramActive' | 'deleteCcuProgram',
      key: 'run' | 'enable' | 'disable' | 'delete',
      extra: Readonly<Record<string, unknown>>,
    ): Promise<boolean> => {
      const done = await write({
        action,
        input: { integrationId, programId: program.id, ...extra },
        schema: OkResultSchema,
        title: t(`programs.${key}Title`),
        message: t(`programs.${key}Message`, { name: program.name }),
        confirmLabel: t(`programs.${key}Confirm`),
        destructive: key === 'delete' || key === 'disable',
      })
      if (done !== null) reloadPrograms()
      return done !== null
    },
    [write, integrationId, t, reloadPrograms],
  )

  const runProgram = useCallback(
    (program: CcuProgram) => programAct(program, 'runCcuProgram', 'run', {}),
    [programAct],
  )
  const setProgramActive = useCallback(
    (program: CcuProgram, active: boolean) =>
      programAct(program, 'setCcuProgramActive', active ? 'enable' : 'disable', { active }),
    [programAct],
  )
  const deleteProgram = useCallback(
    (program: CcuProgram) => programAct(program, 'deleteCcuProgram', 'delete', {}),
    [programAct],
  )

  const saveProgram = useCallback(
    async (program: CcuProgram | null, draft: ProgramDraft): Promise<boolean> => {
      const name =
        program?.name ??
        keys.find((key) => key.deviceAddress === draft.deviceAddress)?.deviceName ??
        draft.deviceAddress
      const done = await write({
        action: 'ensureCcuKeyEventProgram',
        input: { integrationId, ...draft },
        schema: OkResultSchema,
        title: t(program === null ? 'programs.createTitle' : 'programs.updateTitle'),
        message: t(program === null ? 'programs.createMessage' : 'programs.updateMessage', {
          name,
        }),
        confirmLabel: t(program === null ? 'programs.createConfirm' : 'programs.updateConfirm'),
      })
      if (done !== null) reloadPrograms()
      return done !== null
    },
    [write, integrationId, keys, t, reloadPrograms],
  )

  const saveLink = useCallback(
    async (link: CcuLink | null, draft: LinkDraft): Promise<boolean> => {
      const done = await write({
        action: link === null ? 'createCcuLink' : 'setCcuLinkProfile',
        input: { integrationId, ...draft },
        schema: OkResultSchema,
        title: link === null ? t('links.createTitle') : t('links.profileTitle'),
        message: t(link === null ? 'links.createMessage' : 'links.profileMessage', {
          link: `${labelOf(draft.sender)} → ${labelOf(draft.receiver)}`,
          short: t(`links.action_${draft.short}`),
          long: t(`links.action_${draft.long}`),
        }),
        confirmLabel: link === null ? t('links.createConfirm') : t('links.profileConfirm'),
      })
      if (done !== null) reloadLinks()
      return done !== null
    },
    [write, integrationId, t, labelOf, reloadLinks],
  )

  const deleteLink = useCallback(
    async (link: CcuLink): Promise<boolean> => {
      const done = await write({
        action: 'deleteCcuLink',
        input: { integrationId, sender: link.sender.address, receiver: link.receiver.address },
        schema: OkResultSchema,
        title: t('links.deleteTitle'),
        message: t('links.deleteMessage', { link: linkTitle(link) }),
        confirmLabel: t('links.deleteConfirm'),
        destructive: true,
      })
      if (done !== null) reloadLinks()
      return done !== null
    },
    [write, integrationId, t, reloadLinks],
  )

  return useMemo(
    () => ({ runProgram, setProgramActive, deleteProgram, saveProgram, saveLink, deleteLink }),
    [runProgram, setProgramActive, deleteProgram, saveProgram, saveLink, deleteLink],
  )
}
