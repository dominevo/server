/** PTZ service. Advertised, and answered, only for a camera with a `ptz` provider. */
import type { ServiceContext } from './device-service.js'
import { actionNotSupported, attrOf, envelope } from './soap.js'
import type { OnvifDeps, PtzMove } from './types.js'

function clamp(value: number): number {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
}

function num(value: string | null): number {
  return value === null ? 0 : clamp(Number(value))
}

/** The velocity of a ContinuousMove request: `<PanTilt x= y=/>` and `<Zoom x=/>`. */
export function parseVelocity(xml: string): PtzMove {
  return {
    pan: num(attrOf(xml, 'PanTilt', 'x')),
    tilt: num(attrOf(xml, 'PanTilt', 'y')),
    zoom: num(attrOf(xml, 'Zoom', 'x')),
  }
}

const NODE = `<tptz:PTZNode token="ptz_node_0" FixedHomePosition="false"><tt:Name>PTZNode_0</tt:Name><tt:SupportedPTZSpaces><tt:ContinuousPanTiltVelocitySpace><tt:URI>http://www.onvif.org/ver10/tptz/PanTiltSpaces/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange><tt:YRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:YRange></tt:ContinuousPanTiltVelocitySpace><tt:ContinuousZoomVelocitySpace><tt:URI>http://www.onvif.org/ver10/tptz/ZoomSpaces/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange></tt:ContinuousZoomVelocitySpace></tt:SupportedPTZSpaces><tt:MaximumNumberOfPresets>0</tt:MaximumNumberOfPresets><tt:HomeSupported>false</tt:HomeSupported></tptz:PTZNode>`

const CONFIGURATION = `<tptz:PTZConfiguration token="ptz_config_0"><tt:Name>PTZ_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:NodeToken>ptz_node_0</tt:NodeToken><tt:DefaultPTZTimeout>PT10S</tt:DefaultPTZTimeout></tptz:PTZConfiguration>`

export async function handlePtzOperation(
  op: string,
  ctx: ServiceContext,
  deps: OnvifDeps,
  body: string,
): Promise<string | null> {
  const ptz = deps.ptz
  if (ptz === null || !ctx.config.capabilities.hasPtz) return actionNotSupported()
  switch (op) {
    case 'GetNodes':
      return envelope(`<tptz:GetNodesResponse>${NODE}</tptz:GetNodesResponse>`)
    case 'GetNode':
      return envelope(`<tptz:GetNodeResponse>${NODE}</tptz:GetNodeResponse>`)
    case 'GetConfigurations':
      return envelope(
        `<tptz:GetConfigurationsResponse>${CONFIGURATION}</tptz:GetConfigurationsResponse>`,
      )
    case 'GetConfiguration':
      return envelope(
        `<tptz:GetConfigurationResponse>${CONFIGURATION}</tptz:GetConfigurationResponse>`,
      )
    case 'ContinuousMove':
      await ptz.continuousMove(parseVelocity(body))
      return envelope('<tptz:ContinuousMoveResponse/>')
    case 'Stop':
      await ptz.stop()
      return envelope('<tptz:StopResponse/>')
    case 'GetPresets':
      return envelope('<tptz:GetPresetsResponse/>')
    case 'GetStatus':
      return envelope(
        `<tptz:GetStatusResponse><tptz:PTZStatus><tt:MoveStatus><tt:PanTilt>IDLE</tt:PanTilt><tt:Zoom>IDLE</tt:Zoom></tt:MoveStatus><tt:UtcTime>${new Date().toISOString()}</tt:UtcTime></tptz:PTZStatus></tptz:GetStatusResponse>`,
      )
    default:
      return actionNotSupported()
  }
}
