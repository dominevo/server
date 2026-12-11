# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.3] - 2026-12-11

### Changed

- Net tools appears again as an app in the viewer shell (its app list failed to load).

## [0.1.2] - 2026-12-11

### Changed

- Net tools is now a native app in the viewer drawer: hosts, files, and keys (admin) on the Shell sections, with host-key trust, sign-ins, and browse/rename/delete; downloads and uploads on the web build.

## [0.1.1] - 2026-12-11

### Added

- Net tools: a registry of network hosts with saved sign-ins, a check of what a host offers, SSH host keys confirmed once and then pinned, and read-only SFTP browsing through a share

### Changed

- Network files can be renamed, moved inside a share, deleted, downloaded and uploaded; a host key is confirmed per port
- Net tools page in the admin UI: hosts, add host with a port check, host key confirm and changed-key stop, SFTP files (browse, download, upload, rename, move, delete), vault of known hosts and sign-ins
- A failed or abandoned upload removes its partial file and releases the connection; downloads stream to disk through the browser
