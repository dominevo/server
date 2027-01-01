/** Which words say what a style is, for what it is of: the same style is told in other words. Pure. */
import type { DrawnStyle, StyleSubject } from './style-sizes'

/** `now`: without a style, as a widget from before there were any. */
export type StyleChoice = DrawnStyle | 'now'

export function aboutOf(choice: StyleChoice, subject: StyleSubject | null): string {
  if (
    choice === 'chart' &&
    (subject === 'battery' || subject === 'energy' || subject === 'weather')
  )
    return `${subject}Chart`
  if (choice === 'simple' && (subject === 'weather' || subject === 'room' || subject === 'lamps'))
    return `${subject}Simple`
  return choice === 'image' && subject === 'camera' ? 'cameraImage' : choice
}
