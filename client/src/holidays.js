// Holiday events: Christmas (Dec 1-31) and Halloween (Oct 1-31).
// Each event has one font (same every year) and one new background per year.
// A background belongs to the user for good once they open the app during its month.

export const HOLIDAY_FIRST_YEAR = 2026;

export const SEASONAL_FONTS = {
  christmas: {
    id: 'christmas',
    label: 'Christmas font',
    stack: '"Mountains of Christmas", "Segoe Script", "Comic Sans MS", cursive',
  },
  halloween: {
    id: 'halloween',
    label: 'Halloween font',
    stack: '"Creepster", "Chiller", "Impact", fantasy',
  },
};

export const HOLIDAY_LABEL = { christmas: 'Christmas', halloween: 'Halloween' };

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The holiday that is on for this local date, or null. */
export function seasonNow(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  if (year < HOLIDAY_FIRST_YEAR) return null;
  if (month === 12) return { holiday: 'christmas', year };
  if (month === 10) return { holiday: 'halloween', year };
  return null;
}

/** App logo for today: Christmas in December, Halloween in October, normal logo otherwise. */
export function logoForSeason(date = new Date()) {
  const month = date.getMonth() + 1;
  if (month === 12) return { src: '/logo-christmas.png', seasonal: true };
  if (month === 10) return { src: '/logo-halloween.png', seasonal: true };
  return { src: '/logo.svg', seasonal: false };
}

export function parseHolidayBg(id) {
  const m = /^(christmas|halloween)-(\d{4})$/.exec(String(id || ''));
  if (!m) return null;
  const year = Number(m[2]);
  if (year < HOLIDAY_FIRST_YEAR) return null;
  return { holiday: m[1], year };
}

export function holidayBgId(holiday, year) {
  return `${holiday}-${year}`;
}

export function holidayBgName(id) {
  const parsed = parseHolidayBg(id);
  if (!parsed) return '';
  return `${HOLIDAY_LABEL[parsed.holiday]} ${parsed.year}`;
}

// ---------- colours ----------

function hexToRgbParts(hex) {
  let h = String(hex || '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) h = '000000';
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function mixHex(a, b, amt) {
  const [r1, g1, b1] = hexToRgbParts(a);
  const [r2, g2, b2] = hexToRgbParts(b);
  const m = (x, y) => Math.round(x + (y - x) * amt);
  const to = (v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return `#${to(m(r1, r2))}${to(m(g1, g2))}${to(m(b1, b2))}`;
}

function lighten(hex, amt) {
  return mixHex(hex, '#ffffff', amt);
}

function rgba(hex, alpha) {
  const [r, g, b] = hexToRgbParts(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// One look per year: the year picks the next look in the list (repeats every 4 years with new names/years).
const CHRISTMAS_LOOKS = [
  { key: 'spruce', skyTop: '#05221b', skyBottom: '#0f4a3a', hill: '#0a3529', hill2: '#0d4133', snow: '#e8f6ee', tree: '#06241c', treeLight: '#115040', moon: '#fff6d8', accent: '#e5484d', gold: '#f5c95a', glow: '#7be0b8' },
  { key: 'crimson', skyTop: '#26060d', skyBottom: '#7d1524', hill: '#3d0b13', hill2: '#4a0e17', snow: '#ffe9ea', tree: '#24080c', treeLight: '#5c1520', moon: '#ffe3d0', accent: '#f5c95a', gold: '#ffe7a8', glow: '#ff8a8a' },
  { key: 'frost', skyTop: '#06162e', skyBottom: '#1c4a80', hill: '#0e2f55', hill2: '#123a68', snow: '#eaf4ff', tree: '#082036', treeLight: '#123f66', moon: '#f2fbff', accent: '#7fd4ff', gold: '#ffd76a', glow: '#9fe0ff' },
  { key: 'plum', skyTop: '#1b0f2e', skyBottom: '#4c2368', hill: '#261342', hill2: '#2f1850', snow: '#f6ecff', tree: '#190c2c', treeLight: '#3a1c59', moon: '#fff0d0', accent: '#f5c95a', gold: '#ffb86b', glow: '#d1a3ff' },
];

const HALLOWEEN_LOOKS = [
  { key: 'pumpkin', skyTop: '#120818', skyBottom: '#3a1840', hill: '#1c0d24', hill2: '#24102e', snow: '#1a0d20', tree: '#0c0611', treeLight: '#22112b', moon: '#ffb347', accent: '#ff8c1a', gold: '#ffd166', glow: '#ff7a1a' },
  { key: 'midnight', skyTop: '#070b1f', skyBottom: '#1e2858', hill: '#0c122b', hill2: '#111a3a', snow: '#080d1e', tree: '#050916', treeLight: '#141d40', moon: '#d8e0ff', accent: '#ff9a3c', gold: '#ffe08a', glow: '#6f7dff' },
  { key: 'toxic', skyTop: '#08160f', skyBottom: '#1f3d2a', hill: '#0d2418', hill2: '#123020', snow: '#071410', tree: '#05100b', treeLight: '#163527', moon: '#d9ffb0', accent: '#b6ff5c', gold: '#f4ffb0', glow: '#7dff5c' },
  { key: 'blood', skyTop: '#1a0508', skyBottom: '#54101c', hill: '#24080c', hill2: '#2e0b11', snow: '#150406', tree: '#0d0203', treeLight: '#3a0d15', moon: '#ff8f6b', accent: '#ff6a3d', gold: '#ffd08a', glow: '#ff3b3b' },
];

export function holidayLook(holiday, year) {
  const list = holiday === 'halloween' ? HALLOWEEN_LOOKS : CHRISTMAS_LOOKS;
  const idx = (((year - HOLIDAY_FIRST_YEAR) % list.length) + list.length) % list.length;
  return list[idx];
}

export function holidayLookForId(id) {
  const parsed = parseHolidayBg(id);
  if (!parsed) return null;
  return holidayLook(parsed.holiday, parsed.year);
}

/** Theme colours for a holiday background. Panels stay readable over the scene. */
export function applyHolidayTheme(root, holidayBg, accent) {
  const parsed = parseHolidayBg(holidayBg);
  if (!parsed) {
    delete root.dataset.holidayBg;
    return;
  }
  const look = holidayLook(parsed.holiday, parsed.year);
  const isHalloween = parsed.holiday === 'halloween';
  const base = look.skyTop;
  const mid = mixHex(look.skyTop, look.skyBottom, 0.45);
  const accentColor = accent || look.accent;
  const vars = {
    '--bg-app': base,
    '--bg-rail': rgba(base, 0.94),
    '--bg-sidebar': rgba(mixHex(base, look.skyBottom, 0.18), 0.9),
    '--bg-main': rgba(mid, 0.76),
    '--bg-elevated': rgba(mixHex(base, '#ffffff', 0.07), 0.97),
    '--bg-panel': rgba(mixHex(base, '#ffffff', 0.05), 0.9),
    '--bg-input': rgba(mixHex(base, '#000000', 0.3), 0.78),
    '--bg-user': 'rgba(0, 0, 0, 0.3)',
    '--bg-hover': 'rgba(255, 255, 255, 0.075)',
    '--bg-active': rgba(look.accent, 0.22),
    '--msg-hover': 'rgba(255, 255, 255, 0.045)',
    '--row-hover': 'rgba(255, 255, 255, 0.05)',
    '--inset': 'rgba(0, 0, 0, 0.24)',
    '--text': isHalloween ? '#f6efe9' : '#f4f7f5',
    '--text-strong': '#ffffff',
    '--text-muted': isHalloween ? '#cbbfc4' : '#c3cfca',
    '--text-faint': isHalloween ? '#9c8f96' : '#95a49f',
    '--border': 'rgba(255, 255, 255, 0.12)',
    '--border-strong': 'rgba(255, 255, 255, 0.22)',
    '--scroll-thumb': 'rgba(255, 255, 255, 0.22)',
    '--accent-text': lighten(accentColor, 0.35),
    '--danger-text': '#ff9b9b',
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.holidayBg = holidayBg;
}

/** The seasonal font is on by default during its month; a chosen font always wins. */
export function applySeasonalFont(root, fontFamily, now = new Date()) {
  const season = seasonNow(now);
  const stack = fontFamily || (season ? SEASONAL_FONTS[season.holiday].stack : '');
  if (stack) root.style.setProperty('--font', stack);
  else root.style.removeProperty('--font');
}
