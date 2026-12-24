# Audiobook Voice Notes (ऑडियोबुक वॉइस नोट)

A free, open-source audiobook player for blind and low-vision school students in India who study with NCERT audiobooks. Its main idea: **a student can leave voice notes "in the margin" of an audiobook, and hear them again when they reach that spot.**

- Installable web app (PWA). Works on cheap Android phones and on computers, and fully offline after the first visit.
- No login, no ads, no payments, no tracking, no server. Books and notes stay on the device.
- English and Hindi interface. Built for TalkBack, NVDA and keyboard-only use.
- Hosts free on GitHub Pages. Plain HTML, CSS and JavaScript: no build step.

The app does **not** include or redistribute any NCERT audio. Students download books from the official [CIET-NCERT DAISY page](https://ciet.ncert.gov.in/daisy) or [ePathshala](https://epathshala.ncert.gov.in/), then add them. Audiobook Voice Notes is not made by or connected to NCERT.

## Features

**Books**
- Add many audio files at once (MP3, M4A, AAC, OGG, Opus, WAV, FLAC, WebM), or a DAISY zip file straight from NCERT. For DAISY books, chapter names and order come from the book's own table of contents.
- Organised by class, subject, medium (language) and chapter. Chapter order is guessed from file names ("Chapter 2" before "Chapter 10") and can be changed with Move up / Move down.
- "Remove audio, keep my notes" frees space; adding the same files later reconnects the notes.

**Player**
- Play, pause, back and forward 10 seconds, previous and next chapter, a position slider that speaks times in words.
- Speed from 0.5x to 3x without changing pitch.
- Resumes where the student left off. Sleep timer (minutes, or end of chapter) with a fade-out.
- Lock screen and headphone button controls through the Media Session API, where the browser allows.

**Voice notes** (no transcription)
- One large button: pauses the book, rising beep, record, press again to save (falling beep), book resumes.
- Each note is saved with its book, chapter and exact time.
- On reaching that time again: soft beep, the note plays, the book continues.
- Skip, replay, delete (with Undo, plus "Recently deleted" for 30 days), re-record (with Undo), or turn automatic note playback off.
- Notes list in book order, to play any note or jump to its place.
- Bookmarks without a recording.
- Backup and restore of all notes, bookmarks and book details as one JSON file.

**Failures are explained in speech-friendly sentences**: microphone blocked or missing, storage full or low, files that will not play, missing audio, damaged backups. When a message has buttons, focus moves to it so the buttons are right after it.

**Notes are never lost silently.** While a note is recorded, each second of audio is written to storage. If the app is closed, the phone is switched off or a call takes the microphone, the note is saved the next time the app opens (or at once, for a call), and the student is told. A note that cannot be saved because storage is full is kept, with "Try again" and "Download the note as a file". After "Remove audio, keep my notes" or a restore on a new phone, adding the same files again is recognised and reconnects the notes.

## Try it on your computer

You need Node.js 18 or newer.

```
npm start
```

Then open http://localhost:8080/ in Chrome. (Opening index.html directly as a file does not work: browsers only allow recording and offline mode on https or localhost.)

## Put it on GitHub Pages (free)

1. Create a new public repository on GitHub, for example `audiobook-voice-notes`.
2. Upload every file in this folder to it (or `git push` it). Do not upload the zip file. The `node_modules`, `test-results`, `tests` and `tools` folders are not needed on the site, but they do no harm there.
3. In the repository, open Settings, then Pages. Under "Build and deployment", choose "Deploy from a branch", branch `main`, folder `/ (root)`, and Save.
4. After a minute the app is live at `https://<your-user-name>.github.io/audiobook-voice-notes/`. Share that address with students.
5. When you change any app file later, also change `VERSION` at the top of `sw.js` (for example to `hashiya-v1.1.2`; keep the `hashiya-` start, an internal name that the app uses to clear its old copy), so phones download the new version. Students then close and reopen the app once.

All paths are relative, so the app works from a sub-folder like `/audiobook-voice-notes/`.

## Tests

```
npm install
npx playwright install chromium     # or set CHROMIUM_PATH to a Chromium you already have
npm test
```

- **Unit tests** (`tests/unit`, Node's built-in test runner, 29 tests): note timing at all speeds, seeking, ordering, name guessing for NCERT files, time wording in English and Hindi, backup validation and restore matching, the zip reader, DAISY 2.02 and DAISY 3 parsing, the offline file list, and that every message exists in both languages.
- **Browser tests** (`tests/e2e`, Playwright with a fake microphone, 40 tests): adding books and DAISY zips, every player control, speed without pitch change, sleep timer, resume after reopening, Media Session, recording notes at exact times, notes playing back at their spot, skip, auto-play off, bookmarks, delete and undo, re-record and undo, backup and restore into a fresh browser, keyboard shortcuts, Hindi, offline mode, every failure message (blocked microphone, missing microphone, broken files, RAR and PDF files, missing audio, storage full while recording and while adding), a recording cut off by the app being killed or by a phone call, notes at 0:00 and in the last second of a chapter, a 40-chapter book, a two-hour chapter at 3x speed, and upgrading data from version 1.0.
- **Accessibility scan**: axe-core with WCAG 2.0, 2.1 and 2.2 AA rules on every screen, in light and dark colours and in Hindi, plus a check that every control is at least 44 by 44 pixels.
- **Manual**: [docs/TALKBACK-CHECKLIST.md](docs/TALKBACK-CHECKLIST.md) for TalkBack and NVDA on real devices. This cannot be automated and should be done before giving the app to students.

`python3 tools/make-fixtures.py` rebuilds the small test audio files and test DAISY zips (needs ffmpeg). `python3 tools/build-help.py` rebuilds `help.html` from `docs/SETUP-GUIDE.md`.

## Documents

- [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md): setup guide for students, written to be listened to (also in the app as help.html), in English and Hindi.
- [docs/TALKBACK-CHECKLIST.md](docs/TALKBACK-CHECKLIST.md): manual screen reader checklist.
- [docs/BROWSER-SUPPORT.md](docs/BROWSER-SUPPORT.md): what works where, and what was not tested.

## How it is built

| File | What it does |
|---|---|
| `index.html` | All screens, as plain HTML sections with headings and real buttons |
| `js/app.js` | Screens, buttons, recording flow, notes list, backup and restore |
| `js/player.js` | Playback engine: chapters, speed, notes at their time, sleep timer, lock screen controls |
| `js/logic.js` | Pure functions (note timing, ordering, name guessing, backup checks); unit tested |
| `js/db.js` | IndexedDB storage, with clear error codes for full or blocked storage |
| `js/recorder.js` | Microphone recording with MediaRecorder, and readable error codes |
| `js/zip.js`, `js/daisy.js` | Opening NCERT DAISY zip files in the browser, without a server |
| `js/sounds.js` | Beeps made in code (no sound files needed) |
| `js/i18n.js` | English and Hindi text |
| `sw.js` | Service worker for offline use |

Data lives in the browser's IndexedDB: `books`, `chapters`, `audio` (the book files), `notes`, `noteAudio` (the recordings), `progress` and `settings`. Nothing is sent anywhere.

## Licence

MIT. See [LICENSE](LICENSE).

## Acknowledgement

The code was written with Claude, Anthropic's AI model.
