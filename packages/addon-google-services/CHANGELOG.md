# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.10] - 2026-12-24

### Changed

- The popup reminders of a Google event are read and written; its e-mail reminders are left as they are.
- A calendar that could not be read is reported as unread instead of empty.

## [0.1.9] - 2026-12-24

### Changed

- Google calendars can move an event to another calendar of the same account with events.move, and a definite Google refusal is answered instead of failing the call
- Moving a Google event to another source or account asks before it drops a private or confidential visibility, a free availability or an own colour; a 408 is no longer answered as a definite refusal, and the organizer refusal is told apart only on a move

## [0.1.8] - 2026-12-23

### Fixed

- The Google addon starts again when it holds calendars saved by an earlier version.

## [0.1.7] - 2026-12-23

### Changed

- A Google calendar whose account needs a new sign-in, or that Google could not answer this time, stays in the calendar list with the reason instead of disappearing

## [0.1.6] - 2026-12-20

### Changed

- Google calendars can be edited from the hub: event create, update and delete on calendars you own or can write to. Accounts connected before this must Sign out and Sign in again to grant calendar edits (Test says so)
- Google calendar writes that Google refuses now say why (sign in again, invalid event), and a calendar that is read-only because the account was connected without calendar edits is labelled on the Calendars page

## [0.1.5] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included
- Removes unused translation entries; no change in behaviour.

## [0.1.3] - 2026-11-30

### Changed

- The settings schemas carry catalog keys, so the forms show in Italian

## [0.1.2] - 2026-11-30

### Changed

- A Google account that needs a new sign-in keeps its Sign in again alert raised, also after a restart or a missed alert, instead of alerting only once

## [0.1.1] - 2026-11-28

### Changed

- Imports the Node-only helpers it uses from @dominevo/types/node; no behaviour change

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-google-services, restarting at version 0.1.0.

## [0.2.54] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.2.53] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.2.52] - 2026-11-16

### Changed

- Test on a Google calendar now runs the linked account's Calendar read and Gmail send-scope check

## [0.2.51] - 2026-11-14

### Fixed

- Testing a Google account also checks whether the Gmail send scope was granted, not only Calendar — an account connected before gmail.send was requested looked validated while email sending would still 403.

## [0.2.50] - 2026-11-13

### Changed

- Rebuilt against updated dependencies.

## [0.2.49] - 2026-11-13

### Changed

- A Google account has its own mark, so an email target badges the account instead of the Google addon's calendar icon.
- Gmail sends notification images in the same MIME body as SMTP.

## [0.2.48] - 2026-11-13

### Changed

- A Google account can be picked as the sender of an email notification, and mail goes out from exactly that account.

## [0.2.47] - 2026-11-10

### Changed

- Google accounts keep their sign-in (refresh token through the keychain, email, scopes) on the account itself; the old OAuth state is moved once at boot, with no new consent

## [0.2.46] - 2026-11-09

### Changed

- Gmail send provider drops the unused verify call

## [0.2.45] - 2026-11-09

### Fixed

- Each imported calendar names the record that owns it, so its switch is found on the Calendars page
### Changed


## [0.2.44] - 2026-11-08

### Changed

- Its integration-instances provider declares its instance kind and stamps it on every instance.

## [0.2.43] - 2026-11-07

### Changed

- The addon-level Google settings pointer form is removed; setup lives on the Brokers page

## [0.2.42] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.2.41] - 2026-11-06

### Changed

- The addon-level brokers setting and legacy single-account oauth state are removed once broker records and oauthAccounts hold them

## [0.2.40] - 2026-11-06

### Changed

- Google calendars are now their own instances under Connectivity → Calendars; the account's calendar list is migrated into them

## [0.2.39] - 2026-11-06

### Changed

- Google accounts declare the function they serve on their instance kind
- Google accounts are managed only on the instances page; the broker CRUD is gone

## [0.2.38] - 2026-11-04

### Changed

- The integration states its role (devices, services or both) to the Integrations page

## [0.2.37] - 2026-11-04

### Changed

- Google accounts are listed and edited as integration instances on the instances table, under their existing ids

## [0.2.36] - 2026-11-03

### Changed

- Each Google account now keeps its own list of calendars to import; the shared list is copied to every account on first start.

## [0.2.35] - 2026-11-02

### Changed

- Rebuilt against updated dependencies.

## [0.2.34] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.2.33] - 2026-10-27

### Changed

- Shown as "Google" (was "Google Services").

## [0.2.32] - 2026-10-27

### Added

- Google: Google Services — Google brokers (OAuth2): Calendar as calendar-source, Gmail send as smtp-provider.
- Provides the addon Google.
