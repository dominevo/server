/** PTZ service. Advertised, and answered, only for a camera with a `ptz` provider. */
import type { ServiceContext } from './device-service.js'
import { actionNotSupported, attrOf, envelope, escXml, valueOf } from './soap.js'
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

const NODE = `<tptz:PTZNode token="ptz_node_0" FixedHomePosition="false"><tt:Name>PTZNode_0</tt:Name><tt:SupportedPTZSpaces><tt:ContinuousPanTiltVelocitySpace><tt:URI>http://www.onvif.org/ver10/tptz/PanTiltSpaces/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange><tt:YRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:YRange></tt:ContinuousPanTiltVelocitySpace><tt:ContinuousZoomVelocitySpace><tt:URI>http://www.onvif.org/ver10/tptz/ZoomSpaces/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange></tt:ContinuousZoomVelocitySpace><tt:RelativePanTiltTranslationSpace><tt:URI>http://www.onvif.org/ver10/tptz/PanTiltSpaces/TranslationGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange><tt:YRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:YRange></tt:RelativePanTiltTranslationSpace><tt:RelativeZoomTranslationSpace><tt:URI>http://www.onvif.org/ver10/tptz/ZoomSpaces/TranslationGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange></tt:RelativeZoomTranslationSpace></tt:SupportedPTZSpaces><tt:MaximumNumberOfPresets>32</tt:MaximumNumberOfPresets><tt:HomeSupported>true</tt:HomeSupported></tptz:PTZNode>`

const CONFIGURATION = `<tptz:PTZConfiguration token="ptz_config_0"><tt:Name>PTZ_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:NodeToken>ptz_node_0</tt:NodeToken><tt:DefaultPTZTimeout>PT10S</tt:DefaultPTZTimeout></tptz:PTZConfiguration>`

/** The lowest unused positive integer, as a preset token. */
function nextToken(presets: readonly { readonly token: string }[]): string {
  const used = new Set(presets.map((p) => p.token))
  let n = 1
  while (used.has(String(n))) n += 1
  return String(n)
}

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
    case 'RelativeMove':
      await ptz.relativeMove(parseVelocity(body))
      return envelope('<tptz:RelativeMoveResponse/>')
    case 'GotoHomePosition':
      await ptz.goHome()
      return envelope('<tptz:GotoHomePositionResponse/>')
    case 'GetPresets': {
      const presets = await ptz.presets()
      const items = presets
        .map(
          (p) =>
            `<tptz:Preset token="${escXml(p.token)}"><tt:Name>${escXml(p.name)}</tt:Name></tptz:Preset>`,
        )
        .join('')
      return envelope(`<tptz:GetPresetsResponse>${items}</tptz:GetPresetsResponse>`)
    }
    case 'GotoPreset': {
      const token = valueOf(body, 'PresetToken')
      if (token === null) return actionNotSupported()
      await ptz.gotoPreset(token)
      return envelope('<tptz:GotoPresetResponse/>')
    }
    case 'SetPreset': {
      const name = valueOf(body, 'PresetName') ?? ''
      const given = valueOf(body, 'PresetToken')
      const token = given ?? nextToken(await ptz.presets())
      const saved = await ptz.savePreset(token, name === '' ? `Preset ${token}` : name)
      return envelope(
        `<tptz:SetPresetResponse><tptz:PresetToken>${escXml(saved)}</tptz:PresetToken></tptz:SetPresetResponse>`,
      )
    }
    case 'RemovePreset': {
      const token = valueOf(body, 'PresetToken')
      if (token === null) return actionNotSupported()
      await ptz.removePreset(token)
      return envelope('<tptz:RemovePresetResponse/>')
    }
    case 'GetStatus':
      return envelope(
        `<tptz:GetStatusResponse><tptz:PTZStatus><tt:MoveStatus><tt:PanTilt>IDLE</tt:PanTilt><tt:Zoom>IDLE</tt:Zoom></tt:MoveStatus><tt:UtcTime>${new Date().toISOString()}</tt:UtcTime></tptz:PTZStatus></tptz:GetStatusResponse>`,
      )
    default:
      return actionNotSupported()
  }
}
