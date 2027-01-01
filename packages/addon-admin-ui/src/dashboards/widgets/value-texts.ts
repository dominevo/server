/** The words of a computed value, and its icon. */
import { unitDimension } from '@dominevo/types'
import {
  ArrowLeftRight,
  Calculator,
  type LucideIcon,
  PlugZap,
  Sigma,
  Thermometer,
  Zap,
} from 'lucide-react'

export {
  hasRemoved,
  madeOfText,
  noValueText,
  oldNoValueText,
  partialText,
  type ValueAnswer,
} from './value-words'

export function valueIcon(op: string, unit: string): LucideIcon {
  if (op === 'difference') return ArrowLeftRight
  if (op === 'formula') return Calculator
  switch (unitDimension(unit)) {
    case 'power':
      return Zap
    case 'energy':
      return PlugZap
    case 'temperature':
      return Thermometer
    default:
      return Sigma
  }
}
