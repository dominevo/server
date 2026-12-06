import { Text } from 'react-native'

// JSX with no `React` binding: the addon typechecks with `react-jsx`, the bundle is classic JSX.
export function Notice(): JSX.Element {
  return <Text>NOTICE_MARKER</Text>
}

export default function Root(): JSX.Element {
  return <Notice />
}

export const hostApi = 2
