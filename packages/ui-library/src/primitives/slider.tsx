import {
  type InputHTMLAttributes,
  forwardRef,
  type ForwardRefExoticComponent,
  type RefAttributes,
} from 'react'
import { cn } from '../lib/cn'

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /**
   * The level belongs to something that is off (a dimmer at 70 % with the light out): the
   * fill is drawn in the muted tone instead of the accent. The slider stays enabled.
   * `foreground-subtle`, not `foreground-disabled`: a darker accent makes the browser flip
   * the rest of the track to its light variant on the dark theme.
   */
  readonly muted?: boolean
}

/** A range slider (`min`, `max`, `step`, `value`, `onChange`). Carries an `aria-label` at the call site. */
export const Slider: ForwardRefExoticComponent<SliderProps & RefAttributes<HTMLInputElement>> =
  forwardRef<HTMLInputElement, SliderProps>(({ className, muted = false, ...props }, ref) => (
    <input
      ref={ref}
      type="range"
      className={cn(
        muted ? 'accent-foreground-subtle' : 'accent-primary',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        className,
      )}
      {...props}
    />
  ))

Slider.displayName = 'Slider'
