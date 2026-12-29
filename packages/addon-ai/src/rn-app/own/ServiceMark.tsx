/** ServiceMark — the mark of a service online, one of those the hub carries; a neutral one for a service it does not. */
import { Icon, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import { Image } from 'expo-image'
import React, { useState } from 'react'
import { StyleSheet } from 'react-native'

/** The only pictures asked for: a word of the hub is never put in an address. */
const MARKS: ReadonlySet<string> = new Set([
  'anthropic',
  'openai',
  'google',
  'mistral',
  'xai',
  'deepseek',
  'openrouter',
  'groq',
])
const SIZE = 20

export function ServiceMark({ service }: { readonly service: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const [failed, setFailed] = useState(false)
  if (failed || !MARKS.has(service))
    return <Icon name="sparkles" size={SIZE} color={colors.foregroundMuted} />
  return (
    <Image
      source={{ uri: hubUrl(`/api/addon-assets/ai/assets/providers/${service}.svg`) }}
      style={styles.mark}
      contentFit="contain"
      tintColor={colors.foregroundMuted}
      onError={() => setFailed(true)}
    />
  )
}

const styles = StyleSheet.create({ mark: { width: SIZE, height: SIZE } })
