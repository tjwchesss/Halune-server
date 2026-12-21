// Per-person call volume, saved on this device.
const KEY_PREFIX = 'halune_user_volume_';

export function clampVolume(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(1, n));
}

export function getUserVolume(userId) {
  if (userId == null) return 1;
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${userId}`);
    if (raw == null) return 1;
    return clampVolume(Number(raw));
  } catch {
    return 1;
  }
}

export function setUserVolume(userId, value) {
  const volume = clampVolume(value);
  if (userId == null) return volume;
  try {
    localStorage.setItem(`${KEY_PREFIX}${userId}`, String(volume));
  } catch {
    // Ignore storage errors.
  }
  return volume;
}
