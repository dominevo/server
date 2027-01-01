# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.5] - 2027-01-01

### Changed

- Subtitle names in a converted film can carry the track's own title

## [0.1.4] - 2026-12-31

### Changed

- The converted stream carries the text subtitles of a film as selectable renditions

## [0.1.3] - 2026-12-27

### Changed

- The judgement whether detection has room for a film is shared with the live pictures; what it decides is unchanged

## [0.1.2] - 2026-12-26

### Added

- At most two films are converted at once (a setting; one person may hold both, and from three up never the last), and conversions give way when they slow the detection of the cameras down; a refused person is told which of the two it is. Needs the server, Media Library and the pipeline of the same release

## [0.1.1] - 2026-12-26

### Added

- First version: films a phone or a browser refuses for their container or their sound are repackaged while they play; the picture is copied and the file is not changed
