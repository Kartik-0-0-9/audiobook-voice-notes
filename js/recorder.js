// Voice note recording with MediaRecorder. Errors come back as codes the UI explains.

export class RecorderError extends Error {
  constructor(code, cause) { super(code); this.code = code; this.cause = cause; }
}

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/aac'];

export function recordingSupported() {
  return !!(globalThis.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export function pickMimeType() {
  if (!globalThis.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function mapError(e) {
  const name = e && e.name;
  if (!globalThis.isSecureContext) return new RecorderError('insecure', e);
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return new RecorderError('blocked', e);
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return new RecorderError('noMic', e);
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return new RecorderError('busy', e);
  return new RecorderError('failed', e);
}

export class NoteRecorder {
  constructor() {
    this.stream = null;
    this.rec = null;
    this.chunks = [];
    this.startedAt = 0;
    this.mimeType = '';
    this.onchunk = null; // (blob, seq) => void : each second of audio as it is made
    this.oninterrupt = null; // () => void : the microphone was taken away (a call, unplugged)
  }

  get active() { return !!this.rec && this.rec.state !== 'inactive'; }

  /** Ask for the microphone. Call before the start beep so a permission prompt comes first. */
  async open() {
    if (!recordingSupported()) throw new RecorderError(globalThis.isSecureContext === false ? 'insecure' : 'unsupported');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      throw mapError(e);
    }
  }

  start() {
    if (!this.stream) throw new RecorderError('failed');
    this.chunks = [];
    const mimeType = pickMimeType();
    try {
      this.rec = mimeType ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 32000 }) : new MediaRecorder(this.stream);
    } catch (e) {
      try { this.rec = new MediaRecorder(this.stream); } catch (e2) { this.close(); throw new RecorderError('unsupported', e2); }
    }
    this.mimeType = this.rec.mimeType || mimeType || 'audio/webm';
    let seq = 0;
    this.rec.ondataavailable = (ev) => {
      if (!ev.data || !ev.data.size) return;
      this.chunks.push(ev.data);
      if (this.onchunk) { try { this.onchunk(ev.data, seq++); } catch { /* ignore */ } }
    };
    this.rec.onerror = () => { if (this.oninterrupt) this.oninterrupt(); };
    for (const track of this.stream.getTracks()) {
      track.addEventListener('ended', () => { if (this.oninterrupt && this.active) this.oninterrupt(); });
    }
    this.rec.start(1000); // keep chunks coming so a crash loses at most a second
    this.startedAt = performance.now();
  }

  elapsedSeconds() { return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0; }

  /** Stop and return {blob, mimeType, duration}. Always releases the microphone. */
  stop() {
    return new Promise((resolve) => {
      const duration = this.elapsedSeconds();
      const finish = () => {
        const blob = new Blob(this.chunks, { type: this.mimeType });
        this.close();
        resolve({ blob, mimeType: this.mimeType, duration });
      };
      if (!this.rec || this.rec.state === 'inactive') { finish(); return; }
      this.rec.onstop = finish;
      try { this.rec.requestData(); } catch { /* ignore */ }
      try { this.rec.stop(); } catch { finish(); }
    });
  }

  cancel() {
    try { if (this.rec && this.rec.state !== 'inactive') { this.rec.onstop = null; this.rec.stop(); } } catch { /* ignore */ }
    this.close();
  }

  close() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.rec = null;
    this.startedAt = 0;
  }
}
