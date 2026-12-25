/**
 * GroupImageSources — where a group's picture comes from (planning#1600): a file of this device, where the viewer can
 * hand one over, or an address the hub reads itself. It only picks; the page that shows it brings the picture over.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import {
  CAN_PICK_FILE,
  addressProblem,
  fileTooLarge,
  useFileUpload,
  usePageSignal,
  type PickedImage,
} from './group-image-api.js'
import { imageProblem } from './group-problems.js'
import { TextField } from './kit24.js'
import { ActionButton } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function GroupImageSources({
  another,
  disabled,
  onPicked,
}: {
  /** A picture is already there: the first button offers another one. */
  readonly another: boolean
  readonly disabled: boolean
  readonly onPicked: (picked: PickedImage) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const upload = useFileUpload()
  const [address, setAddress] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const [tooLarge, setTooLarge] = useState(false)
  const page = usePageSignal()

  const pick = async (): Promise<void> => {
    const [file] = (await upload?.pickFiles({ kinds: 'media' })) ?? []
    if (file === undefined) return
    const refused = fileTooLarge(file.size)
    if (refused || page().aborted) {
      void upload?.release(file.handle)
      setTooLarge(refused)
      return
    }
    setTooLarge(false)
    onPicked({ kind: 'file', handle: file.handle, name: file.name, mimeType: file.mimeType })
  }
  const bring = (): void => {
    const url = (address ?? '').trim()
    const problem = addressProblem(url)
    setWrong(problem)
    if (problem !== null) return
    setAddress(null)
    setTooLarge(false)
    onPicked({ kind: 'url', url, centred: false })
  }

  return (
    <View style={styles.root}>
      <View style={styles.row}>
        {CAN_PICK_FILE ? (
          <View style={styles.half}>
            <ActionButton
              dense
              label={t(another ? 'app.groups.image.another' : 'app.groups.image.pick')}
              icon="image-up"
              disabled={disabled}
              onPress={() => void pick()}
            />
          </View>
        ) : null}
        <View style={styles.half}>
          <ActionButton
            dense
            label={t('app.groups.image.fromWeb')}
            icon="link"
            disabled={disabled}
            onPress={() => {
              setWrong(null)
              setAddress((now) => (now === null ? '' : null))
            }}
          />
        </View>
      </View>
      {tooLarge ? (
        <Text
          style={[styles.problem, { color: colors.danger }]}
          accessibilityRole="alert"
          testID="nc-group-image-too-large"
        >
          {imageProblem('too-large', t)}
        </Text>
      ) : null}
      {address === null ? null : (
        <>
          <TextField
            label={t('app.groups.image.address')}
            placeholder="https://"
            value={address}
            onChangeText={setAddress}
            {...(wrong === null ? {} : { error: imageProblem(wrong, t) })}
            testID="nc-group-image-address"
          />
          <ActionButton
            label={t('app.groups.image.bring')}
            disabled={disabled || address.trim() === ''}
            onPress={bring}
          />
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: SPACING.md },
  row: { flexDirection: 'row', gap: SPACING.md },
  problem: { fontSize: TYPOGRAPHY.size.md },
  half: { flex: 1, minWidth: 0 },
})
