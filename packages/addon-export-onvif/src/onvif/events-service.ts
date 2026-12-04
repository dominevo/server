/** Event service: PullPoint subscriptions fed by the camera's motion and detection events. */
import { randomUUID } from 'node:crypto'
import type { ServiceContext } from './device-service.js'
import { actionNotSupported, envelope, escXml, valueOf } from './soap.js'
import type { OnvifEvent } from './types.js'

const MAX_SUBSCRIPTIONS = 50
const MAX_QUEUED = 200
const LEASE_MS = 3_600_000
export const MOTION_TOPIC = 'tns1:VideoSource/MotionAlarm'
export const RULE_MOTION_TOPIC = 'tns1:RuleEngine/CellMotionDetector/Motion'
export const SOUND_TOPIC = 'tns1:AudioAnalytics/Audio/DetectedSound'
export const OBJECT_TOPIC = 'tns1:RuleEngine/ObjectDetector/ObjectDetection'
const WSTOP = 'xmlns:wstop="http://docs.oasis-open.org/wsn/t-1"'

interface Subscription {
  readonly id: string
  readonly queue: OnvifEvent[]
  expires: number
}

function notification(topic: string, at: Date, source: string, items: string): string {
  return `<wsnt:NotificationMessage xmlns:wsnt="http://docs.oasis-open.org/wsn/b-2"><wsnt:Topic Dialect="http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet">${topic}</wsnt:Topic><wsnt:Message><tt:Message UtcTime="${at.toISOString()}" PropertyOperation="Changed"><tt:Source>${source}</tt:Source><tt:Data>${items}</tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>`
}

const VIDEO_SOURCE = '<tt:SimpleItem Name="VideoSourceConfigurationToken" Value="vsrc_0"/>'
const AUDIO_SOURCE = '<tt:SimpleItem Name="AudioSourceConfigurationToken" Value="asrc_0"/>'

/** One event as the notification messages an NVR subscribed to any of its topics expects. */
function messageXml(event: OnvifEvent): string {
  if (event.kind === 'motion') {
    const items = `<tt:SimpleItem Name="IsMotion" Value="${event.active}"/>`
    return (
      notification(MOTION_TOPIC, event.at, VIDEO_SOURCE, items) +
      notification(RULE_MOTION_TOPIC, event.at, VIDEO_SOURCE, items)
    )
  }
  if (event.kind === 'sound') {
    return notification(
      SOUND_TOPIC,
      event.at,
      AUDIO_SOURCE,
      `<tt:SimpleItem Name="IsSound" Value="${event.active}"/>`,
    )
  }
  return notification(
    OBJECT_TOPIC,
    event.at,
    VIDEO_SOURCE,
    `<tt:SimpleItem Name="ObjectType" Value="${escXml(event.label ?? 'unknown')}"/>`,
  )
}

export class EventHub {
  private readonly subscriptions = new Map<string, Subscription>()

  push(event: OnvifEvent): void {
    for (const sub of this.subscriptions.values()) {
      sub.queue.push(event)
      if (sub.queue.length > MAX_QUEUED) sub.queue.shift()
    }
  }

  get subscriptionCount(): number {
    return this.subscriptions.size
  }

  sweep(now = Date.now()): void {
    for (const [id, sub] of this.subscriptions) if (sub.expires < now) this.subscriptions.delete(id)
  }

  handle(op: string, ctx: ServiceContext, body: string, url: string): string {
    const caps = ctx.config.capabilities
    const now = new Date()
    const until = new Date(now.getTime() + LEASE_MS)
    const times = `<tev:CurrentTime>${now.toISOString()}</tev:CurrentTime><tev:TerminationTime>${until.toISOString()}</tev:TerminationTime>`
    switch (op) {
      case 'GetEventProperties': {
        const topics = [
          ...(caps.hasMotion
            ? [
                `<tt:VideoSource><tt:MotionAlarm ${WSTOP} wstop:topic="true"/></tt:VideoSource>`,
                `<tt:RuleEngine><tt:CellMotionDetector><tt:Motion ${WSTOP} wstop:topic="true"/></tt:CellMotionDetector></tt:RuleEngine>`,
              ]
            : []),
          ...(caps.hasAudio
            ? [
                `<tt:AudioAnalytics><tt:Audio><tt:DetectedSound ${WSTOP} wstop:topic="true"/></tt:Audio></tt:AudioAnalytics>`,
              ]
            : []),
          ...(caps.hasObjectDetection
            ? [
                `<tt:RuleEngine><tt:ObjectDetector><tt:ObjectDetection ${WSTOP} wstop:topic="true"/></tt:ObjectDetector></tt:RuleEngine>`,
              ]
            : []),
        ]
        return envelope(
          `<tev:GetEventPropertiesResponse><tev:TopicNamespaceLocation>http://www.onvif.org/ver10/topics/topicns.xml</tev:TopicNamespaceLocation><tev:FixedTopicSet>true</tev:FixedTopicSet><tev:TopicSet>${topics.join('')}</tev:TopicSet><tev:TopicExpressionDialect>http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet</tev:TopicExpressionDialect></tev:GetEventPropertiesResponse>`,
        )
      }
      case 'GetServiceCapabilities':
        return envelope(
          '<tev:GetServiceCapabilitiesResponse><tev:Capabilities WSSubscriptionPolicySupport="false" WSPullPointSupport="true" MaxNotificationProducers="0" MaxPullPoints="50"/></tev:GetServiceCapabilitiesResponse>',
        )
      case 'CreatePullPointSubscription': {
        if (this.subscriptions.size >= MAX_SUBSCRIPTIONS) {
          const oldest = this.subscriptions.keys().next().value
          if (oldest !== undefined) this.subscriptions.delete(oldest)
        }
        const id = randomUUID()
        this.subscriptions.set(id, { id, queue: [], expires: until.getTime() })
        return envelope(
          `<tev:CreatePullPointSubscriptionResponse><tev:SubscriptionReference><a:Address xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing">${ctx.base}/event_service?sub=${id}</a:Address></tev:SubscriptionReference>${times}</tev:CreatePullPointSubscriptionResponse>`,
        )
      }
      case 'PullMessages': {
        const sub = this.find(url, body)
        const events = sub?.queue.splice(0) ?? []
        if (sub !== undefined) sub.expires = until.getTime()
        return envelope(
          `<tev:PullMessagesResponse>${times}${events.map(messageXml).join('')}</tev:PullMessagesResponse>`,
        )
      }
      case 'Renew': {
        const sub = this.find(url, body)
        if (sub !== undefined) sub.expires = until.getTime()
        return envelope(`<tev:RenewResponse>${times}</tev:RenewResponse>`)
      }
      case 'Unsubscribe': {
        const sub = this.find(url, body)
        if (sub !== undefined) this.subscriptions.delete(sub.id)
        return envelope('<tev:UnsubscribeResponse/>')
      }
      default:
        return actionNotSupported()
    }
  }

  private find(url: string, body: string): Subscription | undefined {
    const fromUrl = /[?&]sub=([0-9a-f-]+)/i.exec(url)?.[1]
    const fromBody = valueOf(body, 'To')?.match(/sub=([0-9a-f-]+)/i)?.[1]
    const id = fromUrl ?? fromBody
    return id === undefined ? this.subscriptions.values().next().value : this.subscriptions.get(id)
  }
}
