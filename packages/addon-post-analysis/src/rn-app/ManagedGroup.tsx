/**
 * ManagedGroup — what a manager does on a group's page (planning#1426, #1259, #1600). The name, the look and who
 * receives are one draft: Save writes it, Discard returns to what the hub holds. Its picture and its outside code are
 * written by their own buttons. Only a manager reaches it: the hub served the row and did not refuse editing.
 */
import React, { useState } from 'react'
import { useConfirm, useNotice } from '@dominevo/viewer-kit'
import { GroupForm } from './GroupForm.js'
import { GroupOutside } from './GroupOutside.js'
import { groupProblem } from './group-problems.js'
import { useGroupWrites } from './groups-api.js'
import {
  canDelete,
  groupDraftOf,
  groupNameProblem,
  groupValues,
  hasCodeOf,
  lookOf,
  sameDraft,
  type GroupDraft,
  type GroupInstance,
  type PersonalDeviceRow,
} from './groups-model.js'
import { SaveDiscardBar } from './kit24.js'
import { ActionButton } from './NcUi.js'
import { useNcT } from './use-nc-t.js'

export interface GroupEditor {
  readonly draft: GroupDraft
  readonly setDraft: (next: GroupDraft) => void
  readonly dirty: boolean
  readonly tried: boolean
  readonly saving: boolean
  readonly save: () => Promise<void>
  readonly discard: () => void
}

/** Held by the page, so the draft outlives a visit to the picture's own page. */
export function useGroupEditor(
  instance: GroupInstance,
  devices: readonly PersonalDeviceRow[],
  onSaved: () => void,
): GroupEditor {
  const t = useNcT()
  const notice = useNotice()
  const writes = useGroupWrites()
  const stored = groupDraftOf(instance, devices)
  const [draft, setDraft] = useState<GroupDraft>(stored)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  return {
    draft,
    setDraft,
    dirty: !sameDraft(draft, stored),
    tried,
    saving,
    save: async () => {
      setTried(true)
      if (groupNameProblem(draft.name) !== null) return
      setSaving(true)
      try {
        const values = groupValues(draft, instance.formValues, devices)
        await writes.update(instance.id, draft.name.trim(), values)
        onSaved()
      } catch (err) {
        notice({ title: t('app.groups.saveFailed'), message: groupProblem(err, t) })
      } finally {
        setSaving(false)
      }
    },
    discard: () => {
      setDraft(stored)
      setTried(false)
    },
  }
}

export function ManagedGroup({
  instance,
  devices,
  editor,
  onImage,
  onCode,
  onDeleted,
}: {
  readonly instance: GroupInstance
  readonly devices: readonly PersonalDeviceRow[]
  readonly editor: GroupEditor
  readonly onImage: () => void
  /** The group got a code, or lost it. */
  readonly onCode: () => void
  readonly onDeleted: () => void
}): React.JSX.Element {
  const t = useNcT()
  const notice = useNotice()
  const confirm = useConfirm()
  const writes = useGroupWrites()
  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: t('app.groups.deleteTitle'),
      message: t('app.groups.deleteMessage'),
      confirmLabel: t('app.groups.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      await writes.remove(instance.id)
      onDeleted()
    } catch (err) {
      notice({ title: t('app.groups.deleteFailed'), message: groupProblem(err, t) })
    }
  }
  return (
    <>
      <GroupForm
        draft={editor.draft}
        onChange={editor.setDraft}
        tried={editor.tried}
        devices={devices}
        imageId={lookOf(instance.formValues).imageId}
        onImage={onImage}
      />
      <GroupOutside
        key={instance.id}
        groupId={instance.id}
        hasCode={hasCodeOf(instance.formValues)}
        onChanged={onCode}
      />
      {canDelete(instance) ? (
        <ActionButton
          label={t('app.groups.delete')}
          icon="trash"
          tone="danger"
          onPress={() => void remove()}
        />
      ) : null}
    </>
  )
}

/** Pinned under the page while something is not saved. */
export function GroupSaveBar({ editor }: { readonly editor: GroupEditor }): React.JSX.Element {
  const t = useNcT()
  return (
    <SaveDiscardBar
      dirty={editor.dirty}
      saving={editor.saving}
      message={t('app.groups.unsaved')}
      onSave={() => void editor.save()}
      onDiscard={editor.discard}
      testID="nc-group-save-bar"
    />
  )
}
