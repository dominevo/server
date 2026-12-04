/** Media service: profiles, stream and snapshot URIs, audio configuration. */
import type { ServiceContext } from './device-service.js'
import { envelope, escXml, fault, valueOf } from './soap.js'
import type { OnvifStream } from './types.js'

const PTZ_CONFIG = `<tt:PTZConfiguration token="ptz_config_0"><tt:Name>PTZ_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:NodeToken>ptz_node_0</tt:NodeToken><tt:DefaultContinuousPanTiltVelocitySpace>http://www.onvif.org/ver10/tptz/PanTiltSpaces/VelocityGenericSpace</tt:DefaultContinuousPanTiltVelocitySpace><tt:DefaultContinuousZoomVelocitySpace>http://www.onvif.org/ver10/tptz/ZoomSpaces/VelocityGenericSpace</tt:DefaultContinuousZoomVelocitySpace><tt:DefaultPTZTimeout>PT10S</tt:DefaultPTZTimeout></tt:PTZConfiguration>`

function audioParts(ctx: ServiceContext): string {
  const { hasAudio, hasBackchannel } = ctx.config.capabilities
  const source = hasAudio
    ? `<tt:AudioSourceConfiguration token="asrc_0"><tt:Name>AudioSource_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:SourceToken>audio_src_0</tt:SourceToken></tt:AudioSourceConfiguration><tt:AudioEncoderConfiguration token="aenc_0"><tt:Name>AudioEncoder_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:Encoding>G711</tt:Encoding><tt:Bitrate>64</tt:Bitrate><tt:SampleRate>8</tt:SampleRate></tt:AudioEncoderConfiguration>`
    : ''
  const output = hasBackchannel
    ? `<tt:AudioOutputConfiguration token="aout_0"><tt:Name>AudioOutput_0</tt:Name><tt:UseCount>1</tt:UseCount><tt:OutputToken>audio_out_0</tt:OutputToken><tt:SendPrimacy>www.onvif.org/ver20/HalfDuplex/Auto</tt:SendPrimacy><tt:OutputLevel>100</tt:OutputLevel></tt:AudioOutputConfiguration><tt:AudioDecoderConfiguration token="adec_0"><tt:Name>AudioDecoder_0</tt:Name><tt:UseCount>1</tt:UseCount></tt:AudioDecoderConfiguration>`
    : ''
  return source + output
}

function profileXml(stream: OnvifStream, idx: number, ctx: ServiceContext): string {
  const ptz = ctx.config.capabilities.hasPtz ? PTZ_CONFIG : ''
  return `<trt:Profiles token="${escXml(stream.name)}" fixed="true"><tt:Name>${escXml(stream.name)}</tt:Name>
<tt:VideoSourceConfiguration token="vsrc_${idx}"><tt:Name>VideoSource_${idx}</tt:Name><tt:UseCount>1</tt:UseCount><tt:SourceToken>video_src_${idx}</tt:SourceToken><tt:Bounds x="0" y="0" width="${stream.width}" height="${stream.height}"/></tt:VideoSourceConfiguration>
<tt:VideoEncoderConfiguration token="venc_${idx}"><tt:Name>${escXml(stream.name)}</tt:Name><tt:UseCount>1</tt:UseCount><tt:Encoding>${stream.videoCodec}</tt:Encoding><tt:Resolution><tt:Width>${stream.width}</tt:Width><tt:Height>${stream.height}</tt:Height></tt:Resolution><tt:RateControl><tt:FrameRateLimit>${stream.fps}</tt:FrameRateLimit><tt:BitrateLimit>4096</tt:BitrateLimit></tt:RateControl></tt:VideoEncoderConfiguration>${audioParts(ctx)}${ptz}
</trt:Profiles>`
}

const mediaUri = (uri: string, tag: string): string =>
  envelope(
    `<trt:${tag}><trt:MediaUri><tt:Uri>${escXml(uri)}</tt:Uri><tt:InvalidAfterConnect>false</tt:InvalidAfterConnect><tt:InvalidAfterReboot>false</tt:InvalidAfterReboot><tt:Timeout>PT60S</tt:Timeout></trt:MediaUri></trt:${tag}>`,
  )

export function handleMediaOperation(op: string, ctx: ServiceContext, body: string): string | null {
  const { streams, capabilities: caps } = ctx.config
  switch (op) {
    case 'GetProfiles':
      return envelope(
        `<trt:GetProfilesResponse>${streams.map((s, i) => profileXml(s, i, ctx)).join('')}</trt:GetProfilesResponse>`,
      )
    case 'GetProfile': {
      const token = valueOf(body, 'ProfileToken')
      const idx = streams.findIndex((s) => s.name === token)
      const stream = streams[idx]
      if (stream === undefined)
        return fault('Sender', 'ter:NoProfile', `Profile ${token} not found`)
      return envelope(
        `<trt:GetProfileResponse>${profileXml(stream, idx, ctx).replace(/trt:Profiles/g, 'trt:Profile')}</trt:GetProfileResponse>`,
      )
    }
    case 'GetStreamUri': {
      const token = valueOf(body, 'ProfileToken')
      const stream = streams.find((s) => s.name === token)
      if (stream === undefined)
        return fault('Sender', 'ter:NoProfile', `Profile ${token} not found`)
      return mediaUri(stream.rtspUrl, 'GetStreamUriResponse')
    }
    case 'GetSnapshotUri':
      return mediaUri(`${ctx.base.replace(/\/onvif$/, '')}/snapshot.jpg`, 'GetSnapshotUriResponse')
    case 'GetVideoSources':
      return envelope(
        `<trt:GetVideoSourcesResponse>${streams
          .map(
            (s, i) =>
              `<trt:VideoSources token="video_src_${i}"><tt:Framerate>${s.fps}</tt:Framerate><tt:Resolution><tt:Width>${s.width}</tt:Width><tt:Height>${s.height}</tt:Height></tt:Resolution></trt:VideoSources>`,
          )
          .join('')}</trt:GetVideoSourcesResponse>`,
      )
    case 'GetVideoSourceConfigurations':
      return envelope(
        `<trt:GetVideoSourceConfigurationsResponse>${streams
          .map(
            (s, i) =>
              `<trt:Configurations token="vsrc_${i}"><tt:Name>VideoSource_${i}</tt:Name><tt:UseCount>1</tt:UseCount><tt:SourceToken>video_src_${i}</tt:SourceToken><tt:Bounds x="0" y="0" width="${s.width}" height="${s.height}"/></trt:Configurations>`,
          )
          .join('')}</trt:GetVideoSourceConfigurationsResponse>`,
      )
    case 'GetVideoEncoderConfigurations':
      return envelope(
        `<trt:GetVideoEncoderConfigurationsResponse>${streams
          .map(
            (s, i) =>
              `<trt:Configurations token="venc_${i}"><tt:Name>${escXml(s.name)}</tt:Name><tt:UseCount>1</tt:UseCount><tt:Encoding>${s.videoCodec}</tt:Encoding><tt:Resolution><tt:Width>${s.width}</tt:Width><tt:Height>${s.height}</tt:Height></tt:Resolution></trt:Configurations>`,
          )
          .join('')}</trt:GetVideoEncoderConfigurationsResponse>`,
      )
    case 'GetAudioSources':
      return envelope(
        caps.hasAudio
          ? `<trt:GetAudioSourcesResponse><trt:AudioSources token="audio_src_0"><tt:Channels>1</tt:Channels></trt:AudioSources></trt:GetAudioSourcesResponse>`
          : `<trt:GetAudioSourcesResponse/>`,
      )
    case 'GetAudioOutputs':
      return envelope(
        caps.hasBackchannel
          ? `<trt:GetAudioOutputsResponse><trt:AudioOutputs token="audio_out_0"/></trt:GetAudioOutputsResponse>`
          : `<trt:GetAudioOutputsResponse/>`,
      )
    case 'GetAudioSourceConfigurations':
    case 'GetAudioEncoderConfigurations':
    case 'GetAudioOutputConfigurations':
    case 'GetAudioDecoderConfigurations':
      return envelope(`<trt:${op}Response/>`)
    default:
      return null
  }
}
