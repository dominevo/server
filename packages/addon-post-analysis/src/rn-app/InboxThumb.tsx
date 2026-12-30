/**
 * InboxThumb — the first picture of an entry, at the size its view gives it (planning#1600): the artifact's own
 * bytes, or its video's poster; a mark when it is gone, the mark of a picture while the hub is still making it (a row
 * reads once: only the open entry asks again).
 */
import React, { useState } from 'react'
import { Image, StyleSheet, View, type ViewStyle } from 'react-native'
import { Icon, useAuthHeaders, useCapClient, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import { artifactIdOf } from './inbox-gallery.js'
import { callNcAction, useNcRead } from './nc-api.js'
import { artifactThumbPath, NcGetArtifactAnswerSchema } from './nc-artifact-thumb.js'
import { ATTACHMENT_ICONS } from './inbox-attachments.js'
import { ICON } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function InboxThumb({
  reference,
  style,
}: {
  readonly reference: string
  readonly style: ViewStyle
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const t = useNcT()
  const [broken, setBroken] = useState(false)
  const id = artifactIdOf(reference)
  const artifact = useNcRead(id === null ? null : reference, () =>
    callNcAction(client, 'nc.getArtifact', { artifactId: id }, NcGetArtifactAnswerSchema),
  )
  const path = artifactThumbPath(artifact.data?.artifact ?? null)
  if (path === null || broken) {
    const making = !broken && artifact.data?.making !== undefined
    const gone = broken || (artifact.data?.artifact === null && !making)
    const reason = gone ? 'gone' : making ? 'making' : null
    return (
      <View
        style={[style, styles.empty, { backgroundColor: colors.surfaceHover }]}
        {...(reason === null
          ? {}
          : { accessibilityLabel: t(`app.activity.gallery.reason.${reason}`) })}
      >
        {reason === null ? null : (
          <Icon
            name={gone ? 'file-x' : ATTACHMENT_ICONS.still}
            size={ICON.md}
            color={colors.foregroundSubtle}
          />
        )}
      </View>
    )
  }
  const uri = hubUrl(path)
  const headers = authHeaders(uri)
  return (
    <Image
      source={{ uri, ...(headers === undefined ? {} : { headers }) }}
      style={[style, { backgroundColor: colors.neutralFill }]}
      resizeMode="cover"
      onError={() => setBroken(true)}
      accessibilityIgnoresInvertColors
    />
  )
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', justifyContent: 'center' },
})
