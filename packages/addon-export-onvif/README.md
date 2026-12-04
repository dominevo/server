# ONVIF Export

Exposes Dominevo cameras to an NVR or any ONVIF client as ONVIF Profile S devices. Each exposed
camera is its own device: live streams, snapshot, PTZ (when the camera has a `ptz` provider),
motion and object events, and two-way audio (when the camera has an `intercom` provider).

## Targets

Add one export target per NVR or console (Integrations, ONVIF Export). A target holds the username
and password the NVR authenticates with (HTTP Basic, HTTP Digest and WS-Security UsernameToken are
accepted) and how its cameras are addressed.

- **Port**: every camera answers on the hub address at its own port, starting at the base port
  (default 8100). Its RTSP stream is served 1000 ports above. Add `http://<hub>:<port>/onvif/device_service`
  to the NVR, or let it find the camera through WS-Discovery.
- **Macvlan**: every camera gets its own IP and MAC (ONVIF on 8000, RTSP on 554) through a small
  proxy container (`alpine/socat`, pinned tag, pulled before it is created). This needs the Docker
  socket mounted into the Dominevo container (`/var/run/docker.sock`).

  **Limit: the hub itself must be on a macvlan network.** A macvlan child cannot reach its own
  parent host, but containers on the same Docker macvlan network reach each other, so each proxy
  joins the network the hub container is on (or the one picked in `Macvlan network`) and forwards to
  the hub's address there. When the hub is on no macvlan network the target reports
  `hub-not-on-macvlan`, serves none of its cameras and creates no container. After a proxy starts the
  hub connects to its ports (5 s bound); only a successful probe reads as ok, otherwise
  `proxy-unreachable` names the reason. Other statuses: `docker-socket-missing`, `docker-error` (the Docker API refused or failed a call; the detail names it),
  `proxy-image-pull-failed`.

Credentials are required: a target without a username and password refuses to start
(`credentials-missing`).

## Changing a target

Everything applies live. Disabling or deleting a target stops its cameras and removes their proxy
containers; editing the credentials, the addressing or the macvlan network restarts them. Editing
the **first port** moves the target's cameras to ports from the new base (their identity, MAC and
uuid, stays, so an NVR finds them again by discovery); any other edit keeps the existing ports. At
boot, proxy containers named `dominevo-onvif-*` that no camera claims are removed.

## What is offered

PTZ: continuous move, relative move, go to home, and presets (list, go to, save, remove).
Absolute move is not offered: the `ptz` capability has no absolute move. Events: motion (both the
video-source and the rule-engine topic), object detection, and detected sound (from the camera's
audio analysis). Camera audio is advertised only when the picked restream carries an audio track.

A camera keeps its port, MAC and identifier across restarts and across an unexpose, so the NVR
recognises it when it comes back. Deleting the device from Dominevo releases them.

## Audio

An NVR that asks for the ONVIF backchannel on the RTSP stream is offered a send-only G.711 track;
the audio goes to the camera's `intercom` provider and the session ends on teardown, disconnect
or after five seconds of silence. A camera with no `intercom` provider refuses the request.
