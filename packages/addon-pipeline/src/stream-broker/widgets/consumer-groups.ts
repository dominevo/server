/**
 * Grouping and counting of a camera's consumers for the Stream broker widget.
 *
 * Pure, so the header number is a function of the rows and cannot disagree with
 * them: it counts exactly what the groups show, audio subscribers included, and
 * keeps talk (a consumer talking UP to the camera) apart from the viewers.
 */
import {
  BROKER_CONSUMER_KINDS,
  type BrokerConsumerKind,
  type DeviceConsumer,
} from '@dominevo/types'

export interface ConsumerGroup {
  readonly kind: BrokerConsumerKind
  readonly consumers: readonly DeviceConsumer[]
}

export interface ConsumerTotals {
  /** Consumers receiving from the camera, every channel counted (audio too). */
  readonly down: number
  /** Consumers sending TO the camera (a talker). */
  readonly up: number
}

export function isUpstream(consumer: DeviceConsumer): boolean {
  return consumer.attribution.direction === 'up'
}

export function groupConsumersByKind(list: readonly DeviceConsumer[]): readonly ConsumerGroup[] {
  const groups: ConsumerGroup[] = []
  for (const kind of BROKER_CONSUMER_KINDS) {
    const consumers = list.filter((c) => c.attribution.kind === kind)
    if (consumers.length > 0) groups.push({ kind, consumers })
  }
  return groups
}

export function consumerTotals(list: readonly DeviceConsumer[]): ConsumerTotals {
  const up = list.filter(isUpstream).length
  return { down: list.length - up, up }
}
