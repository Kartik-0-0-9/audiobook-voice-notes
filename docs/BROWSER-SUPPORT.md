# What works where, and what was not tested

This page is honest about limits. "Tested" below means tested automatically in headless Chromium (version 158) on Linux. Nothing here was tested on a real phone, with a real screen reader, or in Safari or Firefox.

## Recommended

- **Android: Chrome**, installed to the home screen. This is the main target.
- **Computer: Chrome or Edge**, with NVDA. Firefox should work, with the notes below.

## Feature by feature

| Feature | Chrome / Edge (Android, Windows, Mac) | Firefox | Safari (iPhone, iPad, Mac) |
|---|---|---|---|
| Install as an app | Yes | Android yes; on computers it depends on the version (otherwise use it as a website) | iPhone: Share, Add to Home Screen |
| Works offline | Yes | Yes | Yes, but iOS may clear storage after weeks of no use |
| Books and notes stored on device | Yes | Yes | Yes, with stricter space limits |
| Recording notes | Yes (WebM/Opus) | Yes (Ogg or WebM/Opus) | Yes on iOS 14.5+ (MP4/AAC) |
| Notes play at their place | Yes | Yes | Expected, not tested |
| Speed 0.5x to 3x without pitch change | Yes | Yes (Firefox mutes above 4x, not needed here) | Yes |
| Lock screen and headphone buttons | Yes (Android 10+) | Partly | iOS: play/pause and skip; previous/next chapter may not show |
| Playback with the screen locked | Yes when installed or playing in a tab | Yes | Often stops when the phone locks, unless the app is open in Safari |
| Opening DAISY zip files directly | Yes (Chrome 103+) | Yes (Firefox 113+) | Safari 16.4+ |
| Opening RAR files | No, in any browser. Unpack with a file manager first | No | No |
| Share backup to Drive or WhatsApp | Android yes; computers vary | Varies | iOS yes |

When the Share button is not shown, Save backup file always works.
| Asking the browser to keep files safe (persistent storage) | Usually granted once installed | Asks the user | Not available; save backups often |

## Things that could not be tested here, and why

- **TalkBack and NVDA themselves.** Automated tests check labels, roles, focus, contrast and touch size (axe-core, WCAG 2.2 AA rules), but not what a screen reader actually says, or how it timed its speech against our beeps and messages. Use docs/TALKBACK-CHECKLIST.md on a real phone.
- **Real Android phones.** Not tested on a real device, so these are unknown: speed on a cheap phone with a big book (adding a 300 MB book copies it into browser storage, which may take a minute or more), how much storage Chrome allows on a nearly full phone, and battery use.
- **Background playback and notes on a locked phone.** Notes are triggered by the page's timer. On Android, Chrome normally keeps the page running while audio plays, so notes should still play when the phone is locked. This was not checked on a real phone, and some phone makers (for example Xiaomi, Oppo, Vivo) stop background apps aggressively. If notes do not play while locked, turn off battery optimisation for Chrome.
- **Phone calls during a recording.** When another app takes the microphone, Chrome may end the microphone (Audiobook Voice Notes then stops and saves the note, and says so; this was tested by simulating it) or may only mute it (the recording then carries on with silence until the student stops it). Which one happens depends on the phone and was not tested on a real one. In both cases the recording is written to storage every second, so it is not lost.
- **Lock screen and headphone controls (Media Session).** The handlers were checked in Chromium, but which buttons actually show on a lock screen differs by phone and Android version. iOS ignores some of them.
- **Recording formats.** Chromium recorded WebM/Opus in tests. Safari records MP4/AAC and Firefox Ogg/Opus; both are stored with their type, so they should play back in the same browser. A backup made in one browser and restored in another may contain notes the second browser cannot play (for example, notes recorded in Chrome restored on an older iPhone).
- **Real NCERT DAISY zips.** This build environment could not download from ciet.ncert.gov.in, so zip import was tested with files built to the DAISY 2.02 and DAISY 3 layouts, not with a real NCERT download. If a real NCERT zip imports in the wrong order, the app falls back to file-name order, which can be fixed with "Change chapter order".
- **Hindi wording.** All Hindi text was written by the developer. A native Hindi speaker, ideally a teacher of blind students, should review it.
- **iPhone.** Not tested at all. iOS Safari has stricter limits on storage, background audio and recording.

## Known limits by design

- No transcription, no cloud, no accounts: notes stay on the device unless you save a backup.
- The backup file contains your notes and book details, not the audiobooks. Restore on a new phone, then add the same audiobook files again.
- A single note can be up to 5 minutes long. Longer notes are saved automatically at 5 minutes.
- Books in RAR format must be unpacked first.
- The app needs to be opened from an https address (or localhost) for recording and offline support. Opening index.html directly from a file does not work.
