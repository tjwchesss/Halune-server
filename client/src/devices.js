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

/** Mark an audio element as a call audio element and set phone-friendly attributes. */
export function markAudioElement(el) {
  if (!el) return;
  try {
    el.dataset.haluneAudio = '1';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
  } catch {
    // Ignore.
  }
}

/** Put a detached audio element in the page, so phones keep it playing in the background. */
export function attachAudioElement(el) {
  if (!el || typeof document === 'undefined') return;
  markAudioElement(el);
  if (el.dataset.haluneAttached === '1') return;
  let host = document.getElementById('halune-audio-sink');
  if (!host) {
    host = document.createElement('div');
    host.id = 'halune-audio-sink';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none;';
    document.body.appendChild(host);
  }
  el.dataset.haluneAttached = '1';
  host.appendChild(el);
}

/** Keep call audio playing when the phone opens another app, and resume it on return. */
export function keepCallAudioAlive() {
  if (typeof document === 'undefined') return () => {};
  const resume = () => {
    for (const el of document.querySelectorAll('audio[data-halune-audio="1"]')) {
      if (!el.srcObject) continue;
      if (el.paused) el.play().catch(() => {});
    }
  };
  const onVisibility = () => resume();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', resume);
  const timer = setInterval(resume, 1500);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', resume);
    window.removeEventListener('pageshow', resume);
    clearInterval(timer);
  };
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
