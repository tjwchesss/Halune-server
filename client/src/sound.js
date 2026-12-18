// Small synthesized notification sounds. No audio files needed.
let ctx = null;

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

export function playMessageSound() {
  tone(740, 0, 0.12, 0.045);
  tone(988, 0.085, 0.16, 0.04);
}

export function playSendSound() {
  tone(620, 0, 0.07, 0.025);
}

// 1:1 call ring. A short, pleasant melody that repeats until someone answers.
export function playCallRingSound() {
  // Ascending phrase, then a gentle fall back.
  tone(523, 0, 0.16, 0.06, 'triangle');
  tone(659, 0.16, 0.16, 0.055, 'triangle');
  tone(784, 0.32, 0.2, 0.06, 'triangle');
  tone(1047, 0.5, 0.24, 0.065, 'triangle');
  tone(784, 0.76, 0.18, 0.05, 'triangle');
  tone(659, 0.92, 0.22, 0.045, 'triangle');
}

// Older name kept so other imports keep working.
export const playRingSound = playCallRingSound;

// Group call ring. A different melody so you can tell it apart.
export function playGroupRingSound() {
  tone(392, 0, 0.14, 0.055, 'triangle');
  tone(523, 0.14, 0.14, 0.05, 'triangle');
  tone(659, 0.28, 0.16, 0.055, 'triangle');
  tone(523, 0.44, 0.12, 0.045, 'triangle');
  tone(784, 0.58, 0.22, 0.06, 'triangle');
  tone(659, 0.8, 0.18, 0.05, 'triangle');
  tone(523, 0.98, 0.2, 0.045, 'triangle');
}

export function playCallConnectSound() {
  tone(587, 0, 0.14, 0.045);
  tone(880, 0.12, 0.2, 0.045);
}

export function playLeaveSound() {
  tone(520, 0, 0.12, 0.04);
  tone(392, 0.1, 0.2, 0.035);
}

// Short feedback sound for the mute button. muted = true means you just muted.
export function playMuteSound(muted) {
  if (muted) {
    tone(520, 0, 0.07, 0.04);
    tone(392, 0.05, 0.1, 0.035);
  } else {
    tone(392, 0, 0.07, 0.035);
    tone(520, 0.05, 0.1, 0.04);
  }
}

// Short feedback sound for the deafen button. deafened = true means you just deafened.
export function playDeafenSound(deafened) {
  if (deafened) {
    tone(466, 0, 0.08, 0.04);
    tone(311, 0.06, 0.12, 0.035);
  } else {
    tone(311, 0, 0.08, 0.035);
    tone(466, 0.06, 0.12, 0.04);
  }
}

export function unlockAudio() {
  getCtx();
}
