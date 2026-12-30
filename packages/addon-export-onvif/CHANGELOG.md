# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.8] - 2026-12-30

### Fixed

- When a device goes back to a container, only the exposures it had taken from its child return to the child
- A change of a device's form no longer lists an ONVIF camera as a new device: it keeps its port, MAC and identifier

## [0.1.7] - 2026-12-30

### Changed

- Talking from an ONVIF client no longer ends when somebody else tries to talk through the same camera

### Fixed

- Talking over ONVIF starts over by itself when the camera no longer takes the voice
- A camera that cannot play the sound of a talker is asked again ever more rarely, up to once a minute, and the log says it once

## [0.1.6] - 2026-12-22

### Changed

- A device-export read without an instance id now answers for every enabled instance (linked if any is, distinct devices) instead of refusing with export-instance-unknown on a hub whose instance id was minted
- A merged device-export read no longer shows one instance's exposed name for a device the instances name differently

## [0.1.5] - 2026-12-19

### Changed

- ONVIF streams now identify themselves to the broker

## [0.1.4] - 2026-12-17

### Changed

- A device fold keeps its ONVIF endpoint: the endpoint moves to the surviving device with its port, MAC and serial, and its exposed name

## [0.1.3] - 2026-12-14

### Changed

- ONVIF endpoints now report which devices they refer to, ahead of a device delete

## [0.1.2] - 2026-12-05

### Fixed

- Cameras exported over ONVIF now play over RTSP, and the stream never reveals the source camera's address or credentials.

## [0.1.1] - 2026-12-05

### Added

- Initial release.

### Changed

- New ONVIF Export addon: expose cameras to an NVR as ONVIF Profile S devices with snapshot, PTZ, events, audio backchannel and optional one IP per camera (macvlan proxies join the hub's own network).
