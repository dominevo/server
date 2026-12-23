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
   * Dark theme: `foreground-subtle`, not `foreground-disabled` (a darker accent makes the
   * browser flip the rest of the track to its light variant). Light theme: the lighter
   * `foreground-disabled`, because `foreground-subtle` there is as dark as the empty track of
   * the accent sliders beside it, and a level drawn in it reads as no level at all.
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
        muted ? 'accent-foreground-subtle [.light_&]:accent-foreground-disabled' : 'accent-primary',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        className,
      )}
      {...props}
    />
  ))

Slider.displayName = 'Slider'
