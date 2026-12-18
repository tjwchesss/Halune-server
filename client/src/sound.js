// Halune sounds:
// - group calls loop the whole ringtone track (assets/ring.wav)
// - private calls loop a shorter, slightly slower phrase of it (assets/ring-call.wav)
// - notification and send-text sounds are small synthesized tones
// - the other small sounds are short slices of the track
import groupRingUrl from './assets/ring.wav';
import callRingUrl from './assets/ring-call.wav';

let ctx = null;
const bufferPromises = new Map();

// The ring that should be playing now: null, 'group' or 'call'.
let ringWanted = null;
let ringToken = 0;
let ring = null; // { kind, source, gain }

function getCtx() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

function loadBuffer(key, url) {
  const audio = getCtx();
  if (!audio) return null;
  if (!bufferPromises.has(key)) {
    const pending = fetch(url)
      .then((res) => res.arrayBuffer())
      .then((data) => new Promise((resolve, reject) => audio.decodeAudioData(data, resolve, reject)))
      .catch(() => null);
    bufferPromises.set(key, pending);
  }
  return bufferPromises.get(key);
}

/**
 * Play a short slice of the track.
 * from and duration are in seconds of the clip; rate changes the pitch/speed.
 */
function playSlice(from, duration, { rate = 1, volume = 1 } = {}) {
  const audio = getCtx();
  if (!audio) return;
  const pending = loadBuffer('group', groupRingUrl);
  if (!pending) return;
  pending.then((buffer) => {
    if (!buffer) return;
    try {
      const start = Math.max(0, Math.min(from, buffer.duration - 0.05));
      const len = Math.max(0.05, Math.min(duration, buffer.duration - start));
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const gain = audio.createGain();
      const t0 = audio.currentTime;
      const outDur = len / rate;
      const vol = Math.max(0.0002, volume);
      const attack = Math.min(0.015, outDur / 4);
      const release = Math.min(0.07, outDur / 3);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + attack);
      gain.gain.setValueAtTime(vol, t0 + Math.max(attack, outDur - release));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + outDur);
      source.connect(gain);
      gain.connect(audio.destination);
      source.start(t0, start, len);
    } catch {
      // Sound is optional.
    }
  });
}

function stopCurrentRing() {
  const entry = ring;
  ring = null;
  if (!entry) return;
  try {
    entry.source.onended = null;
  } catch {
    // Ignore.
  }
  try {
    const audio = getCtx();
    if (audio && entry.gain) {
      const t = audio.currentTime;
      entry.gain.gain.cancelScheduledValues(t);
      entry.gain.gain.setValueAtTime(Math.max(0.0001, entry.gain.gain.value), t);
      entry.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      entry.source.stop(t + 0.13);
    } else {
      entry.source.stop();
    }
  } catch {
    // Already stopped.
  }
}

/**
 * Start the looping ringtone.
 * kind = 'group' plays the full track; kind = 'call' plays the shorter private-call phrase.
 * Safe to call many times: the ring only changes when the kind changes.
 */
export function startRingSound(kind = 'group') {
  const audio = getCtx();
  if (!audio) return;
  if (ringWanted === kind) return; // Already playing or loading this ring.
  ringWanted = kind;
  const token = ++ringToken;
  if (ring) stopCurrentRing();
  const pending = kind === 'call' ? loadBuffer('call', callRingUrl) : loadBuffer('group', groupRingUrl);
  if (!pending) return;
  pending.then((buffer) => {
    if (!buffer) return;
    // A stop (or a different ring) happened while the sound was loading.
    if (ringWanted !== kind || token !== ringToken || ring) return;
    try {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = audio.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(audio.destination);
      const entry = { kind, source, gain };
      source.onended = () => {
        if (ring === entry) ring = null;
      };
      source.start();
      ring = entry;
    } catch {
      // Sound is optional.
    }
  });
}

/** Stop the looping ringtone and cancel any ring that is still loading. */
export function stopRingSound() {
  ringWanted = null;
  ringToken += 1;
  stopCurrentRing();
}

/** Play the private call ring one time, for the sound test buttons in Settings. */
export function playCallRingPreview() {
  const audio = getCtx();
  if (!audio) return;
  const pending = loadBuffer('call', callRingUrl);
  if (!pending) return;
  pending.then((buffer) => {
    if (!buffer) return;
    try {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      const gain = audio.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(audio.destination);
      source.start();
    } catch {
      // Sound is optional.
    }
  });
}

/** Play the group call ringtone one time, for the sound test buttons in Settings. */
export function playRingPreview() {
  const audio = getCtx();
  if (!audio) return;
  const pending = loadBuffer('group', groupRingUrl);
  if (!pending) return;
  pending.then((buffer) => {
    if (!buffer) return;
    try {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      const gain = audio.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(audio.destination);
      source.start();
    } catch {
      // Sound is optional.
    }
  });
}

// Small synthesized tone for the notification and send-text sounds.
function tone(freq, startOffset, duration, volume = 0.05, type = 'sine') {
  const audio = getCtx();
  if (!audio) return;
  try {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const t0 = audio.currentTime + startOffset;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  } catch {
    // Sound is optional.
  }
}

// Old notification chime.
export function playMessageSound() {
  tone(740, 0, 0.12, 0.045);
  tone(988, 0.085, 0.16, 0.04);
}

// Old send-text sound.
export function playSendSound() {
  tone(620, 0, 0.07, 0.025);
}

// 1:1 call ring: a shorter, slightly slower phrase of the group call track.
export function playCallRingSound() {
  startRingSound('call');
}

export const playRingSound = playCallRingSound;

// Group call ring: the full track.
export function playGroupRingSound() {
  startRingSound('group');
}

export function playCallConnectSound() {
  playSlice(1.5, 0.85, { volume: 0.95 });
}

export function playLeaveSound() {
  playSlice(5.15, 0.8, { volume: 0.85 });
}

// Short feedback sound for the mute button. muted = true means you just muted.
export function playMuteSound(muted) {
  if (muted) playSlice(1.95, 0.35, { rate: 0.8, volume: 0.8 });
  else playSlice(1.95, 0.35, { rate: 1.25, volume: 0.8 });
}

// Short feedback sound for the deafen button. deafened = true means you just deafened.
export function playDeafenSound(deafened) {
  if (deafened) playSlice(3.85, 0.35, { rate: 0.8, volume: 0.8 });
  else playSlice(3.85, 0.35, { rate: 1.25, volume: 0.8 });
}

export function unlockAudio() {
  getCtx();
  loadBuffer('group', groupRingUrl);
  loadBuffer('call', callRingUrl);
}
