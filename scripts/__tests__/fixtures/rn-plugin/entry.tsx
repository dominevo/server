import React from 'react'
import { View, Text } from 'react-native'
import { useCapQuery } from '@dominevo/viewer-kit'
import { greet } from './local-helper'

export const hostApi = 1

export default function Root(): React.ReactElement {
  useCapQuery('x', 'y', {})
  return (
    <View>
      <Text>{greet(2)}</Text>
    </View>
  )
}
