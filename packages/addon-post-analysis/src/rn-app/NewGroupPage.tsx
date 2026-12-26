/**
 * NewGroupPage — a new group (planning#1600): start from a template or from nothing, name it, choose its look and who
 * receives. The hub hangs a picture on a group that exists, so a picture chosen here waits: the group is created
 * first, then its picture is brought over and framed. What fails after that does not undo the group, and creating is
 * never asked twice.
 */
import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useNotice } from '@dominevo/viewer-kit'
import { GroupForm } from './GroupForm.js'
import { GroupImagePage } from './GroupImagePage.js'
import { GroupImageSources } from './GroupImageSources.js'
import { GroupPresets } from './GroupPresets.js'
import { SheetFrame } from './SheetFrame.js'
import { useHeldFile, usePageSignal, type PickedImage } from './group-image-api.js'
import { presetImage, presetName, withPreset } from './group-presets.js'
import { groupProblem } from './group-problems.js'
import { useGroupWrites } from './groups-api.js'
import {
  groupDraftOf,
  groupNameProblem,
  groupValues,
  type GroupDraft,
  type PersonalDeviceRow,
  type PhoneState,
} from './groups-model.js'
import type { Translate } from './i18n/index.js'
import { Button } from './kit24.js'
import { Muted } from './NcUi.js'
import { SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

function pendingText(picked: PickedImage, t: Translate): string {
  if (picked.kind === 'file') return t('app.groups.image.pendingFile', { name: picked.name })
  return t(picked.centred ? 'app.groups.image.pendingPreset' : 'app.groups.image.pendingUrl')
}

export function NewGroupPage({
  devices,
  phone,
  onClose,
  onChanged,
}: {
  readonly phone: PhoneState
  readonly devices: readonly PersonalDeviceRow[]
  readonly onClose: () => void
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNcT()
  const notice = useNotice()
  const writes = useGroupWrites()
  const [draft, setDraft] = useState<GroupDraft>(() => ({
    ...groupDraftOf(null, devices),
    // A group nobody receives sends nothing: the phone in hand is chosen, in sight, and can be taken out.
    devices: phone.kind === 'found' ? [phone.deviceId] : [],
  }))
  /** The name an earlier template gave: the next one may replace it, a typed one stays. */
  const givenName = useRef('')
  const [picked, setPicked] = useState<PickedImage | null>(null)
  useHeldFile(picked)
  const page = usePageSignal()
  const [choosing, setChoosing] = useState(false)
  /** The hub's answer to Create finds the page as it is then: a picture may have been chosen meanwhile, or be about to. */
  const wantsImage = useRef(false)
  useEffect(() => {
    wantsImage.current = picked !== null || choosing
  }, [picked, choosing])
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [made, setMade] = useState<string | null>(null)

  const finish = (): void => {
    onChanged()
    onClose()
  }
  const create = async (): Promise<void> => {
    setTried(true)
    if (groupNameProblem(draft.name) !== null) return
    setSaving(true)
    const signal = page()
    try {
      const id = await writes.create(draft.name.trim(), groupValues(draft, {}, devices))
      // The form was left meanwhile: the group is there, and whatever is open now stays open.
      if (signal.aborted) onChanged()
      else if (wantsImage.current) setMade(id)
      else finish()
    } catch (err) {
      notice({ title: t('app.groups.createFailed'), message: groupProblem(err, t) })
    } finally {
      setSaving(false)
    }
  }

  // The group may be created while its picture is being chosen: the chooser stays as it is until a choice is made.
  if (made !== null && !choosing) {
    return (
      <GroupImagePage
        groupId={made}
        name={draft.name.trim()}
        look={{ glyph: draft.glyph, color: draft.color, imageId: null }}
        original={null}
        pending={picked}
        onDone={finish}
        onLateChange={onChanged}
        onBack={finish}
      />
    )
  }
  if (choosing) {
    const leave = (): void => {
      if (made !== null && picked === null) finish()
      else setChoosing(false)
    }
    return (
      <SheetFrame
        title={t('app.groups.image.title')}
        onBack={leave}
        onClose={leave}
        testID="nc-group-image-choose"
      >
        <Muted text={t('app.groups.image.later')} />
        <GroupImageSources
          another={false}
          disabled={false}
          onPicked={(next) => {
            setPicked(next)
            setChoosing(false)
          }}
        />
      </SheetFrame>
    )
  }
  return (
    <SheetFrame
      title={t('app.groups.new')}
      onClose={onClose}
      testID="nc-group-new"
      footer={
        <View style={styles.row}>
          <Button
            label={t('app.groups.cancel')}
            kind="secondary"
            size="lg"
            grow
            onPress={onClose}
          />
          <Button
            label={t('app.groups.create')}
            size="lg"
            grow
            busy={saving}
            onPress={() => void create()}
            testID="nc-group-create"
          />
        </View>
      }
    >
      <GroupPresets
        onPick={(preset) => {
          const name = presetName(preset, t)
          const given = givenName.current
          setDraft((now) => withPreset(now, preset, name, now.name !== given))
          givenName.current = name
          // A picture the person chose stays; the picture of an earlier template goes with it.
          setPicked((now) =>
            now === null || (now.kind === 'url' && now.centred) ? presetImage(preset) : now,
          )
        }}
      />
      <GroupForm
        draft={draft}
        onChange={setDraft}
        tried={tried}
        devices={devices}
        imageId={null}
        onImage={() => setChoosing(true)}
        {...(picked === null
          ? {}
          : { note: pendingText(picked, t), onForget: () => setPicked(null) })}
      />
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: SPACING.lg },
})
