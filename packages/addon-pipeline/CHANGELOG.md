# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The live protocol's welcome no longer names values and auto-hold, which this version does not serve yet
- Live protocol: a stream that asks for values is told which kinds it is given and which not, judged by what the hub stamped on the connection (nothing is sent yet)
- A live stream that asks for boxes, motion or the sound level and may read them is now sent them beside its pictures, at most four times a second and never ahead of a picture or sound
- Live protocol: a page that writes a live stream to a file can hold automatic quality where it stands for up to ten minutes, and values switched on while a recording is shown are kept for when live pictures return

## [0.1.60] - 2027-01-01

### Changed

- The live protocol test moves the sound to its own connection, and gives it back, by the rules a page runs
- Live view over the data channel (plain http at home): a lost packet no longer freezes picture and sound for a full second, the sender now retries after 400 ms

## [0.1.59] - 2027-01-01

### Fixed

- Recorder: the hour ledger is read at start in larger pages, a few round trips to the store instead of one per thousand hours

## [0.1.58] - 2027-01-01

### Changed

- Live protocol: a connection a page makes for sound alone has places of its own and never takes the place of one with pictures; its sound takes no second place of a camera and is not counted as a second viewer; live picture streams say where sound is placed on them
- An administrator can list the live-protocol connections of a hub (what runs, codec and size, lateness, standstills, why each ended) and run a bounded test of one camera that takes no viewer's place, never talks and never wakes a sleeping camera.

## [0.1.57] - 2027-01-01

### Changed

- Recorder: the hour ledger is read whole at start, in pages, so old closed hours are known from the first second instead of being listed from disk and adopted again after every start; a load that could not read everything says so and is not treated as complete.
- WebRTC runs on werift 0.29.5: live view, playback, talk and the media data channel; the packets kept for a repeat request stay at 4096, and a viewer that is not the one of the session description is still refused
- A live view starts only with the peer its description names.
- Talking through a camera over WebRTC is heard also when the app is the one that proposes the connection
- Live view on a line that loses packets: a repeated packet is no longer taken for a longer path, so less waits ahead of the sound and the pictures (sound lateness at 5 % loss down by about a third)

## [0.1.56] - 2027-01-01

### Changed

- The measuring core for tests of the live protocol: one real stream followed from both ends, on a line that is made bad for that stream alone.

## [0.1.55] - 2027-01-01

### Changed

- Recorder and decoder log lines that repeated without change are said once: a camera planned for another location, an SDP parameter-set parse that fails on every dial, and adopted hours (one warning per camera and pass with the totals)

## [0.1.54] - 2026-12-31

### Changed

- The hub log says how far detection results stand behind the live picture of a camera somebody watches on the hub's live protocol (`media stream value offset`, per camera and node).

## [0.1.53] - 2026-12-31

### Changed

- Live video over a secure WebSocket is always available: the setting that switched it on is gone, and the app's choice decides. The hub also tells an app which protocol suits this setup: WebRTC if a TURN server is configured, its own live protocol if none is.
- Live video over one connection (off by default): the sound no longer drops out for a few seconds when the picture moves to a better quality, and automatic quality no longer changes it while a recording is being dragged
- Video over one connection: every new run of a stream carries its decoder configuration again, so a player that dropped a replaced run can still decode.
- A drag where the small quality has no footage goes on in the quality that was on screen when it began, or a lighter one. A heavier one only when the last measurement of the connection has room for it, else the picture is held. It returns to the small one at the next position that has it.
- A drag or a release on older footage no longer finds nothing in a quality that was still being listed from disk.
- Opening a recording asks the device about a codec it was not asked about, instead of saying that the recording cannot be played.
- Automatic quality stays where it is when the next keyframe of a better one would hold the picture up for more than 1.5 s on this link; the link is then measured for what that keyframe needs.

## [0.1.52] - 2026-12-30

### Changed

- A picture cut from the live stream for an event is refused when the camera has sent nothing for more than two seconds, instead of showing an old image as the moment of the event
- Listen and talk to a camera without loading its pictures; the talk session can be sent in a header instead of the address

## [0.1.51] - 2026-12-30

### Changed

- Live video over one connection (off by default): a jump in a clip that the camera delivers slowly opens it at that position instead of waiting, also backwards and after the end, where the camera can do it
- Live video over one connection (off by default): a clip says which speeds and jumps it allows, and a speed over what the camera can deliver plays at the fastest one instead of stopping again and again
- Live video over one connection (off by default): a clip whose video format has to be checked first is no longer opened twice on the camera, and going on after a pause at a high speed no longer loses pictures
- Live video over one connection (off by default): a jump in a clip that finds the camera busy no longer closes the clip

## [0.1.50] - 2026-12-30

### Changed

- Live video over one connection (off by default) plays the clips that a camera or a home hub keeps, with pause, speed, forward jumps and sound
- Recordings and clips: a play pressed right after a frame step always plays, and a play or speed that fails is reported as what was pressed
- Recordings: a speed or drag that is not possible no longer shows a playing recording as paused; clips keep their sound after a short jump back, and a long clip survives a pause
- Recordings: a camera that was opened before its first segment shows its footage without a restart of the recorder
- Recordings over one connection (off by default): automatic quality goes up as soon as the link has proved it, and down when the link falls behind, instead of staying on the smallest quality; several streams share the link without crowding each other out
- Recordings over one connection (off by default): a play and a jump sent together start the picture once, not twice
- Talking through a camera: right after somebody else stops, the camera is reported busy for a second and not for up to ten minutes

## [0.1.49] - 2026-12-30

### Added

- Live video over one connection (off by default) can talk through a camera, also from the live view inside a notification; one person talks at a time

### Changed

- Two-way audio over WebRTC and from a watch waits while somebody else talks through the same camera
- Talking to a camera: a second login of the same person gets busy, and a talk that is over answers session-gone instead of opening a new one

### Fixed

- Whether a camera's speaker is free is answered by the camera's integration when a talk starts
- Talking over WebRTC starts over by itself when the camera no longer takes the voice
- A watch that talks to a camera which no longer takes the voice is told that the talk is over
- A camera that cannot play the sound of a talker is asked again ever more rarely, up to once a minute, and the log says it once

## [0.1.48] - 2026-12-30

### Changed

- Recordings on the live protocol: seek, scrub, step, speeds and the way back to live on one stream
- Sound on the live protocol, for live pictures and for recordings at normal speed
- A recording on the live protocol goes on when a better quality cannot be read, and gives its memory back on the way to live
- One live connection may show 16 cameras by default instead of 4
- A page that was killed no longer keeps the next one waiting as busy when the person has no connection left
- Live video over one connection (off by default) shows recordings too: it can start at a moment in the past, go from live to a recording and back, be dragged along the timeline, paused, stepped and played at another speed
- Live view over the hub's own protocol can carry the camera's sound, and a camera that lives on another node now has sound there and in the WebRTC view.

## [0.1.47] - 2026-12-29

### Changed

- A detection or audio model is downloaded only when the disk has room for it; without room for an update, the model already on the node stays in use.
- A classifier or audio model without its labels is not run; it is fetched as soon as there is room
- Detection starts with little space even when the node's default detector is missing, if another object detector is on the disk

## [0.1.46] - 2026-12-29

### Added

- Live video over one connection (off by default) offers Automatic quality: it starts on the lowest quality, goes up only when the connection has proved it can carry more, and goes down when it cannot keep up, without a black picture

## [0.1.45] - 2026-12-28

### Changed

- Live view over WebRTC: the hub checks the certificate of the client that opened the view before video, talk or commands flow

## [0.1.44] - 2026-12-28

### Changed

- While detection loses frames, a live conversion that starts now begins reduced within seconds; before, short slow stretches were missed. Slower detection that loses nothing no longer reduces it, and it lasts five minutes at most
- A sensor recording recovered after a missed event starts now when the time of the change is unknown
- Live video over one connection (off by default) also works on plain http addresses at home and on the mesh network, over an encrypted data channel of its own

## [0.1.43] - 2026-12-27

### Added

- Live video over a secure WebSocket (off by default) also shows cameras whose format the device cannot play: converted, with a lighter stream of the camera until the conversion is there

### Changed

- While detection is slower than normal, a live conversion that starts now begins with a smaller picture and changes to the full one by itself; nobody is refused

## [0.1.42] - 2026-12-27

### Added

- New, off by default: live video over a secure WebSocket, one connection per person with many cameras on it. The switch and its limits are in the Stream Broker settings. Update the server first.

### Fixed

- A clip played over WebRTC on a camera of another node goes on when the last live viewer of that camera leaves, and a view that fails to open no longer ends the others.
- A camera of another node that is switched off or removed ends its open live views and is not dialled again.
- Settings the detection pipeline keeps for itself are no longer listed as stale.

## [0.1.41] - 2026-12-27

### Added

- The recorder tells the state of every recorded camera and how far back its footage goes in one read, for the recordings widget (planning#1667)

## [0.1.40] - 2026-12-27

### Changed

- Groundwork for the new player protocol: several live streams on one connection, where a slow stream drops only its own pictures. No view uses it yet.

## [0.1.39] - 2026-12-26

### Added

- Each camera's metrics count the inferences answered, their time, and those never answered, so slow detection can be told from more cameras

### Changed

- A camera relayed from another node starts from the picture that node already holds, instead of waiting for the camera's next keyframe. Update the nodes that own cameras first, or all nodes together: until its owner node is updated, a relayed camera has no picture on an updated node.

## [0.1.38] - 2026-12-26

### Changed

- An export belongs to the person who asked for it: administrators see every export, everybody else their own while they may view its camera.
- Recorded footage and stills ask for the camera's access. Update the server first.
- Exports and recorded playback on a live session follow the cameras the caller may view.

## [0.1.37] - 2026-12-26

### Changed

- Every live viewer: a lost video packet is sent again at most four times, and not more often than every 90 ms

### Fixed

- An Echo live view that starts losing packets no longer freezes under its own re-sent video: re-sends are limited and keyframes are spread over time
- A live view the hub re-encodes no longer receives the camera's original stream after a picture loss: it gets the re-encoded keyframe

## [0.1.36] - 2026-12-25

### Changed

- Its widgets have Italian names and descriptions
- A dashboard offers only cameras for its widgets

## [0.1.35] - 2026-12-25

### Changed

- After a restart the recorder says when it cannot tell how old a recording stall is, so it is not announced twice (#1580)

## [0.1.34] - 2026-12-24

### Changed

- A slow client of a camera's restream now loses whole pictures instead of being cut in the middle of one, and restarts on a picture it can decode; the drop line names the client
- After a GPU error the video decoder starts again on a new GPU session, up to three times, and then reports the node as failing to decode, instead of going on with the broken one; missing and corrupt pictures are counted in the decode metrics line
- Detection models compile on one thread on Intel GPUs, to leave the GPU to video decoding: the first load of each model is slower
- 10-bit HEVC cameras are now scaled on the GPU instead of being downloaded whole, and the 'detection first frame' log line says which hardware decodes the camera (or 'software') and where the picture is scaled

## [0.1.33] - 2026-12-24

### Changed

- The decode memory budget a node derives for itself now follows the container memory limit when one is set (the smaller of the machine's memory and the limit), so a limited container no longer admits decode workers for memory it cannot use. A budget set by the operator still wins. The 'node decode limits in force' log line names the machine total, the limit and which one decided.

## [0.1.32] - 2026-12-24

### Changed

- Per-face diagnostics (below the embedding score floor, accepted face) are debug, and a stream whose SDP parameter sets do not parse is warned once per episode instead of once per dial.
- A detail crop whose decode worker has already stopped is retired at the first ask instead of being re-asked every tick, and a crop miss with a live worker now says how the frame was released.
- The pipeline runner serves the model-load verdicts the node saved (getAcceleratorVerdicts): per model and device, crashes, last time and runtime.
- A stream list that omits codec, resolution or fps no longer erases what the broker already knows, so profile slots stop swapping and detection stops restarting
- A re-publish of the same stream source that omits codec, resolution and fps no longer erases what the broker already knows (a publish that states any of them, or a changed url, is taken as stated), so profile slots stop swapping and detection stops restarting
- The LL-HLS session plane now accepts a notification's live-view token for its own camera (it was refused as an unaccepted share token)
- Saving a recording schedule with an Events band that has no trigger is refused with a plain message; a camera already saved that way can still be switched off or edited elsewhere

## [0.1.31] - 2026-12-21

### Changed

- The runner journals how each session's cold start ended on its load report, so the orchestrator can spot a node whose decode produces no frames

## [0.1.30] - 2026-12-20

### Changed

- Alexa sessions log per-keyframe send stats, NACK/PLI/FIR/receiver-report timelines and the remote rtcp-fb lines (diagnostics only)
- Live WebRTC sessions log the first video RTP packet and the audio track state with the time since session start, without debug mode
- A WebRTC session whose client decodes a lower H.264 level than the source now logs the declared level next to the level in the stream's own SPS, with a mismatch flag
- Live video as low-latency HLS: the broker can now remux a camera by copy into partial segments (groundwork, not yet reachable from a viewer)
- LL-HLS live transport: gated live-hls session plane and public live-hls-media plane (token dies with the session, blocking playlist reload, drain-safe writes); remuxes count against the per-node live ffmpeg limit
- Live LL-HLS now also serves cameras held by another node: the node that owns the camera remuxes locally and relays the parts to the hub over a node stream, and a relay that breaks ends the session with a named reason

## [0.1.29] - 2026-12-19

### Changed

- The watch live-image plane's shared encoder now names itself as a watch consumer in the stream broker widget, instead of showing as an unnamed client

## [0.1.28] - 2026-12-19

### Changed

- The Stream broker widget lists every consumer of a camera by kind: Watch live images, talk and intercom (shown as going up to the camera), HomeKit, ONVIF, WebRTC apps, phones and browsers, egress and derived legs
- A WebRTC row no longer names the signed-in user and a Watch session no longer carries its owner id; the egress transcode leg never counted as a viewer, so viewer counts do not change

### Fixed

- Stepping frame by frame on a paused recording shows the requested frame instead of rolling through the seconds before it

## [0.1.27] - 2026-12-19

### Changed

- The stream broker answers offerHlsRelay with a typed not-implemented refusal until the LL-HLS producer lands

## [0.1.26] - 2026-12-18

### Changed

- Watch live session says whether the camera can be talked to, from the same intercom read the talk plane refuses by

## [0.1.25] - 2026-12-17

### Changed

- Alexa live view: the cached keyframe an Echo's picture-loss request triggers is now re-sent paced instead of in one burst, and each receiver report and re-send is logged per camera

## [0.1.24] - 2026-12-17

### Changed

- Talk from a watch: a session now lasts up to 10 minutes, and a camera's stuck talking flag is waited out for 10 min 30 s before it is ignored.

## [0.1.23] - 2026-12-17

### Changed

- A watch can listen to a camera: the live session offers an HLS audio playlist, one shared AAC encoder per camera, token tied to the session

### Fixed

- A watch's audio fetch no longer extends its session; the encoder drops chunks it cannot take and logs its stderr tail on exit

## [0.1.22] - 2026-12-17

### Changed

- A watch can talk through a camera's speaker over a gated HTTP talk plane; one talker per camera, a second one (watch or WebRTC talk-back) is refused as busy

## [0.1.21] - 2026-12-17

### Changed

- A watch of a camera held by another node relays small JPEG frames from that node over a node stream instead of pulling the video to the hub
- A watch or widget now reads a camera picture through the gated live plane (session, then latest-frame long-poll) instead of a signed JPEG link; the signed link and its keychain secret are gone
- Watch live sessions: parallel opens and concurrent renegotiations no longer overshoot capacity or leak a producer, one caller holds at most 8 sessions, and a failing relay link ends cleanly

## [0.1.20] - 2026-12-16

### Changed

- A live camera session now steps down a quality rung when the viewer's reported bandwidth stays below the stream's bitrate for 10 s, holds there for a minute, and a startup speed probe can no longer raise it back; the stream debug overlay shows the viewer's bandwidth estimate

## [0.1.19] - 2026-12-16

### Changed

- Node benchmark: the free-RAM limit now measures available memory (macOS inactive and purgeable pages, Linux MemAvailable) instead of raw free RAM, so a Mac no longer aborts the decode phase at 6-7% free; an unmeasurable figure skips the limit and is logged

## [0.1.18] - 2026-12-15

### Changed

- The stream-broker serves a signed JPEG live plane (one shared ffmpeg per camera, slot, width and rate, released when idle); a sleeping battery camera is never woken unless the link was minted for an event.

## [0.1.17] - 2026-12-13

### Changed

- An export interrupted by a restart is re-queued with its progress card, or reported failed if it expired; the model download owner answers whether a download is still running

## [0.1.16] - 2026-12-13

### Added

- The stream broker keeps the last seconds of camera audio beside the clip and cuts it into an m4a for a notification

### Changed

- Hardware slots (gpu/npu/coral/nvidia) are read in one compat adapter that turns them into compute units; every other reader asks the units (planning#1002 P5a)

## [0.1.15] - 2026-12-10

### Changed

- Viewer log ingest is bounded: at most 500 entries and 512 KiB per batch (413), 30 batches per user in a burst then one every 2 s (429), malformed batches answer 400 with a reason, long messages and oversized data are trimmed, and every dropped batch is logged

### Fixed

- Accent-coloured text now uses the AA-contrast text token, readable in the light theme

## [0.1.14] - 2026-12-10

### Changed

- Node benchmark: the first ramp step settles for as long as the model compile took (at most 10 s) before frames are counted, so compile-time drops no longer fail it; the 1% drop threshold is unchanged
- A system backup no longer carries the node benchmark frames (bench/).
- The ffmpeg 'Add flag' menu uses the shared selector, grouped as before

## [0.1.13] - 2026-12-08

### Changed

- WebRTC sessions that never connect log one line naming the cause and the client's network position, and report it through the session state.
- The stream broker reports why recent WebRTC sessions never connected, for the assistant's remote-playback check

## [0.1.12] - 2026-12-07

### Changed

- Recorder: a fresh install on a network media root no longer reports the recordings volume as 'capacity unavailable' before the first segment exists; free space is read from the nearest existing folder on the same volume (planning#998)
- Device lists for another node are computed for that node's platform and architecture, and carry its GPU list and WebGPU adapter
- A node whose accelerator facts were not published yet re-reads its hardware every 30 s instead of keeping the answer without them
- Secondary and hint text is readable again: text that used an opacity modifier on a foreground token now uses the quieter token itself, so it meets contrast in both themes

## [0.1.11] - 2026-12-07

### Changed

- The SigLIP2 CLIP encoder now ships a verified fp32 ONNX build, so a node with neither OpenVINO nor CoreML can run it on CPU
- A last-resort model build (siglip2 fp32 ONNX) is chosen only when the node has no OpenVINO or CoreML path
- A step no engine of the node can run is dropped once with a logged reason instead of failing every frame
- A pass pinned to one model refuses a last-resort build, and an all-dropped frame answers a real-size empty frame

### Fixed

- A WebRTC viewer that disconnected while its source was idle no longer leaves the session, its peer connection and memory held until restart

## [0.1.10] - 2026-12-06

### Changed

- Code comments now name the current admin addresses; no behaviour change.

## [0.1.9] - 2026-12-04

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.8] - 2026-12-03

### Changed

- The media and action routes the viewer app uses are declared viewer, so non-admin viewer accounts keep live view, clips and notifications.

## [0.1.7] - 2026-12-01

### Changed

- Diagnostics: a viewer PLI refused during recorded playback now logs the recorded feeder state, and whether a keyframe followed

## [0.1.6] - 2026-12-01

### Changed

- The stream broker panel prints rates and sizes with the page language's decimal separator.
- Recorded scrubbing now works on a camera that records only the high tier, and an H.265 recording on a session negotiated as H.264 re-offers at the recorded codec or is refused by name instead of playing nothing

## [0.1.5] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.4] - 2026-11-30

### Changed

- Page text bypassing the translation call is now marked as non-translatable (units, flags, dev shells); no visible change

## [0.1.3] - 2026-11-30

### Changed

- The detection engine, detection steps, motion, pipeline runner, decode limits and stream broker settings are shown in Italian when the hub language is Italian (110 texts).
- The animal classifier's Species filter and the audio classifier's confidence text no longer show the vehicle classifier's wording.

## [0.1.2] - 2026-11-30

### Changed

- The stream broker announces a device's streams (device.streams-registered) when its catalog or profile slots change

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Environment variables are now named DOMINEVO_* (from the previous prefix); the old names are no longer read, so rename them in your container template, compose file or shell.
- Imports the Node-only helpers it uses from @dominevo/types/node; no behaviour change

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-pipeline, restarting at version 0.1.0.

## [1.2.692] - 2026-11-27

### Changed

- Recorded playback reports the RTP timestamp of each position, so the viewer can follow the frame on screen.

## [1.2.691] - 2026-11-27

### Changed

- Recorded playback always reports the profile it serves, including the first one

## [1.2.690] - 2026-11-26

### Changed

- Recorder: the ghost-location sweep now also runs ten minutes after boot, and its automatic pass only reports; the new ghostLocationSweep action (apply false by default) shows per camera what it would repoint or forget, apply true does it. A dry run is an upper bound on forgets, and every pass takes the same first 16 hours (the rest are reported as deferred).

## [1.2.689] - 2026-11-26

### Changed

- A default inference pool that was replaced while it was starting no longer drops the frame that waited on it, and a disabled accelerator is no longer a candidate when the node default moves off a failed device

## [1.2.688] - 2026-11-26

### Changed

- WebRTC live sessions start from the latest keyframe once DTLS connects, a push-queue overflow never leaves video starting mid-GOP, and a session whose peer is already closed stops waiting for DTLS immediately
- A copy-passthrough stream with an unknown codec is now reported as unknown instead of H264 and warned once per camera stream; the repeated session-id-reused warning is now debug
- A detection decode dial on a source with an unknown codec now says so (one warn per camera stream) instead of silently assuming h264

## [1.2.687] - 2026-11-25

### Changed

- Recordings: the hourly repair no longer files a camera's high-quality hours a second time under the low-quality storage location when both share a disk, and every 30 minutes each recording camera logs what the timeline will show for the last 24 hours next to what the archive holds, with a warning when they disagree
- Detection no longer stops for hours when the node's best inference device turns out to be absent or failed: the node default moves to the next usable device, a camera elected onto a healthy device is never gated on the failed one, detail steps keep their elected device across a motion re-attach, and a camera with no usable device says so once instead of on every frame

## [1.2.686] - 2026-11-25

### Changed

- Recorded playback no longer mixes the live picture in when the stream is re-encoded for the device.

## [1.2.685] - 2026-11-25

### Changed

- Recorded playback logs why the picture freezes after a seek (prefix burst shape, viewer PLI after the land)

## [1.2.684] - 2026-11-25

### Changed

- Fixed an RTSP restream session that stayed open after its client left, which kept a battery camera awake for tens of minutes; a session that never reaches PLAY is now closed after 30 s

## [1.2.683] - 2026-11-24

### Changed

- Recorder give-up logs name the trigger and idle time; the broker's reconnect-kick log names its cause
- A broker source refresh that re-dials the same url no longer respawns the recording writer, so recording resumes as soon as packets do.
- A battery camera no longer keeps a prebuffer hold open: the hold is released when the battery fact arrives late, and a 0-second prebuffer never holds the source
- Battery-camera recordings no longer capture the sleeping-camera placeholder picture as footage, and a silent source now asks its publisher to recreate its stream server.
- A battery camera that reports only a battery is no longer held awake by the default prebuffer hold.
- The stream broker's 'restream dropped packets' warning now fires only for real consumer drops; join bursts trimmed by the prime bound are logged at debug as 'restream join burst withheld'.
- A recording band's time window is judged by the shared time-window evaluator; behaviour is unchanged

## [1.2.682] - 2026-11-22

### Changed

- A sleeping battery camera whose stream cannot be built is asked once and left alone until it wakes or someone watches, instead of being retried every second

## [1.2.681] - 2026-11-22

### Fixed

- Detection runs again on every node: the motion detector finds its wasm file wherever the bundler places its code (a shared chunk had made every detection runner fail at boot).

## [1.2.680] - 2026-11-22

### Added

- The node benchmark measures how many camera streams (4K H.265, 1080p H.264) the node decodes at full rate with motion, through its real decode workers, hardware decode where available.

### Changed

- The node benchmark no longer records a decode capacity of zero for a stream that could not be measured (RAM, errors, no first frame, CPU contention); the profile is reported as skipped, and an abort cuts the settle and measure waits

## [1.2.679] - 2026-11-21

### Changed

- A battery camera whose publisher does not list the sleeps feature (Reolink Argus) is now given up on after the materialize deadline instead of being logged in to in a loop

## [1.2.678] - 2026-11-21

### Fixed

- A battery camera that does not answer is no longer logged in to every 30 seconds: the broker gives up its dial after a bounded effort and retries only on the camera waking

## [1.2.677] - 2026-11-20

### Changed

- iPad/Safari live view of a High-profile 4K camera goes back to passthrough instead of a software re-encode; only a source whose profile the client does not offer is level-capped

## [1.2.676] - 2026-11-20

### Changed

- A native crop miss and a refused frame park now log the frame age, whether the decode worker is still the one that took the lease, and whether the frame fell out of the held-frames window, so a lost best shot can be traced to its cause.
- The recorder recovers a camera's writers at once when the stream broker re-dials its source, instead of after a ~108 s idle gap; a source that declares a maximum session length is re-dialed by the broker just before it

## [1.2.675] - 2026-11-20

### Fixed

- A recording band ending at 23:59 (the 24/7 setting) now covers its last minute, so recording no longer pauses at 23:59 every night
- A battery camera known to be asleep is now waited for instead of being reconnected in a loop by the stream watchdogs; the stream reconnects once when it wakes

## [1.2.674] - 2026-11-20

### Changed

- WebRTC live view on a strict Safari/iOS client that only decodes H.264 level 3.1 now serves the camera's lower-resolution stream instead of a black picture, re-encoding only when no substream fits.
- A node with an NVIDIA card (CUDA) now defaults to the larger yolov9m-320 instead of the CPU model

## [1.2.673] - 2026-11-20

### Added

- A recording band can carry a battery range (for example 50% and up continuous, 20-50% events, below that nothing); the charge is read from the camera's published state, never by waking it, and a band flips only after 3 points and 5 minutes.

## [1.2.672] - 2026-11-19

### Changed

- Derived streams: resize by width from the source's own aspect ratio ladder, the codec select no longer offers Same as source, and edits are saved with a Save button

## [1.2.671] - 2026-11-19

### Changed

- A derived stream whose camera reports no frame rate no longer comes out grey and blocky: the encoder now runs at the camera's measured frame rate.

## [1.2.670] - 2026-11-19

### Changed

- Stream broker egress logs mask camera credentials in the source URL

## [1.2.669] - 2026-11-19

### Changed

- An NVIDIA image now installs onnxruntime-gpu from its wheelhouse for the ONNX engine instead of the CPU wheel, so CUDA can be offered.
- An NVIDIA node that already holds the CPU onnxruntime wheel now swaps it for onnxruntime-gpu (and back), instead of leaving two copies in one module

## [1.2.668] - 2026-11-19

### Changed

- Stateless runs and benchmarks without an explicit device no longer use the node's default engine when it is excluded: they run on an eligible device or are refused with 'no-eligible-device'.
- A derived stream's effective encode can be previewed before it runs, computed by the same function the broker uses to start it; a height-only profile now actually resizes (the other side follows the source aspect).
- A derived profile or egress asking for the source codec keeps the camera's own codec (H.265 stays H.265).
- Derived-stream editor: resize, video codec, audio and frame rate are separate switches that combine, bitrate and raw ffmpeg args sit under Expert, and a Final result panel shows the encode the server will run.

### Fixed

- Derived streams no longer blur at every keyframe: the encoder now targets 80% of the bitrate cap, never upsamples fps above the source, raises a too-low bitrate to a floor for its resolution, and a suspended derived stream no longer logs a false 'push source stalled'.
- A derived stream that names only a height now gets the same bitrate and floor as the equivalent width x height, and its effective encode is reported in the broker stats.
- The derived-stream audio section offers G.711 PCMU and PCMA again

## [1.2.667] - 2026-11-18

### Changed

- An inference device OpenVINO cannot enumerate (for example an Intel iGPU the compute runtime no longer supports) is now reported down with the reason no-gpu-device instead of failing every load behind a retry backoff

### Fixed

- A derived stream's FPS, bitrate, width and height fields now save on blur or Enter instead of every keystroke, and can be cleared to follow the source

## [1.2.666] - 2026-11-18

### Added

- A detection step switched off on an accelerator is never run there: it moves to another accelerator on the node, or is skipped when none may run it.

## [1.2.665] - 2026-11-18

### Changed

- CPU-only nodes default to YOLOv9-s @320 for object detection instead of YOLO26 nano.
- Motion detection now judges a moving subject as a whole by default, so a person walking in view is no longer dropped as small fragments; cameras with a Min Area value you set keep their per-region bar.

## [1.2.663] - 2026-11-18

### Changed

- The inference pool log now names the device the ONNX session actually runs on (device=cpu when only the CPU provider bound), not the device it was asked for.
- An NVIDIA card no longer hides the Intel iGPU from the inference devices, and counts as a GPU only once it can run inference.

## [1.2.662] - 2026-11-18

### Changed

- Scrubbing recordings of high-bitrate cameras is fast again.

## [1.2.661] - 2026-11-18

### Changed

- A sensor-triggered recording starts only from what the device reported, never from a command still waiting for confirmation.

## [1.2.660] - 2026-11-17

### Changed

- Object detection now runs on a crop around motion when subjects are small in a high-resolution frame (same inference count, a full frame at least once a second); the choice is on each frame's pipeline trace.
- Object detection no longer magnifies a near subject into the crop around motion: a subject already seen large keeps the full frame, and a crop that misses a known subject hands the next frame to the full frame

## [1.2.659] - 2026-11-17

### Changed

- A phantom cell is no longer armed or cleared by a track too brief to judge (under 1.5 s or 4 sightings); the skip is logged per camera

## [1.2.658] - 2026-11-17

### Changed

- Prebuffer, stall tolerance, wake-on-play and the recorder's wake now apply to cameras that sleep, not to every device that reports a battery
- The stream broker and the recorder read a sleeping camera's state from its sleep status, not its battery status

## [1.2.657] - 2026-11-17

### Changed

- Playing an SD-card clip in the viewer now carries your authorisation to wake a sleeping battery camera, so the clip plays instead of being refused as sleeping; background reads still never wake it.

## [1.2.656] - 2026-11-16

### Changed

- The pipeline runner now reports, per camera, how many native crops it failed to produce, so the health digest can show the change per interval

## [1.2.655] - 2026-11-15

### Changed

- A clip opened from the viewer with the clip intent plays without dialling or waking the camera. Switching back to live renegotiates the session as a normal live one (wake, warm-up, the camera's codec), and an H.265 clip renegotiates at H.265 instead of playing black.

## [1.2.654] - 2026-11-15

### Changed

- Fix: a camera with no elected device now plans root-model supplies on the node's real default detection model instead of the flat yolo26n
- Apple Neural Engine nodes now default to the yolov9m 640 detector (better recall on distant people)

## [1.2.653] - 2026-11-15

### Changed

- Fixed false 'no recordings' gaps on the timeline when part of an hour's footage lives on a second recordings root

## [1.2.652] - 2026-11-14

### Changed

- Rebuilt against updated dependencies.

## [1.2.651] - 2026-11-12

### Fixed

- An on-demand camera stream that stops because nobody is watching no longer raises stream offline or stream online.
- A battery camera notifies a connection error only when the whole camera stays down for the sustained outage window. A dial that recovers inside that window, or a source that fails while another source of the camera delivers, does not.
- A held battery connection error is dropped when the camera goes back to sleep, so a wake that fails and then sleeps does not notify stream offline.

## [1.2.650] - 2026-11-11

### Changed

- Rebuilt against updated dependencies.

## [1.2.649] - 2026-11-10

### Changed

- Rebuilt against updated dependencies.

## [1.2.648] - 2026-11-08

### Changed

- Comments and the addon template no longer name the retired addon-level settings hooks; they point at the scoped settings API.

## [1.2.647] - 2026-11-07

### Changed

- The Inference executor form of another node now shows the suggested defaults of that node's own hardware, served through the scoped settings overlay
- The audio engine form of a node offers only the backends that node can run, served through the scoped settings API

## [1.2.646] - 2026-11-07

### Changed

- The pipeline runner reads the crop convention, native-lease knobs and cluster step models from the orchestrator's scoped cluster values (same keys, same refresh)

### Fixed

- A change to the scene tile RAM alone now reaches the decode workers without a restart.

## [1.2.645] - 2026-11-07

### Changed

- Internal: its stored state is now read and written through the typed state API under the same storage key; nothing changes for the operator.

## [1.2.644] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [1.2.643] - 2026-11-06

### Changed

- Recorder legacy collection-name constants removed

## [1.2.642] - 2026-11-05

### Changed

- Detection pipeline settings are declared by the owning capability (executor knobs per node, substitution readout cluster-wide); stored values unchanged

## [1.2.641] - 2026-11-05

### Changed

- Audio analyzer, pipeline runner and stream broker declare their settings through the scoped hooks; the settings forms and stored values are unchanged.
- Recorder node and hostname settings are declared on the cluster hook; the form and stored values are unchanged.

## [1.2.640] - 2026-11-03

### Changed

- The viewer's shipped log is tagged source=viewer with the authenticated user, platform, app version and a per-launch session, so the Logs page and MCP can filter it by tag
- A derived stream now keeps its source's frame cadence and IDR interval and sizes its rate buffer to a whole GOP, fixing the once-a-second flicker at a low bitrate cap
- The stream broker's codec and geometry dropdowns are readable in dark mode (the editor fields used a colour the theme does not define)

## [1.2.639] - 2026-11-03

### Changed

- The runner's tuning fields, the broker's RTSP port and the audio analyzer's backend are now per-node settings; each node's existing value is copied to its node row, and the two duplicate decode-limit settings fold into one (a node's own value wins over the cluster value; two disagreeing values at one level are reported and left as they are)

## [1.2.638] - 2026-11-02

### Changed

- New debug channel debug.stream-broker-rtp: RTP subscribers attaching and detaching per camera, readable from Logs > Watch.

## [1.2.637] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [1.2.636] - 2026-10-31

### Changed

- Admin and addon pages use the library's form controls (Button, Input, Select, Textarea, Checkbox) instead of the browser's; no visible change beyond slightly tighter fields

## [1.2.635] - 2026-10-30

### Changed

- Adding a non-camera device no longer makes every stream broker log a failed stream-catalog pull.

## [1.2.634] - 2026-10-29

### Changed

- Alexa live-view sessions log the peer's ICE candidates and whether it ever sent a connectivity check, to diagnose sessions that never connect

## [1.2.633] - 2026-10-28

### Changed

- A battery camera waking up for an event no longer reports its stream offline and online again

## [1.2.632] - 2026-10-28

### Changed

- Rebuilt against updated dependencies.

## [1.2.631] - 2026-10-27

### Changed

- Motion detection is shown as "Motion Detection" (was "Motion Detection (WASM)").

## [1.2.630] - 2026-10-27

### Added

- Pipeline: Pipeline bundle — runner, detection, motion, audio + stream broker. Multi-entry npm package shipping pipeline addons under a single bundle.
- Provides the addons Pipeline Runner, Detection Pipeline, Motion Detection, Audio Analyzer, Stream Broker, Recorder.
