import type { DiscardScoreBin } from '@dominevo/types'
import { useTranslation } from 'react-i18next'
import { formatBar } from './format'

const STEP = 0.05
const HEIGHT = 200
const BASE_Y = 176
const PLOT_H = 136

/** Steps counted in integers, so `0.3 / 0.05` never lands between two bins. */
const stepOf = (score: number): number => Math.round(score / STEP)

interface MarkerProps {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly lineClass: string
  readonly textClass: string
}

function Marker({ x, y, text, lineClass, textClass }: MarkerProps) {
  return (
    <>
      <line
        x1={`${x}%`}
        x2={`${x}%`}
        y1={y + 4}
        y2={BASE_Y}
        className={lineClass}
        strokeWidth={2}
        strokeDasharray="4 3"
      />
      <text
        x={`${x}%`}
        y={y}
        textAnchor={x > 80 ? 'end' : x < 20 ? 'start' : 'middle'}
        className={`text-caption ${textClass}`}
      >
        {text}
      </text>
    </>
  )
}

interface DiscardDistributionChartProps {
  readonly bins: readonly DiscardScoreBin[]
  readonly bar: number | null
  readonly proposed: number | null
}

/** Labelled discards per 0.05 of score, with the bar in force and the proposed one. */
export function DiscardDistributionChart({ bins, bar, proposed }: DiscardDistributionChartProps) {
  const { t } = useTranslation()
  if (bins.length === 0) {
    return (
      <p className="py-8 text-center text-caption text-foreground-subtle">
        {t('pipeline.discarded.noDistribution')}
      </p>
    )
  }
  const marks = [bar, proposed].filter((v): v is number => v !== null).map(stepOf)
  const first = Math.min(...bins.map((b) => stepOf(b.from)), ...marks)
  const last = Math.max(...bins.map((b) => stepOf(b.from) + 1), ...marks)
  const slots = last - first
  const x = (step: number) => ((step - first) / slots) * 100
  const tallest = Math.max(...bins.map((b) => b.wasReal + b.correctDiscard))
  const width = 100 / slots

  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-x-3 text-caption text-foreground-subtle">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 bg-success" aria-hidden />
          {t('device.tracksTab.discarded.wasReal')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 bg-foreground-subtle" aria-hidden />
          {t('pipeline.discarded.legendCorrect')}
        </span>
      </p>
      <svg
        className="overflow-visible px-px"
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label={t('pipeline.discarded.chartLabel')}
      >
        {Array.from({ length: slots }, (_, i) => first + i).map((step) => {
          const bin = bins.find((b) => stepOf(b.from) === step)
          const wrongH = bin ? (bin.correctDiscard / tallest) * PLOT_H : 0
          const realH = bin ? (bin.wasReal / tallest) * PLOT_H : 0
          const from = formatBar(step * STEP)
          return (
            <g key={step}>
              <rect
                x={`${x(step) + width * 0.02}%`}
                width={`${width * 0.96}%`}
                y={BASE_Y - wrongH}
                height={wrongH}
                className="fill-foreground-subtle"
              />
              <rect
                x={`${x(step) + width * 0.02}%`}
                width={`${width * 0.96}%`}
                y={BASE_Y - wrongH - realH}
                height={realH}
                className="fill-success"
              />
              <text
                x={`${x(step) + width / 2}%`}
                y={HEIGHT - 6}
                textAnchor="middle"
                className="fill-foreground-subtle text-caption"
              >
                {slots > 4 ? from : `${from}–${formatBar((step + 1) * STEP)}`}
              </text>
            </g>
          )
        })}
        <line x1="0" x2="100%" y1={BASE_Y} y2={BASE_Y} className="stroke-border" />
        {proposed !== null && (
          <Marker
            x={x(stepOf(proposed))}
            y={12}
            text={t('pipeline.discarded.markProposed', { bar: formatBar(proposed) })}
            lineClass="stroke-warning"
            textClass="fill-warning"
          />
        )}
        {bar !== null && (
          <Marker
            x={x(stepOf(bar))}
            y={28}
            text={t('pipeline.discarded.markNow', { bar: formatBar(bar) })}
            lineClass="stroke-info"
            textClass="fill-info"
          />
        )}
      </svg>
    </div>
  )
}
