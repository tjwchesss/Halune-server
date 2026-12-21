// Microphone, camera and speaker choices. They are saved on this device only.
const STORAGE_KEYS = {
  mic: 'halune_device_mic',
  camera: 'halune_device_camera',
  speaker: 'halune_device_speaker',
};

export function getDeviceChoice(kind) {
  try {
    return localStorage.getItem(STORAGE_KEYS[kind]) || '';
  } catch {
    return '';
  }
}

export function setDeviceChoice(kind, id) {
  try {
    if (id) localStorage.setItem(STORAGE_KEYS[kind], id);
    else localStorage.removeItem(STORAGE_KEYS[kind]);
  } catch {
    // Ignore storage errors.
  }
}

export function micConstraints() {
  const id = getDeviceChoice('mic');
  return {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...(id ? { deviceId: { exact: id } } : {}),
  };
}

export function cameraConstraints() {
  const id = getDeviceChoice('camera');
  return {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    ...(id ? { deviceId: { exact: id } } : {}),
  };
}

/** Send an audio element to the speaker picked in Settings, when the browser can. */
export function applyAudioOutput(el) {
  if (!el || typeof el.setSinkId !== 'function') return;
  const id = getDeviceChoice('speaker');
  try {
    const res = el.setSinkId(id || '');
    if (res && res.catch) res.catch(() => {});
  } catch {
    // Ignore unsupported devices.
  }
}

export async function listDevices(askPermission = false) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { mics: [], cameras: [], speakers: [] };
  }
  if (askPermission) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      for (const track of stream.getTracks()) track.stop();
    } catch {
      // The user can still pick from the devices that are already allowed.
    }
  }
  let list = [];
  try {
    list = await navigator.mediaDevices.enumerateDevices();
  } catch {
    list = [];
  }
  const pick = (kind, fallback) =>
    list
      .filter((d) => d.kind === kind)
      .map((d, i) => ({ id: d.deviceId, label: d.label || `${fallback} ${i + 1}` }));
  return {
    mics: pick('audioinput', 'Microphone'),
    cameras: pick('videoinput', 'Camera'),
    speakers: pick('audiooutput', 'Speaker'),
  };
}
