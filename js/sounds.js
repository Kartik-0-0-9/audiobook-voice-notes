// Short sounds ("earcons") made in code as WAV files, so they work offline and
// play through a normal audio element (more reliable on locked phones than Web Audio).

function wav(segments, { rate = 22050, volume = 0.35 } = {}) {
  // segments: [{f: frequency Hz (0 = silence), ms}]
  const samples = [];
  for (const seg of segments) {
    const n = Math.round((seg.ms / 1000) * rate);
    for (let i = 0; i < n; i++) {
      const fade = Math.min(1, i / (rate * 0.008), (n - i) / (rate * 0.012));
      const v = seg.f ? Math.sin((2 * Math.PI * seg.f * i) / rate) * volume * fade : 0;
      samples.push(Math.max(-1, Math.min(1, v)));
    }
  }
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => dv.setInt16(44 + i * 2, Math.round(s * 32767), true));
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

let cache = null;
export function sounds() {
  if (!cache) {
    cache = {
      // Rising: recording starts now.
      recordStart: wav([{ f: 660, ms: 90 }, { f: 0, ms: 30 }, { f: 990, ms: 130 }]),
      // Falling: note saved.
      saved: wav([{ f: 990, ms: 90 }, { f: 0, ms: 30 }, { f: 660, ms: 130 }]),
      // Soft single tone: your note is about to play.
      noteAhead: wav([{ f: 880, ms: 160 }], { volume: 0.22 }),
      // Tiny tick: a bookmark was passed or added.
      tick: wav([{ f: 1320, ms: 45 }], { volume: 0.2 }),
      // Low double tone: something went wrong.
      error: wav([{ f: 330, ms: 140 }, { f: 0, ms: 50 }, { f: 260, ms: 200 }]),
      // Silence, used to unlock audio on phones after the first tap.
      silence: wav([{ f: 0, ms: 60 }]),
    };
  }
  return cache;
}

/** Play a sound on an audio element and resolve when it ends (or after a timeout). */
export function playSound(el, name) {
  return new Promise((resolve) => {
    const src = sounds()[name];
    if (!src) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; el.removeEventListener('ended', finish); el.removeEventListener('error', finish); resolve(); } };
    el.addEventListener('ended', finish);
    el.addEventListener('error', finish);
    setTimeout(finish, 1500);
    el.src = src;
    el.playbackRate = 1;
    const p = el.play();
    if (p && p.catch) p.catch(finish);
  });
}
