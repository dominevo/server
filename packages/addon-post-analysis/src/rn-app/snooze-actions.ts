/**
 * snooze-actions — the two writes of the Snooze section, pure: ending a window and opening one from the
 * composer. The wire call is injected; `send` resolves `null` when the hub refused (the app has already
 * told the person), and then nothing closes and nothing reloads.
 */
import { buildSnoozeInput, type SnoozeDraft } from './nc-model.js'

export type SnoozeSend = (
  action: string,
  input: Readonly<Record<string, unknown>>,
) => Promise<unknown>

export async function endSnooze(
  snoozeId: string,
  d: { readonly send: SnoozeSend; readonly reload: () => void },
): Promise<void> {
  if ((await d.send('nc.cancelSnooze', { snoozeId })) !== null) d.reload()
}

/** One tap on a duration: the draft becomes the `nc.createSnooze` payload; on success the composer closes. */
export async function openSnooze(
  draft: Omit<SnoozeDraft, 'durationMinutes'>,
  durationMinutes: number,
  d: {
    readonly send: SnoozeSend
    readonly setBusy: (busy: boolean) => void
    readonly onOpened: () => void
  },
): Promise<void> {
  d.setBusy(true)
  try {
    const input = buildSnoozeInput({ ...draft, durationMinutes })
    if ((await d.send('nc.createSnooze', input)) !== null) d.onOpened()
  } finally {
    d.setBusy(false)
  }
}
