# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.9] - 2027-01-01

### Changed

- A cast receiver that stays away is logged and marked off once, not every minute, and its return is logged

## [0.1.8] - 2026-12-26

### Changed

- A TV seen at another address is connected there first and only then leaves the old connection, so it is not shown offline, and it is no longer mixed up with a TV that took its old address

## [0.1.7] - 2026-12-25

### Changed

- All cast devices belong to one integration, so deleting it removes them

## [0.1.6] - 2026-12-25

### Added

- A found receiver says its model and whether it has a screen

## [0.1.5] - 2026-12-25

### Changed

- The state of a TV no longer carries the signed address of the video it plays, which let anybody who sees the TV open it

## [0.1.4] - 2026-12-18

### Changed

- A media player has one set of sources: each is a channel, an app or an input; how it is reached stays inside the remote, and old-shape stored sources are listed as refused until re-entered

## [0.1.3] - 2026-12-18

### Changed

- The app a cast target is showing is now logged at info level when it changes, so a busy refusal can be traced to the app holding the screen.

## [0.1.2] - 2026-12-18

### Fixed

- A Chromecast showing its idle screen is free: casting to it no longer fails as busy.

## [0.1.1] - 2026-12-17

### Changed

- New addon: finds cast receivers on the network and adopts each as a media player
- Cast receivers: the sender-side protocol client (connection, heartbeat, launch, load with subtitles, playback control)
