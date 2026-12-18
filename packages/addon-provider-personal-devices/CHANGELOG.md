# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.31] - 2026-12-18

### Changed

- The app target id helpers now live in @dominevo/types, no behaviour change

## [0.1.30] - 2026-12-18

### Changed

- A notification now carries its camera's linked devices (controls) for 24 hours, independent of the live view; a rule can switch it off with the new Linked devices option (on by default).

## [0.1.29] - 2026-12-18

### Changed

- Notification groups that contain an app member now carry their colour and image to the app

## [0.1.28] - 2026-12-17

### Changed

- A push about a device now carries its numeric id (deviceId), so the app can open that camera or device directly

### Changed

- The Dominevo app target kind id now comes from the shared types

## [0.1.27] - 2026-12-17

### Changed

- A phone can report a whole trail of location fixes in one report, and the device history records each fix at the time it was taken
- A group's push image is read from the artifact store (artifact: reference); the old asset reference only for legacy images

## [0.1.26] - 2026-12-17

### Changed

- App pushes carry the media kinds with their sizes, when the push was sent, how long it stays relevant, its kind and whether a sleeping camera would wake on a Live tap; the media list is the last thing a trimmed push gives up.

## [0.1.25] - 2026-12-17

### Changed

- Pair an Apple Watch or other watch from a phone with a five-minute one-shot code; the watch holds its own credential, refreshes it and reports battery.

## [0.1.24] - 2026-12-16

### Changed

- The app learns the hub's public address for notification media at registration, so pictures load on the lock screen away from an https connection

## [0.1.23] - 2026-12-16

### Changed

- A phone can now mute a notification group or a category on its own: the mute is per phone, and a muted phone is skipped while the group's other members still get the message
- A per-user mute of a kind of notification no longer applies: mutes are now per phone, so each phone re-sets them from the app's group mute screen once it ships

## [0.1.22] - 2026-12-16

### Changed

- An app notification's full content, its media and its rule buttons are now opened with the phone's own device credential by id and code, instead of signed links
- A phone notification from a delivery group with no icon no longer shows a house as the sender; it shows the app icon

## [0.1.21] - 2026-12-16

### Changed

- A push over the size budget now drops media before the Delete button and logs which shrink step it used and what it dropped
- A push sent to a phone, or to an audience, now shows the image set on its category bucket instead of the glyph

## [0.1.20] - 2026-12-16

### Changed

- The phone app can ask for a fresh extension credential when its slot is empty or the credential was refused as expired or rotated, so its notification extension recovers on its own.

## [0.1.19] - 2026-12-16

### Changed

- Every app registration logs whether it refreshed or created the phone and the app version change
- registerPush now returns the device credential for the phone's native extensions; it is revoked on unregister and removal

## [0.1.18] - 2026-12-15

### Changed

- A live view sent through a notification group is minted per member for that member's owner; an app member shows the group's name, icon and colour as the sender
- A notification bucket or group can carry a PNG image (at most 512 KB) in place of its icon: the push says asset:<hash>, and signed-in users fetch it from /addon/provider-personal-devices/bucket-asset/<hash>. An image nothing references any more is deleted.

## [0.1.17] - 2026-12-15

### Changed

- App push notifications can carry compact typed Snooze actions (one signed token per notification) instead of a signed link per button; phones that cannot answer them keep the link buttons.
- App pushes with typed actions now include a Delete action, dropped first when the push is tight, and typed actions need an app at least 0.1.105.
- App push action tokens now reject non-canonical numbers in their device and expiry fields.

## [0.1.16] - 2026-12-15

### Changed

- The Dominevo app now receives every action button the rule builds
- A push too big for the relay now carries a one-shot link the phone uses to fetch the full notification (media and buttons), instead of dropping them; needs the public endpoint set on the Network page

## [0.1.15] - 2026-12-15

### Changed

- A notification sent straight to a phone is filed under its category face: Admin with a gear for system, Home for device events and device facts, Detections and Alarm; Home and Detections show no icon; a person can rename each in the app

## [0.1.14] - 2026-12-15

### Changed

- Phone pushes now expire (alarm 30 min, motion 5 min, doorbell 2 min), collapse per rule and camera, and thread per camera, so a phone that was offline no longer wakes to a flood of old alerts

## [0.1.13] - 2026-12-15

### Changed
- Muting a notification bucket can now last until a chosen time; an elapsed mute stops silencing the bucket without any change on your side


## [0.1.12] - 2026-12-14

### Changed

- The self-test push can be sent as a chosen notification bucket (its avatar and name as you see them); a bucket you cannot see is refused
- A phone can ring itself as a test doorbell call: choose camera, delay, ring time and a simulated end

## [0.1.11] - 2026-12-14

### Changed

- Notification buckets can now be created, edited and deleted from Add target (icon and colour), with the same limits as before.
- The Dominevo app and notification bucket targets show the Dominevo logo in the targets list.
- Phone targets and system notification buckets no longer offer Delete (and phone targets no Edit) in the targets list.

## [0.1.10] - 2026-12-14

### Changed

- A viewer test push that asks for the live view now carries a live view link, like a rule notification
- App pushes take their sender, icon and thread from the notification category; a personal group's name shows as the subtitle

## [0.1.9] - 2026-12-13

### Added

- Notification buckets: a shared target that pushes to every recipient's phones, honouring each person's mute, with a message API for outside systems
- Notification buckets: grants and the everyone grant are restricted, names and counts are bounded, disabled users and phoneless users are skipped and logged, each post is recorded with per-recipient outcomes, per-sender rate limit

## [0.1.8] - 2026-12-13

### Added

- App notifications carry up to 8 attachments including the event audio from app 0.1.83; older apps keep 4 without audio

### Changed

## [0.1.7] - 2026-12-12

### Changed

- App notifications carry every event media (still, GIF, clip, other cameras), not just one image

## [0.1.6] - 2026-12-11

### Changed

- The Dominevo app push carries a LIVE_GRANT link, kept when the media is shed under size pressure

## [0.1.5] - 2026-12-11

### Added

- The phone test push can carry an image, a gif or a video of a chosen camera, and says per kind why one was left out

### Changed

- Every phone registered for push is now a Dominevo app notification target, so a notification rule can send to it
- The personal-devices integration is listed as a device integration again now that it also offers notification targets.

## [0.1.4] - 2026-12-11

### Added

- The push can carry a live page as LIVE:<https url>; for now only an admin test push to one phone (sendTestPush) sends it, real notifications do not yet
- A signed-in user can send a test notification to their own phone (sendSelfTestPush): owner only, at most 3 in a row then one every 10 s

### Changed

- Pushes name the key they were sealed for, so a phone with one key per server decrypts each one
- A doorbell press can ring the phone as a system call: a per-doorbell list of users and devices, each set to Call, Notification or Both; one call per camera, cancelled on the other phones when answered, and a missed-call notification after 30 s.
- Doorbell call: a busy relay on a second press no longer drops a phone that is already ringing; a press while a call rings also rings the phones added to the list since; stopping the addon cancels a ringing call; the notification texts follow the server language
- A dead VoIP token reported by the relay now only stops doorbell calls to that phone; its notifications keep working, and a relay with no call token for a phone is logged as a per-phone drop.

## [0.1.3] - 2026-12-08

### Added

- Personal devices can register for push through the relay: the hub keeps the send credential in the keychain, seals each notification for the phone and revokes the relay device when the phone is removed

## [0.1.2] - 2026-12-08

### Changed

- Internal: the hub can now seal a push for a phone with the phone's own public key (not used yet).

## [0.1.1] - 2026-12-08

### Changed

- New addon: phones, tablets, e-readers and watches registered by the app appear as personal devices owned by their user, reporting position, battery and network.
