// The playback engine: one audio element for the book, one for notes and sounds.
// It knows nothing about the page layout; the UI listens to its events.
import {
  clampSpeed, findNotesToTrigger, SKIP_SECONDS, sleepFadeVolume,
} from './logic.js';
import { playSound } from './sounds.js';

export class Engine extends EventTarget {
  /**
   * deps: {
   *   loadChapterBlob(chapter) -> Promise<Blob|null>,
   *   loadNoteBlob(note) -> Promise<Blob|null>,
   *   saveProgress(bookId, chapterId, time),
   *   settings() -> {autoNotes, beepBeforeNotes, speed}
   * }
   */
  constructor(bookEl, noteEl, deps) {
    super();
    this.el = bookEl;
    this.fx = noteEl;
    this.deps = deps;
    this.book = null;
    this.chapters = [];
    this.index = -1;
    this.notes = []; // all live notes of the open book
    this.handled = new Set();
    this.lastTime = 0;
    this.mode = 'idle'; // idle | playing | paused | note | recording
    this.noteQueue = [];
    this.currentNote = null;
    this.notePaused = false;
    this.noteGen = 0;
    this.resumeAfterNotes = false;
    this.objectUrl = null;
    this.noteUrl = null;
    this.sleepEndAt = 0; // ms timestamp, 0 = off
    this.sleepEndOfChapter = false;
    this.lastProgressSave = 0;
    this.loadError = null;
    this._wire();
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  get chapter() { return this.chapters[this.index] || null; }
  get time() { return this.el.currentTime || 0; }
  get duration() { const d = this.el.duration; return Number.isFinite(d) ? d : (this.chapter && this.chapter.duration) || 0; }
  get isPlaying() { return this.mode === 'playing'; }

  _wire() {
    const el = this.el;
    el.preservesPitch = true;
    el.mozPreservesPitch = true;
    el.webkitPreservesPitch = true;
    el.addEventListener('timeupdate', () => this._tick());
    el.addEventListener('seeking', () => { this.lastTime = el.currentTime; this.handled.clear(); });
    el.addEventListener('ended', () => this._onEnded());
    el.addEventListener('play', () => { if (this.mode !== 'note' && this.mode !== 'recording') this._setMode('playing'); });
    el.addEventListener('pause', () => {
      if (this.mode === 'playing') this._setMode('paused');
      this._saveProgress(true);
    });
    el.addEventListener('error', () => {
      if (!el.getAttribute('src')) return;
      this.loadError = 'cannotPlay';
      this._setMode('paused');
      this.emit('error', { code: 'cannotPlay', chapter: this.chapter });
    });
    el.addEventListener('loadedmetadata', () => { this._updatePositionState(); this.emit('time'); });
    el.addEventListener('ratechange', () => this._updatePositionState());
    setInterval(() => { if (this.mode === 'playing') this._tick(); }, 250);
    setInterval(() => this._sleepTick(), 500);
    this._setupMediaSession();
  }

  _setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = (mode === 'playing' || (mode === 'note' && !this.notePaused)) ? 'playing' : (this.chapter ? 'paused' : 'none');
      } catch { /* ignore */ }
    }
    this.emit('state', { mode });
  }

  // ---------- Opening books and chapters ----------

  async openBook(book, chapters, notes, { chapterId = null, time = 0, autoplay = false, quiet = false } = {}) {
    this.stopNotes();
    this.book = book;
    this.chapters = [...chapters].sort((a, b) => a.order - b.order);
    this.notes = notes.filter((n) => !n.deletedAt);
    let idx = chapterId ? this.chapters.findIndex((c) => c.id === chapterId) : 0;
    if (idx < 0) { idx = 0; time = 0; }
    await this.loadChapter(idx, time, autoplay, quiet);
  }

  setNotes(notes) {
    this.notes = notes.filter((n) => !n.deletedAt);
  }

  updateChapters(chapters) {
    const current = this.chapter && this.chapter.id;
    this.chapters = [...chapters].sort((a, b) => a.order - b.order);
    const i = this.chapters.findIndex((c) => c.id === current);
    if (i >= 0) this.index = i;
    this.emit('chapter', { chapter: this.chapter });
  }

  async loadChapter(index, time = 0, autoplay = false, quiet = false) {
    if (index < 0 || index >= this.chapters.length) return false;
    this._saveProgress(true);
    this.index = index;
    this.handled.clear();
    this.loadError = null;
    this.loading = true;
    this.pendingTime = null;
    const ch = this.chapter;
    this.el.pause();
    if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); this.objectUrl = null; }
    let blob = null;
    try { blob = await this.deps.loadChapterBlob(ch); } catch { blob = null; }
    if (!blob) {
      this.loading = false;
      this.el.removeAttribute('src');
      this.el.load();
      this.loadError = 'missingAudio';
      this._setMode('paused');
      this.emit('chapter', { chapter: ch });
      if (!quiet) this.emit('error', { code: 'missingAudio', chapter: ch });
      return false;
    }
    this.objectUrl = URL.createObjectURL(blob);
    this.el.src = this.objectUrl;
    this.el.playbackRate = clampSpeed(this.deps.settings().speed);
    this.el.defaultPlaybackRate = this.el.playbackRate;
    await new Promise((resolve) => {
      const done = () => { this.el.removeEventListener('loadedmetadata', done); this.el.removeEventListener('error', done); resolve(); };
      this.el.addEventListener('loadedmetadata', done);
      this.el.addEventListener('error', done);
      setTimeout(done, 8000);
    });
    this.loading = false;
    if (this.loadError) { this.emit('chapter', { chapter: ch }); return false; }
    // A seek pressed while the chapter was still loading wins over the start time.
    const wanted = this.pendingTime != null ? this.pendingTime : time;
    this.pendingTime = null;
    const safeTime = Math.max(0, Math.min(wanted || 0, Math.max(0, this.duration - 1)));
    try { this.el.currentTime = safeTime; } catch { /* ignore */ }
    this.lastTime = safeTime;
    this._updateMetadata();
    if (this.mode === 'idle') this._setMode('paused');
    this.emit('chapter', { chapter: ch });
    this.emit('time');
    if (autoplay) await this.play();
    return true;
  }

  // ---------- Transport ----------

  async play() {
    if (this.mode === 'recording') return;
    if (this.mode === 'note') { this.resumeNote(); return; }
    if (!this.chapter) return;
    if (this.loadError) { this.emit('error', { code: this.loadError, chapter: this.chapter }); return; }
    this.el.playbackRate = clampSpeed(this.deps.settings().speed);
    try {
      await this.el.play();
      this._setMode('playing');
    } catch (e) {
      if (e && e.name === 'NotAllowedError') this.emit('error', { code: 'tapToPlay' });
      else if (e && e.name !== 'AbortError') this.emit('error', { code: 'cannotPlay', chapter: this.chapter });
    }
  }

  pause() {
    if (this.mode === 'note') { this.pauseNote(); return; }
    this.el.pause();
    if (this.mode === 'playing') this._setMode('paused');
  }

  toggle() {
    if (this.mode === 'note') { if (this.notePaused) this.resumeNote(); else this.pauseNote(); return; }
    if (this.mode === 'playing') this.pause(); else this.play();
  }

  skip(seconds) {
    if (!this.chapter || this.loadError) return;
    if (this.mode === 'note') return;
    if (this.loading) { this.pendingTime = Math.max(0, (this.pendingTime ?? 0) + seconds); return; }
    const t = Math.max(0, Math.min(this.duration || 0, this.time + seconds));
    this.seek(t);
  }

  seek(t) {
    if (!this.chapter || this.loadError) return;
    if (this.loading) { this.pendingTime = Math.max(0, t); return; }
    try { this.el.currentTime = Math.max(0, t); } catch { /* ignore */ }
    this.lastTime = this.el.currentTime;
    this.handled.clear();
    this._updatePositionState();
    this._saveProgress(true);
    this.emit('time');
  }

  async goToChapter(index, time = 0) {
    const wasPlaying = this.mode === 'playing';
    this.stopNotes(false);
    return this.loadChapter(index, time, wasPlaying);
  }

  async nextChapter() {
    if (this.index + 1 >= this.chapters.length) { this.emit('bookend'); return false; }
    return this.goToChapter(this.index + 1, 0);
  }

  async prevChapter() {
    if (this.index <= 0) { this.seek(0); this.emit('bookstart'); return false; }
    return this.goToChapter(this.index - 1, 0);
  }

  setRate(rate) {
    const r = clampSpeed(rate);
    this.el.playbackRate = r;
    this.el.defaultPlaybackRate = r;
    this.el.preservesPitch = true;
    this._updatePositionState();
  }

  // ---------- Notes playback ----------

  _tick() {
    if (this.mode !== 'playing' || !this.chapter) return;
    const cur = this.el.currentTime;
    // At the very start of a chapter, count from just before 0, so a note at 0:00 plays too.
    const prev = this.lastTime < 0.05 ? -1 : this.lastTime;
    this.lastTime = cur;
    this.emit('time');
    this._saveProgress(false);
    if (!this.deps.settings().autoNotes) return;
    const chNotes = this.notes.filter((n) => n.chapterId === this.chapter.id);
    const hits = findNotesToTrigger(chNotes, prev, cur, { rate: this.el.playbackRate, handled: this.handled });
    this._handleHits(hits);
  }

  _handleHits(hits) {
    if (!hits.length) return false;
    hits.forEach((n) => this.handled.add(n.id));
    const voice = hits.filter((n) => n.type === 'voice');
    const marks = hits.filter((n) => n.type !== 'voice');
    if (marks.length && !voice.length && this.deps.settings().beepBeforeNotes) {
      playSound(this.fx, 'tick');
      this.emit('bookmarkpassed', { notes: marks });
    }
    if (voice.length) { this.playNotes(voice, { resume: true }); return true; }
    return false;
  }

  /** Play one or more voice notes, then go back to the book if it was playing. */
  async playNotes(list, { resume = true } = {}) {
    if (this.mode === 'recording' || !list.length) return;
    const gen = ++this.noteGen;
    this._skipCurrent = false;
    if (this.mode !== 'note') this.resumeAfterNotes = resume && this.mode === 'playing';
    this.el.pause();
    this.noteQueue = [...list];
    this.notePaused = false;
    this._setMode('note');
    while (this.noteQueue.length && gen === this.noteGen) {
      const n = this.noteQueue.shift();
      this.currentNote = n;
      this.emit('noteplay', { note: n });
      if (this.deps.settings().beepBeforeNotes) await playSound(this.fx, 'noteAhead');
      if (gen !== this.noteGen) return;
      if (this._skipCurrent) { this._skipCurrent = false; continue; }
      const ok = await this._playNoteAudio(n, gen);
      if (!ok && gen === this.noteGen) this.emit('error', { code: 'noteCannotPlay', note: n });
    }
    if (gen !== this.noteGen) return;
    this._finishNotes();
  }

  async _playNoteAudio(note, gen) {
    let blob = null;
    try { blob = await this.deps.loadNoteBlob(note); } catch { blob = null; }
    if (!blob || gen !== this.noteGen) return gen !== this.noteGen;
    if (this.noteUrl) URL.revokeObjectURL(this.noteUrl);
    this.noteUrl = URL.createObjectURL(blob);
    return new Promise((resolve) => {
      const fx = this.fx;
      const cleanup = () => { fx.removeEventListener('ended', onEnd); fx.removeEventListener('error', onErr); this._noteResolve = null; };
      const onEnd = () => { cleanup(); resolve(true); };
      const onErr = () => { cleanup(); resolve(false); };
      this._noteResolve = () => { cleanup(); resolve(true); };
      fx.addEventListener('ended', onEnd);
      fx.addEventListener('error', onErr);
      fx.src = this.noteUrl;
      fx.playbackRate = 1;
      const p = fx.play();
      if (p && p.catch) p.catch((e) => { if (e && e.name !== 'AbortError') onErr(); });
    });
  }

  _finishNotes() {
    this.currentNote = null;
    this.noteQueue = [];
    this.notePaused = false;
    this.emit('notedone');
    if (this.resumeAfterNotes) {
      this.resumeAfterNotes = false;
      this.mode = 'paused';
      this.play();
    } else {
      this._setMode('paused');
    }
  }

  skipNote() {
    if (this.mode !== 'note') return;
    try { this.fx.pause(); } catch { /* ignore */ }
    if (this._noteResolve) this._noteResolve();
    else this._skipCurrent = true; // still on the beep: skip this note once the beep ends
  }

  replayNote() {
    if (this.mode !== 'note' || !this.currentNote) return;
    try { this.fx.currentTime = 0; this.fx.play(); this.notePaused = false; this._setMode('note'); this.emit('state', { mode: 'note' }); } catch { /* ignore */ }
  }

  pauseNote() { if (this.mode === 'note') { this.fx.pause(); this.notePaused = true; this.emit('state', { mode: 'note' }); } }
  resumeNote() { if (this.mode === 'note') { this.fx.play().catch(() => {}); this.notePaused = false; this.emit('state', { mode: 'note' }); } }

  /** Stop any note playback without resuming the book. */
  stopNotes(emit = true) {
    if (this.mode !== 'note') return;
    this.noteGen++;
    try { this.fx.pause(); } catch { /* ignore */ }
    if (this._noteResolve) this._noteResolve();
    this.resumeAfterNotes = false;
    this.currentNote = null;
    this.noteQueue = [];
    this.notePaused = false;
    this._setMode('paused');
    if (emit) this.emit('notedone');
  }

  // ---------- Recording hand-off ----------

  /** Pause everything for a recording. Returns what was playing so it can resume. */
  beginRecording() {
    const wasPlaying = this.mode === 'playing' || (this.mode === 'note' && this.resumeAfterNotes);
    this.stopNotes(false);
    this.el.pause();
    this._setMode('recording');
    return { wasPlaying, chapterId: this.chapter ? this.chapter.id : null, time: this.time };
  }

  endRecording(resume) {
    this.mode = 'paused';
    this._setMode('paused');
    // The note just recorded sits exactly here; don't play it straight back.
    if (this.chapter) {
      for (const n of this.notes) if (n.chapterId === this.chapter.id && Math.abs(n.time - this.time) < 0.6) this.handled.add(n.id);
    }
    this.lastTime = this.time;
    if (resume) this.play();
  }

  async _onEnded() {
    if (this.mode === 'note' || this.mode === 'recording') return;
    const ch = this.chapter;
    if (ch && this.deps.settings().autoNotes) {
      const chNotes = this.notes.filter((n) => n.chapterId === ch.id && n.type === 'voice');
      // Every note still ahead of the last place heard, including any past the end of a
      // shorter replacement file, plays before the next chapter.
      const hits = findNotesToTrigger(chNotes, this.lastTime < 0.05 ? -1 : this.lastTime, 1e9, { maxGap: Infinity, handled: this.handled });
      if (hits.length) {
        hits.forEach((n) => this.handled.add(n.id));
        this.resumeAfterNotes = false;
        this.mode = 'playing';
        await this.playNotes(hits, { resume: false });
      }
    }
    this._saveProgress(true);
    if (this.sleepEndOfChapter) {
      this.cancelSleep();
      this._setMode('paused');
      this.emit('sleepstopped');
      return;
    }
    if (this.index + 1 < this.chapters.length) {
      await this.loadChapter(this.index + 1, 0, true);
    } else {
      this._setMode('paused');
      this.emit('bookend');
    }
  }

  // ---------- Sleep timer ----------

  setSleep(minutes) {
    this.el.volume = 1;
    if (minutes === -1) { this.sleepEndOfChapter = true; this.sleepEndAt = 0; }
    else if (minutes > 0) { this.sleepEndOfChapter = false; this.sleepEndAt = Date.now() + minutes * 60000; }
    else this.cancelSleep();
    this.emit('sleep');
  }

  /** For tests: end the sleep timer after some seconds. */
  setSleepSeconds(seconds) { this.sleepEndOfChapter = false; this.sleepEndAt = Date.now() + seconds * 1000; this.emit('sleep'); }

  cancelSleep() { this.sleepEndAt = 0; this.sleepEndOfChapter = false; this.el.volume = 1; this.emit('sleep'); }

  sleepRemainingMs() { return this.sleepEndAt ? Math.max(0, this.sleepEndAt - Date.now()) : 0; }

  _sleepTick() {
    if (!this.sleepEndAt) return;
    const left = this.sleepEndAt - Date.now();
    this.el.volume = sleepFadeVolume(left) || 0.0001;
    if (left <= 0) {
      this.sleepEndAt = 0;
      this.stopNotes(false);
      this.el.pause();
      this.el.volume = 1;
      this._setMode('paused');
      this.emit('sleep');
      this.emit('sleepstopped');
    }
  }

  // ---------- Progress, metadata, lock screen ----------

  _saveProgress(force) {
    if (!this.book || !this.chapter || this.loadError) return;
    const now = Date.now();
    if (!force && now - this.lastProgressSave < 5000) return;
    this.lastProgressSave = now;
    try { this.deps.saveProgress(this.book.id, this.chapter.id, this.time); } catch { /* ignore */ }
  }

  saveNow() { this._saveProgress(true); }

  _updateMetadata() {
    if (!('mediaSession' in navigator) || !this.chapter) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: this.chapter.title,
        artist: this.book ? this.book.title : '',
        album: this.deps.albumText ? this.deps.albumText(this.book) : '',
        artwork: [
          { src: new URL('icons/icon-192.png', document.baseURI).href, sizes: '192x192', type: 'image/png' },
          { src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' },
        ],
      });
    } catch { /* ignore */ }
    this._updatePositionState();
  }

  _updatePositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const d = this.el.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    try {
      navigator.mediaSession.setPositionState({ duration: d, playbackRate: this.el.playbackRate || 1, position: Math.min(d, this.el.currentTime || 0) });
    } catch { /* ignore */ }
  }

  _setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* not supported */ } };
    set('play', () => this.play());
    set('pause', () => this.pause());
    set('stop', () => this.pause());
    set('seekbackward', (d) => this.skip(-((d && d.seekOffset) || SKIP_SECONDS)));
    set('seekforward', (d) => this.skip((d && d.seekOffset) || SKIP_SECONDS));
    set('previoustrack', () => { if (this.mode === 'note') this.replayNote(); else this.prevChapter(); });
    set('nexttrack', () => { if (this.mode === 'note') this.skipNote(); else this.nextChapter(); });
    set('seekto', (d) => { if (d && Number.isFinite(d.seekTime)) this.seek(d.seekTime); });
  }
}
