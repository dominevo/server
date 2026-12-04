/** Device management service: identity, capabilities and service directory. */
import { envelope, escXml, NS } from './soap.js'
import type { OnvifServiceConfig } from './types.js'

export interface ServiceContext {
  readonly config: OnvifServiceConfig
  /** `http://<host>:<port>/onvif` — every XAddr hangs off it. */
  readonly base: string
}

const VERSION = '<tt:Major>2</tt:Major><tt:Minor>0</tt:Minor>'

function getCapabilities(ctx: ServiceContext): string {
  const { capabilities: caps } = ctx.config
  const ptz = caps.hasPtz ? `<tt:PTZ><tt:XAddr>${ctx.base}/ptz_service</tt:XAddr></tt:PTZ>` : ''
  const events = `<tt:Events><tt:XAddr>${ctx.base}/event_service</tt:XAddr><tt:WSSubscriptionPolicySupport>false</tt:WSSubscriptionPolicySupport><tt:WSPullPointSupport>true</tt:WSPullPointSupport></tt:Events>`
  return envelope(`<tds:GetCapabilitiesResponse><tds:Capabilities>
<tt:Device><tt:XAddr>${ctx.base}/device_service</tt:XAddr></tt:Device>
<tt:Media><tt:XAddr>${ctx.base}/media_service</tt:XAddr><tt:StreamingCapabilities><tt:RTPMulticast>false</tt:RTPMulticast><tt:RTP_TCP>true</tt:RTP_TCP><tt:RTP_RTSP_TCP>true</tt:RTP_RTSP_TCP></tt:StreamingCapabilities></tt:Media>${ptz}${events}
</tds:Capabilities></tds:GetCapabilitiesResponse>`)
}

function getServices(ctx: ServiceContext): string {
  const service = (ns: string, path: string): string =>
    `<tds:Service><tds:Namespace>${ns}</tds:Namespace><tds:XAddr>${ctx.base}/${path}</tds:XAddr><tds:Version>${VERSION}</tds:Version></tds:Service>`
  const parts = [
    service(NS.device, 'device_service'),
    service(NS.media, 'media_service'),
    ...(ctx.config.capabilities.hasPtz ? [service(NS.ptz, 'ptz_service')] : []),
    service(NS.events, 'event_service'),
  ]
  return envelope(`<tds:GetServicesResponse>${parts.join('')}</tds:GetServicesResponse>`)
}

function getDeviceInformation(config: OnvifServiceConfig): string {
  return envelope(`<tds:GetDeviceInformationResponse>
<tds:Manufacturer>${escXml(config.manufacturer)}</tds:Manufacturer>
<tds:Model>${escXml(config.model)}</tds:Model>
<tds:FirmwareVersion>${escXml(config.firmwareVersion)}</tds:FirmwareVersion>
<tds:SerialNumber>${escXml(config.serial)}</tds:SerialNumber>
<tds:HardwareId>${escXml(config.serial)}</tds:HardwareId>
</tds:GetDeviceInformationResponse>`)
}

function getSystemDateAndTime(): string {
  const now = new Date()
  return envelope(`<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime>
<tt:DateTimeType>NTP</tt:DateTimeType><tt:DaylightSavings>false</tt:DaylightSavings>
<tt:TimeZone><tt:TZ>UTC0</tt:TZ></tt:TimeZone>
<tt:UTCDateTime><tt:Time><tt:Hour>${now.getUTCHours()}</tt:Hour><tt:Minute>${now.getUTCMinutes()}</tt:Minute><tt:Second>${now.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${now.getUTCFullYear()}</tt:Year><tt:Month>${now.getUTCMonth() + 1}</tt:Month><tt:Day>${now.getUTCDate()}</tt:Day></tt:Date></tt:UTCDateTime>
</tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>`)
}

/** The scopes that make an NVR list this device as a video transmitter with a stable identity. */
export function scopesOf(config: OnvifServiceConfig): readonly string[] {
  return [
    'onvif://www.onvif.org/type/video_encoder',
    'onvif://www.onvif.org/type/NetworkVideoTransmitter',
    ...(config.capabilities.hasPtz ? ['onvif://www.onvif.org/type/ptz'] : []),
    'onvif://www.onvif.org/Profile/Streaming',
    `onvif://www.onvif.org/name/${encodeURIComponent(config.deviceName)}`,
    `onvif://www.onvif.org/hardware/${encodeURIComponent(config.model)}`,
  ]
}

function getScopes(config: OnvifServiceConfig): string {
  const scopes = scopesOf(config)
    .map(
      (s) =>
        `<tds:Scopes><tt:ScopeDef>Fixed</tt:ScopeDef><tt:ScopeItem>${escXml(s)}</tt:ScopeItem></tds:Scopes>`,
    )
    .join('')
  return envelope(`<tds:GetScopesResponse>${scopes}</tds:GetScopesResponse>`)
}

function getNetworkInterfaces(ctx: ServiceContext): string {
  return envelope(`<tds:GetNetworkInterfacesResponse><tds:NetworkInterfaces token="eth0">
<tt:Enabled>true</tt:Enabled>
<tt:Info><tt:Name>eth0</tt:Name><tt:HwAddress>${escXml(ctx.config.mac)}</tt:HwAddress><tt:MTU>1500</tt:MTU></tt:Info>
<tt:IPv4><tt:Enabled>true</tt:Enabled><tt:Config><tt:Manual><tt:Address>${escXml(ctx.config.advertiseHost)}</tt:Address><tt:PrefixLength>24</tt:PrefixLength></tt:Manual><tt:DHCP>false</tt:DHCP></tt:Config></tt:IPv4>
</tds:NetworkInterfaces></tds:GetNetworkInterfacesResponse>`)
}

/** Operations answered before authentication: an NVR needs them to negotiate. */
export function handleOpenDeviceOperation(op: string, ctx: ServiceContext): string | null {
  switch (op) {
    case 'GetSystemDateAndTime':
      return getSystemDateAndTime()
    case 'GetCapabilities':
      return getCapabilities(ctx)
    case 'GetServices':
      return getServices(ctx)
    case 'GetDeviceInformation':
      return getDeviceInformation(ctx.config)
    case 'GetScopes':
      return getScopes(ctx.config)
    case 'GetNetworkInterfaces':
      return getNetworkInterfaces(ctx)
    default:
      return null
  }
}
