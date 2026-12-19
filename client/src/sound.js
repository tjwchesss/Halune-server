// Halune sounds:
// - group calls loop the whole ringtone track (assets/ring.wav)
// - private calls loop a shorter, slightly slower phrase of it (assets/ring-call.wav)
// - notification and send-text sounds are small synthesized tones
// - the other small sounds are short slices of the track
// - in December the notification, send and call ring sounds are Christmas sounds
// - in October the notification, send and call ring sounds are Halloween sounds
import groupRingUrl from './assets/ring.wav';
import callRingUrl from './assets/ring-call.wav';
import { seasonNow } from './holidays.js';

let ctx = null;
const bufferPromises = new Map();

// The ring that should be playing now: null, 'group' or 'call'.
let ringWanted = null;
let ringToken = 0;
let ring = null; // { kind, source, gain }

// Holiday ring loop state.
let seasonRingActive = null; // null, 'call' or 'group'
let seasonRingTimer = null;
let seasonBus = null; // gain node for the holiday ring; cut on stop so no notes are left over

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

/** The holiday sound set for today: 'christmas', 'halloween' or null. */
export function holidaySoundNow(date = new Date()) {
  const season = seasonNow(date);
  return season ? season.holiday : null;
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

// ---------- holiday sounds (synthesized, no audio files) ----------

// The output for a seasonal sound: the ring bus if one is given, else the speakers.
function outNode(out) {
  const audio = getCtx();
  if (!audio) return null;
  return out || audio.destination;
}

// A single tone with a frequency glide, used for the holiday sounds.
function toneGlide(freqStart, freqEnd, startOffset, duration, volume = 0.05, type = 'sine', out = null) {
  const audio = getCtx();
  if (!audio) return;
  const dest = outNode(out);
  if (!dest) return;
  try {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const t0 = audio.currentTime + startOffset;
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t0);
    if (freqEnd && freqEnd !== freqStart) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  } catch {
    // Sound is optional.
  }
}

// Bell note: a sine tone with a quiet higher partial.
function bell(freq, startOffset, duration, volume = 0.05, out = null) {
  tone(freq, startOffset, duration, volume, 'sine', out);
  tone(freq * 2, startOffset, duration * 0.6, volume * 0.32, 'sine', out);
  tone(freq * 3, startOffset, duration * 0.35, volume * 0.14, 'sine', out);
}

// Organ-like note for the Halloween ring.
function organ(freq, startOffset, duration, volume = 0.05, out = null) {
  tone(freq, startOffset, duration, volume, 'triangle', out);
  tone(freq * 0.5, startOffset, duration, volume * 0.35, 'sawtooth', out);
  tone(freq * 2, startOffset, duration * 0.8, volume * 0.18, 'sine', out);
}

// Sleighbells: a fast shake of many tiny, high, bright bells.
const SLEIGH_FREQS = [2637, 3136, 3520, 4186, 2794, 3951, 3322, 4699];
function sleighBells(startOffset = 0, duration = 0.45, volume = 0.03) {
  const audio = getCtx();
  if (!audio) return;
  try {
    const hits = Math.max(5, Math.round(duration / 0.032));
    for (let i = 0; i < hits; i++) {
      const t = startOffset + (i / hits) * duration;
      const freq = SLEIGH_FREQS[i % SLEIGH_FREQS.length] * (i % 2 ? 1.03 : 0.98);
      const env = i < 2 ? 0.6 + i * 0.2 : i > hits - 3 ? (hits - i) / 3 : 1;
      tone(freq, t, 0.05 + (i % 3) * 0.012, volume * env, 'sine');
      tone(freq * 1.5, t, 0.035, volume * env * 0.4, 'triangle');
    }
  } catch {
    // Sound is optional.
  }
}

// Bright Christmas bell notes (C major arpeggio, no song melody).
const NOTE = {
  G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98, A6: 1760,
};
const CHRISTMAS_SHORT = [
  [NOTE.E6, 0.22, 0.05],
  [NOTE.G6, 0.22, 0.05],
  [NOTE.C6, 0.22, 0.05],
  [NOTE.E6, 0.22, 0.05],
  [NOTE.D6, 0.24, 0.05],
  [NOTE.G6, 0.5, 0.055],
];
const CHRISTMAS_FULL = [
  ...CHRISTMAS_SHORT,
  [NOTE.A6, 0.22, 0.05],
  [NOTE.G6, 0.22, 0.05],
  [NOTE.E6, 0.22, 0.05],
  [NOTE.C6, 0.24, 0.05],
  [NOTE.D6, 0.22, 0.05],
  [NOTE.E6, 0.22, 0.05],
  [NOTE.G6, 0.3, 0.05],
  [NOTE.C6, 0.6, 0.055],
];

const HALLOWEEN_SHORT = [
  [NOTE.A3, 0.42, 0.055],
  [NOTE.C4, 0.42, 0.05],
  [NOTE.E4, 0.42, 0.05],
  [NOTE.Ds4, 0.55, 0.055],
];
const HALLOWEEN_FULL = [
  ...HALLOWEEN_SHORT,
  [NOTE.E4, 0.4, 0.05],
  [NOTE.C4, 0.4, 0.05],
  [NOTE.A3, 0.45, 0.05],
  [NOTE.Gs3, 0.62, 0.055],
];

function stopSeasonRing() {
  seasonRingActive = null;
  if (seasonRingTimer) {
    clearTimeout(seasonRingTimer);
    seasonRingTimer = null;
  }
  const bus = seasonBus;
  seasonBus = null;
  if (!bus) return;
  try {
    const audio = getCtx();
    if (audio) {
      const t = audio.currentTime;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(0.0001, t + 0.05);
    }
    setTimeout(() => {
      try { bus.disconnect(); } catch { /* Already gone. */ }
    }, 180);
  } catch {
    // Ignore.
  }
}

function startSeasonRing(kind, holiday) {
  stopSeasonRing();
  const audio = getCtx();
  if (!audio) return;
  const bus = audio.createGain();
  bus.gain.value = 1;
  bus.connect(audio.destination);
  seasonBus = bus;
  seasonRingActive = kind;
  const notes = holiday === 'christmas'
    ? (kind === 'call' ? CHRISTMAS_SHORT : CHRISTMAS_FULL)
    : (kind === 'call' ? HALLOWEEN_SHORT : HALLOWEEN_FULL);
  const gap = holiday === 'christmas' ? 0.85 : 0.8;
  const playCycle = () => {
    if (seasonRingActive !== kind || seasonBus !== bus) return;
    let t = 0;
    for (const [freq, dur, vol] of notes) {
      if (holiday === 'christmas') bell(freq, t, dur + 0.12, vol, bus);
      else organ(freq, t, dur + 0.08, vol, bus);
      t += dur;
    }
    seasonRingTimer = setTimeout(playCycle, Math.round((t + gap) * 1000));
  };
  playCycle();
}

/**
 * Start the looping ringtone.
 * kind = 'group' plays the full track; kind = 'call' plays the shorter private-call phrase.
 * In December and October it plays the holiday ring for that month instead.
 * Safe to call many times: the ring only changes when the kind changes.
 */
export function startRingSound(kind = 'group') {
  const audio = getCtx();
  if (!audio) return;
  const holiday = holidaySoundNow();
  if (holiday) {
    if (ringWanted === kind && seasonRingActive === kind) return; // Already playing this ring.
    ringWanted = kind;
    ringToken += 1; // Cancel any normal ring that is still loading.
    if (ring) stopCurrentRing();
    startSeasonRing(kind, holiday);
    return;
  }
  if (seasonRingActive) stopSeasonRing();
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
  stopSeasonRing();
}

/** Play the private call ring one time, for the sound test buttons in Settings. */
export function playCallRingPreview() {
  const holiday = holidaySoundNow();
  if (holiday) {
    startRingSound('call');
    setTimeout(() => {
      if (ringWanted === 'call') stopRingSound();
    }, 4000);
    return;
  }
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
  const holiday = holidaySoundNow();
  if (holiday) {
    startRingSound('group');
    setTimeout(() => {
      if (ringWanted === 'group') stopRingSound();
    }, 4500);
    return;
  }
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
function tone(freq, startOffset, duration, volume = 0.05, type = 'sine', out = null) {
  const audio = getCtx();
  if (!audio) return;
  const dest = outNode(out);
  if (!dest) return;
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
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  } catch {
    // Sound is optional.
  }
}

// Old notification chime. Holiday chimes in December and October.
export function playMessageSound() {
  const holiday = holidaySoundNow();
  if (holiday === 'christmas') {
    // A sleighbell shake, then two bright chime notes.
    sleighBells(0, 0.34, 0.034);
    bell(NOTE.E6, 0.16, 0.3, 0.042);
    bell(NOTE.C6, 0.3, 0.42, 0.045);
    return;
  }
  if (holiday === 'halloween') {
    // A low ghostly fall and a quiet high wobble.
    toneGlide(392, 233, 0, 0.42, 0.045, 'sawtooth');
    toneGlide(783, 622, 0.06, 0.3, 0.025, 'triangle');
    return;
  }
  tone(740, 0, 0.12, 0.045);
  tone(988, 0.085, 0.16, 0.04);
}

// Old send-text sound. Holiday send sounds in December and October.
export function playSendSound() {
  const holiday = holidaySoundNow();
  if (holiday === 'christmas') {
    // A quick sleighbell shake with one light chime.
    sleighBells(0, 0.16, 0.03);
    bell(NOTE.G6, 0.02, 0.16, 0.028);
    return;
  }
  if (holiday === 'halloween') {
    toneGlide(247, 175, 0, 0.16, 0.03, 'triangle');
    return;
  }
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
  const holiday = holidaySoundNow();
  if (holiday === 'christmas') {
    bell(NOTE.E6, 0, 0.22, 0.045);
    bell(NOTE.G6, 0.1, 0.34, 0.045);
    return;
  }
  if (holiday === 'halloween') {
    organ(NOTE.A3, 0, 0.25, 0.05);
    organ(NOTE.E4, 0.14, 0.38, 0.05);
    return;
  }
  playSlice(1.5, 0.85, { volume: 0.95 });
}

export function playLeaveSound() {
  const holiday = holidaySoundNow();
  if (holiday === 'christmas') {
    bell(NOTE.G6, 0, 0.2, 0.04);
    bell(NOTE.C6, 0.13, 0.42, 0.045);
    return;
  }
  if (holiday === 'halloween') {
    organ(NOTE.E4, 0, 0.22, 0.05);
    organ(NOTE.A3, 0.15, 0.42, 0.05);
    return;
  }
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
