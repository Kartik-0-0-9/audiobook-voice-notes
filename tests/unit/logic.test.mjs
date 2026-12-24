import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  naturalCompare, guessChapterNumber, sortFilesForChapters, guessClass, guessBookDetails, cleanTitle,
  findNotesToTrigger, nextNoteAfter, placeBeforeNote, formatClock, formatSpoken, clampSpeed, nextSpeed,
  sortNotesInBookOrder, moveItem, groupBooksByClass, validateBackup, planRestore, bytesToBase64, base64ToBytes,
  sleepFadeVolume, bookKey, toAsciiDigits,
} from '../../js/logic.js';

test('natural sort puts chapter 2 before chapter 10', () => {
  const names = ['Chapter 10.mp3', 'Chapter 2.mp3', 'Chapter 1.mp3'];
  assert.deepEqual([...names].sort(naturalCompare), ['Chapter 1.mp3', 'Chapter 2.mp3', 'Chapter 10.mp3']);
});

test('chapter numbers are found in common file name styles', () => {
  assert.equal(guessChapterNumber('Chapter_03_The_Fun_They_Had.mp3'), 3);
  assert.equal(guessChapterNumber('ch12.mp3'), 12);
  assert.equal(guessChapterNumber('07 - Nutrition in plants.mp3'), 7);
  assert.equal(guessChapterNumber('अध्याय ५.mp3'), 5);
  assert.equal(guessChapterNumber('Lesson-9 Poem.mp3'), 9);
  assert.equal(guessChapterNumber('aaaa0004.mp3'), 4);
  assert.equal(guessChapterNumber('Introduction.mp3'), null);
});

test('files sort by chapter number, then by name', () => {
  const files = ['ch10.mp3', 'ch2.mp3', 'Intro.mp3', 'ch1.mp3'].map((name) => ({ name }));
  assert.deepEqual(sortFilesForChapters(files).map((f) => f.name), ['ch1.mp3', 'ch2.mp3', 'ch10.mp3', 'Intro.mp3']);
});

test('class and book details are guessed from NCERT-style names', () => {
  assert.equal(guessClass('Science_Class_8_DAISY.zip'), '8');
  assert.equal(guessClass('कक्षा 10 विज्ञान'), '10');
  assert.equal(guessClass('Std 12 Physics'), '12');
  assert.equal(guessClass('Class 13'), '');
  const g = guessBookDetails('Marigold-3_Class-3_DAISY.zip');
  assert.equal(g.classLevel, '3');
  assert.equal(g.subject, 'english');
  assert.equal(g.title, 'Marigold-3');
  const h = guessBookDetails('Ganit_Class-6_DAISY.zip');
  assert.equal(h.subject, 'mathematics');
  assert.equal(h.language, 'hindi');
  assert.equal(guessBookDetails('Ruchira-2_Class-7.zip').subject, 'sanskrit');
});

test('clean titles read well aloud', () => {
  assert.equal(cleanTitle('folder/03_The_Fun_They_Had.mp3'), '03 The Fun They Had');
  assert.equal(toAsciiDigits('१२'), '12');
});

const notes = [
  { id: 'a', time: 10, type: 'voice' },
  { id: 'b', time: 20, type: 'voice' },
  { id: 'c', time: 20.4, type: 'bookmark' },
  { id: 'd', time: 50, type: 'voice', deletedAt: 1 },
];

test('a note fires when playback passes its time', () => {
  assert.deepEqual(findNotesToTrigger(notes, 9.8, 10.05).map((n) => n.id), ['a']);
  assert.deepEqual(findNotesToTrigger(notes, 19.9, 20.5).map((n) => n.id), ['b', 'c']);
});

test('a note does not fire twice, after a seek, or when deleted', () => {
  assert.deepEqual(findNotesToTrigger(notes, 9.8, 10.05, { handled: new Set(['a']) }), []);
  assert.deepEqual(findNotesToTrigger(notes, 0, 30), [], 'a jump is not normal playback');
  assert.deepEqual(findNotesToTrigger(notes, 49.9, 50.2), [], 'deleted notes never fire');
  assert.deepEqual(findNotesToTrigger(notes, 12, 11), [], 'going backwards fires nothing');
});

test('starting exactly at a note time does not replay it straight away', () => {
  assert.deepEqual(findNotesToTrigger(notes, 10, 10.25), []);
});

test('at 3x speed the larger steps between checks still catch notes', () => {
  assert.deepEqual(findNotesToTrigger(notes, 8.5, 11.2, { rate: 3 }).map((n) => n.id), ['a']);
  assert.deepEqual(findNotesToTrigger(notes, 8.5, 11.2, { rate: 1 }), []);
});

test('next note and place before a note', () => {
  assert.equal(nextNoteAfter(notes, 10).id, 'b');
  assert.equal(nextNoteAfter(notes, 21), null);
  assert.equal(placeBeforeNote(2), 0);
  assert.equal(placeBeforeNote(65), 62);
});

test('times are written for the eye and for the ear', () => {
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(3725), '1:02:05');
  assert.equal(formatSpoken(725), '12 minutes 5 seconds');
  assert.equal(formatSpoken(61), '1 minute 1 second');
  assert.equal(formatSpoken(0), '0 seconds');
  assert.equal(formatSpoken(3600), '1 hour');
  assert.equal(formatSpoken(725, 'hi'), '12 मिनट 5 सेकंड');
});

test('speed stays between 0.5x and 3x', () => {
  assert.equal(clampSpeed(5), 3);
  assert.equal(clampSpeed(0.1), 0.5);
  assert.equal(clampSpeed('abc'), 1);
  assert.equal(nextSpeed(1, 1), 1.25);
  assert.equal(nextSpeed(3, 1), 3);
  assert.equal(nextSpeed(0.5, -1), 0.5);
  assert.equal(nextSpeed(1.1, -1), 1);
});

test('notes list follows book order: chapter order, then time', () => {
  const chapters = [{ id: 'c2', order: 1 }, { id: 'c1', order: 0 }];
  const list = [
    { id: 'x', chapterId: 'c2', time: 5 },
    { id: 'y', chapterId: 'c1', time: 90 },
    { id: 'z', chapterId: 'c1', time: 3 },
  ];
  assert.deepEqual(sortNotesInBookOrder(list, chapters).map((n) => n.id), ['z', 'y', 'x']);
});

test('moving a chapter renumbers the order', () => {
  const list = [{ id: 'a', order: 0 }, { id: 'b', order: 1 }, { id: 'c', order: 2 }];
  assert.deepEqual(moveItem(list, 2, -1).map((c) => `${c.id}${c.order}`), ['a0', 'c1', 'b2']);
  assert.equal(moveItem(list, 0, -1), null);
});

test('books group by class in number order', () => {
  const groups = groupBooksByClass([
    { title: 'B', classLevel: '10', subject: 'science' },
    { title: 'A', classLevel: '9', subject: 'english' },
    { title: 'C', classLevel: '', subject: 'other' },
  ]);
  assert.deepEqual(groups.map((g) => g.classLevel), ['9', '10', '']);
});

test('sleep timer fades out over the last seconds', () => {
  assert.equal(sleepFadeVolume(20000), 1);
  assert.equal(sleepFadeVolume(5000), 0.5);
  assert.equal(sleepFadeVolume(0), 0);
});

test('base64 round trip keeps every byte', () => {
  const bytes = new Uint8Array(70000).map((_, i) => (i * 7) % 256);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

const backup = {
  app: 'hashiya', format: 1,
  books: [{ id: 'b1', title: 'Science', classLevel: '8', subject: 'science', language: 'english' }],
  chapters: [{ id: 'c1', bookId: 'b1', title: 'Crop production', order: 0, fileName: 'ch1.mp3' }],
  notes: [
    { id: 'n1', bookId: 'b1', chapterId: 'c1', time: 12.5, type: 'voice', audio: 'AAAA', mimeType: 'audio/webm' },
    { id: 'n2', bookId: 'b1', chapterId: 'c1', time: 40, type: 'bookmark', audio: null },
  ],
};

test('backup files are checked before anything is restored', () => {
  assert.equal(validateBackup(backup).ok, true);
  assert.equal(validateBackup(null).error, 'errBackupNotJson');
  assert.equal(validateBackup({ ...backup, app: 'other' }).error, 'errBackupWrongApp');
  assert.equal(validateBackup({ ...backup, format: 99 }).error, 'errBackupNewer');
  assert.equal(validateBackup({ ...backup, notes: [{ id: 'x' }] }).error, 'errBackupDamaged');
});

test('restore onto an empty phone creates the book and chapter without audio', () => {
  const plan = planRestore(backup, { books: [], chapters: [], notes: [] });
  assert.equal(plan.newBooks.length, 1);
  assert.equal(plan.newChapters.length, 1);
  assert.equal(plan.newChapters[0].audioId, null);
  assert.equal(plan.notesToAdd.length, 2);
});

test('restore matches an existing book by its details and a chapter by its file name', () => {
  const existing = {
    books: [{ id: 'other-id', title: 'science ', classLevel: '8', subject: 'science', language: 'english' }],
    chapters: [{ id: 'local-c', bookId: 'other-id', title: 'Ch 1', order: 0, fileName: 'ch1.mp3', audioId: 'x' }],
    notes: [{ id: 'n2' }],
  };
  const plan = planRestore(backup, existing);
  assert.equal(plan.newBooks.length, 0);
  assert.equal(plan.newChapters.length, 0);
  assert.equal(plan.notesToAdd.length, 1, 'n2 is already there');
  assert.equal(plan.duplicates, 1);
  assert.equal(plan.notesToAdd[0].chapterId, 'local-c');
  assert.equal(plan.notesToAdd[0].bookId, 'other-id');
  assert.equal(bookKey(existing.books[0]), bookKey(backup.books[0]));
});
