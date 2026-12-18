// Halune sounds. Every sound is made from the same ringtone clip (assets/ring.wav):
// the ringtone loops for calls, and the smaller sounds are short slices of it.
import ringUrl from './assets/ring.wav';

let ctx = null;
let ringBufferPromise = null;
let ringSource = null;
let ringGain = null;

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

function loadRingBuffer() {
  const audio = getCtx();
  if (!audio) return null;
  if (!ringBufferPromise) {
    ringBufferPromise = fetch(ringUrl)
      .then((res) => res.arrayBuffer())
      .then((data) => new Promise((resolve, reject) => audio.decodeAudioData(data, resolve, reject)))
      .catch(() => null);
  }
  return ringBufferPromise;
}

/**
 * Play a short slice of the ringtone.
 * from and duration are in seconds of the clip; rate changes the pitch/speed.
 */
function playSlice(from, duration, { rate = 1, volume = 1 } = {}) {
  const audio = getCtx();
  if (!audio) return;
  const pending = loadRingBuffer();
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

/** Start the looping ringtone for a private or group call. Safe to call often. */
export function startRingSound() {
  const audio = getCtx();
  if (!audio || ringSource) return;
  const pending = loadRingBuffer();
  if (!pending) return;
  pending.then((buffer) => {
    if (!buffer || ringSource) return;
    try {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = audio.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(audio.destination);
      source.start();
      ringSource = source;
      ringGain = gain;
    } catch {
      // Sound is optional.
    }
  });
}

/** Stop the looping ringtone. */
export function stopRingSound() {
  const source = ringSource;
  const gain = ringGain;
  ringSource = null;
  ringGain = null;
  if (!source) return;
  try {
    const audio = getCtx();
    if (audio && gain) {
      const t = audio.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      source.stop(t + 0.15);
    } else {
      source.stop();
    }
  } catch {
    // Already stopped.
  }
}

/** Play the ringtone one time, for the sound test buttons in Settings. */
export function playRingPreview() {
  const audio = getCtx();
  if (!audio) return;
  const pending = loadRingBuffer();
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

export function playMessageSound() {
  playSlice(0.04, 0.9, { volume: 0.95 });
}

export function playSendSound() {
  playSlice(0.55, 0.3, { rate: 1.25, volume: 0.7 });
}

// 1:1 call ring. Same ringtone as group calls.
export function playCallRingSound() {
  startRingSound();
}

export const playRingSound = playCallRingSound;

// Group call ring. Same ringtone as private calls.
export function playGroupRingSound() {
  startRingSound();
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
  loadRingBuffer();
}
