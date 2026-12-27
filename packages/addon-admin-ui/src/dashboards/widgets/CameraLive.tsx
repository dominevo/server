/** The live view of a camera and nothing else: no detections, zones or parked objects are read. */
import {
  StreamPanel,
  useDeviceSnapshotImage,
  useDeviceWebrtc,
  useSystem,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { hubOrigin } from '../../lib/mount'
import { PlayWhenBlocked } from './PlayWhenBlocked'

const POSTER_WIDTH = 960

export function CameraLive({ deviceId }: { readonly deviceId: number }): ReactNode {
  const system = useSystem()
  const live = useDeviceWebrtc(system.trpcClient, deviceId)
  const poster = useDeviceSnapshotImage(deviceId, { width: POSTER_WIDTH })
  return (
    <PlayWhenBlocked>
      <StreamPanel
        serverUrl={hubOrigin()}
        streams={live.streams}
        pipelineMetrics={live.pipelineMetrics}
        createSession={live.createSession}
        sendAnswer={live.sendAnswer}
        handleOffer={live.handleOffer}
        getIceServers={live.getIceServers}
        addIceCandidate={live.addIceCandidate}
        getIceCandidates={live.getIceCandidates}
        closeSession={live.closeSession}
        getSessionState={live.getSessionState}
        applyDownlinkProbe={live.applyDownlinkProbe}
        {...(poster.src !== null && { posterUrl: poster.src })}
        chromeless
        className="h-full"
      />
    </PlayWhenBlocked>
  )
}
