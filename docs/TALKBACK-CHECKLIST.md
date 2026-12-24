# Manual screen reader checklist (TalkBack and NVDA)

The automated tests check labels, contrast, focus order and touch target size. They cannot tell whether the app *sounds* right with a real screen reader. Run this checklist on a real phone before each release. Mark each line Pass or Fail, and write down what you heard for any Fail.

**Set-up for testing**

- A cheap Android phone (Android 10 or newer is fine) with Chrome up to date and TalkBack on. Set TalkBack speech rate to what a student would use.
- Wired or Bluetooth headphones with a play/pause button.
- On a computer: Windows with NVDA (latest) and Chrome or Firefox. Keyboard only, mouse unplugged.
- Two small MP3 files and one NCERT DAISY zip file from https://ciet.ncert.gov.in/daisy.
- Open the app from its https address (GitHub Pages), not from a file on the phone.

## 1. First visit and install (TalkBack)

- [ ] Opening the page, TalkBack reads "Audiobook Voice Notes" and the heading "Library" without extra noise.
- [ ] Swiping right goes in a sensible order: skip link, app name, Library, Player, Notes, Settings, then the Library page.
- [ ] The current page button (for example Library) is announced as current page or selected.
- [ ] "Add to Home screen" or "Install app" from the Chrome menu works, and the installed app opens full screen.
- [ ] After installing, turn on flight mode, close and reopen the app: it opens and shows the library.

## 2. Adding a book

- [ ] Double tap "Add audio files": the Android file picker opens.
- [ ] Choose three MP3 files with names like "Chapter 10", "Chapter 2", "Chapter 1": the Add audio files page opens, focus lands on its heading.
- [ ] Each field is announced with its label: Book name, edit box; Class, drop-down; Subject; Language.
- [ ] The chapter order list reads Chapter 1, Chapter 2, Chapter 10.
- [ ] "Add 3 files" is reached and announced. After pressing it, TalkBack says "Done. 3 chapters added to …" once, not repeatedly.
- [ ] Choose the NCERT DAISY zip: chapter names come from the book (not file numbers), and the class and subject are filled in.
- [ ] Choose a PDF or a RAR file: the problem is read out in words, naming the file.

## 3. Book page

- [ ] Heading is the book name. Details line reads class, subject, medium, chapters and notes in words.
- [ ] Each chapter's Play button is read as "Play: chapter name".
- [ ] "Change chapter order" is announced as a toggle (pressed / not pressed). When pressed, Move up, Move down, Rename, Replace audio file and Delete chapter appear for each chapter, each naming the chapter.
- [ ] After Move down, focus stays on the moved chapter's Move down button, and TalkBack says the new chapter number.
- [ ] "Free up space or delete this book" expands and collapses and says so.
- [ ] The confirm box for deleting is read out in full and both buttons work.

## 4. Player

- [ ] After pressing Play on a chapter, focus lands on the Play/Pause button. Its name is "Pause" while playing and "Play" while paused.
- [ ] TalkBack's own speech is not interrupted by app announcements during playback (the app should stay silent while the book plays, unless you ask it something).
- [ ] Back 10 seconds and Forward 10 seconds work and are named in words, not symbols.
- [ ] Previous chapter / Next chapter move between chapters; the chapter name text updates.
- [ ] "Position in chapter" slider: volume keys or swipe up/down move it 10 seconds at a time, and TalkBack reads "3 minutes 5 seconds of 12 minutes 40 seconds", not raw numbers.
- [ ] Speed drop-down lists Normal (1 times) and 0.5 to 3 times. At 3 times, the voice is fast but not high-pitched (no chipmunk sound).
- [ ] Sleep timer: choose 5 minutes, lock the phone; playback fades out and stops after about 5 minutes.
- [ ] "Where am I?" reads the book, chapter, time, speed and the next note in one message.
- [ ] Lock the phone while playing: the book keeps playing. The lock screen shows the chapter and book name, and its play/pause, skip back and skip forward buttons work.
- [ ] Headphone play/pause button pauses and resumes. Double press (next track) moves to the next chapter.
- [ ] Close the app completely and reopen it: the library offers "Continue listening: book, chapter, at …" with the right place.

## 5. Voice notes (the core feature)

- [ ] Double tap "Record a note". The book pauses. The first time, Chrome's microphone question appears and TalkBack can reach Allow.
- [ ] A short rising beep plays before recording starts. TalkBack's speech of the button press is not captured in the note (listen to the note afterwards to check).
- [ ] While recording, the same button is now named "Stop and save note", and "Cancel, do not save this note" appears right after it.
- [ ] Double tap Stop and save: a falling beep, then "Note saved at chapter, time." is read once, and the book continues about a second later (so the message is not drowned).
- [ ] Go back 20 seconds and play: at the note's place, a soft beep, the note plays, and the book resumes by itself.
- [ ] While the note plays, the Play/Pause button is named "Pause note", and "Skip note" and "Replay note" are reachable and work. The headphone next-track button skips the note.
- [ ] Turn off "Play my notes automatically when I reach them": passing the note's place plays only the book.
- [ ] "Add bookmark here" adds a bookmark with a tick sound and a short message. Bookmarks do not interrupt playback.
- [ ] Record a 6-minute note: it stops and saves by itself at 5 minutes, and says so.
- [ ] Lock the phone in the middle of a recording, then unlock: the note is either still recording or saved; it is never lost silently.
- [ ] Call the phone from another phone while recording. Either the recording stops with the message "Recording stopped because another app took the microphone…" and the note is saved, or it carries on recording silence until you stop it. Write down which one happens on this phone. Either way the note must be there afterwards, and the book must not start playing during the call.
- [ ] While recording, swipe the app away from Recent apps (killing it). Reopen it: a message says the note was saved, and it plays from the Notes page.

## 6. Notes page

- [ ] Notes are listed in book order with chapter headings, so you can move by heading between chapters.
- [ ] Each note says its time in words, its type (voice note or bookmark) and length.
- [ ] Buttons name the note: "Play note: chapter, time", "Go to place in book: …", "Re-record: …", "Delete: …".
- [ ] "Go to place in book" opens the Player with focus on Play, a few seconds before the note.
- [ ] Delete: focus moves to the Undo button at the bottom, which is named "Undo: Note deleted: …". Undo brings the note back and focus returns to it.
- [ ] Close the undo bar: focus goes to the page heading, not to nowhere. The note is under "Recently deleted" with "Bring back".
- [ ] Re-record: the button becomes "Stop and save new recording"; after saving, Undo brings back the old recording.

## 7. Problems are explained

- [ ] Block the microphone (Chrome, Site settings, Microphone, Block), then press Record: a message explains how to allow it, read once by TalkBack, and no note is made.
- [ ] Fill the phone storage until almost full, then record: a message says storage is low or full; the recording is not lost, and "Download the note as a file" works.
- [ ] When a message has buttons (for example Try again), TalkBack moves to the message and reads it, and the buttons come right after it.
- [ ] Rename a text file to .mp3 and add it: the message names the file and says it cannot be played.
- [ ] Remove a book's audio ("Remove audio, keep my notes"), then press Play: the message says the audio is missing and offers "Replace audio file".
- [ ] All error messages make sense when heard, without seeing the screen. No message depends on colour or position.

## 8. Backup and restore

- [ ] Settings, "Save backup file": the file appears in Downloads and TalkBack reads its name.
- [ ] If "Share backup file" is there, sharing to Google Drive or WhatsApp works.
- [ ] On a second phone (or after clearing the site's data), "Restore from backup file" brings back all notes. It says how many voice notes and bookmarks were added.
- [ ] Adding the same MP3 files with the library's "Add audio files" button picks the restored book by itself and says so; the notes then play at the right places.

## 9. Hindi

- [ ] Settings, Language, हिन्दी: all buttons and messages switch to Hindi.
- [ ] TalkBack reads the Hindi with a Hindi voice (Google Hindi text-to-speech installed). If it uses an English voice, the page language is wrong: report it.
- [ ] Times are read naturally, for example "12 मिनट 5 सेकंड".
- [ ] Ask a Hindi-speaking student or teacher to check that the wording sounds natural. The Hindi was written by the developer and has not yet been reviewed by a native speaker.

## 10. Low vision

- [ ] At Settings, Text size, Extra large, nothing is cut off or overlaps.
- [ ] Chrome zoom at 200%: everything still fits and can be reached.
- [ ] Colours, "Yellow and white on black": all text is readable; the focus outline is clearly visible.
- [ ] Every control is at least the size of a fingertip.

## 11. NVDA on a computer (keyboard only)

- [ ] Tab reaches every control in a sensible order, with a clearly visible focus outline.
- [ ] Enter and Space press buttons. Arrow keys work in drop-downs and on the position slider.
- [ ] NVDA reads headings (H key in browse mode) for each page and each chapter on the Notes page.
- [ ] In focus mode (NVDA+Space), the shortcuts K, J, L, P, N, R, B, S, W and the square brackets work, and do not fire while typing in the book name box.
- [ ] "Where am I?" (W) is read by NVDA in full.
- [ ] Status messages ("Note saved…") are read once, and do not interrupt what NVDA was already saying mid-word.
- [ ] The file picker for adding files and restoring a backup opens and can be used with the keyboard.

## Results

| Date | Phone / computer | Android or Windows version | Browser version | Screen reader version | Tester | Fails |
|------|------------------|----------------------------|-----------------|-----------------------|--------|-------|
|      |                  |                            |                 |                       |        |       |
