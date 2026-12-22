/**
 * Shows one friendly notice when the Halune server cannot be reached for a while.
 * This covers server maintenance, a busy server and a daily hosting limit.
 * A short delay avoids a flashing notice for a quick reconnect.
 */
export const OUTAGE_MESSAGE =
  'Halune is offline for emergency server maintenance. The team is working on a fix and the servers will be back soon. Your messages and files are safe.';

export const OUTAGE_SHORT = 'Halune servers are down for emergency maintenance. Please try again soon.';

const EVENT = 'halune:outage';
const SHOW_AFTER_MS = 2500;

let down = false;
let timer = null;

function emit(isDown) {
  try {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { down: isDown } }));
  } catch {
    // Ignore non-browser contexts.
  }
}

/** Call when a request or live connection fails in a way that looks like an outage. */
export function reportServerDown() {
  if (down || timer) return;
  timer = setTimeout(() => {
    timer = null;
    if (!down) {
      down = true;
      emit(true);
    }
  }, SHOW_AFTER_MS);
}

/** Call when the server answers normally again. */
export function reportServerOk() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (down) {
    down = false;
    emit(false);
  }
}

export function isServerDown() {
  return down;
}

export function subscribeOutage(handler) {
  const listener = (e) => handler(e && e.detail ? e.detail : { down });
  window.addEventListener(EVENT, listener);
  handler({ down });
  return () => window.removeEventListener(EVENT, listener);
}
