/**
 * MediaPersonScreen — the titles of the library a person of the cast or crew worked on, opened
 * from a search hit. The same list as a section, with the same filters, under the person's name.
 */
import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { MediaBrowseScreen } from './MediaBrowseScreen.js'
import { useMediaHeader } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

export interface MediaPersonScreenProps {
  readonly personId: number
}

export function MediaPersonScreen({ personId }: MediaPersonScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [name, setName] = useState<string | null>(null)
  useMediaHeader({ form: 'inner', title: name ?? t('media.search.group.people') })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <MediaBrowseScreen
        section="titles"
        personId={personId}
        onPerson={(person) => setName(person.name)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
})
