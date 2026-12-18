import { holidayLook, parseHolidayBg } from './holidays.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeStars(rand, count, maxY) {
  return Array.from({ length: count }, () => ({
    x: Math.round(rand() * 1600),
    y: Math.round(rand() * maxY),
    r: +(0.7 + rand() * 1.7).toFixed(2),
    o: +(0.3 + rand() * 0.6).toFixed(2),
    d: +(rand() * 4).toFixed(2),
  }));
}

function PineTree({ x, baseY, h, look, snow = true }) {
  const w = h * 0.42;
  const tiers = [
    { top: baseY - h, width: w * 0.55, bottom: baseY - h * 0.62 },
    { top: baseY - h * 0.82, width: w * 0.85, bottom: baseY - h * 0.34 },
    { top: baseY - h * 0.58, width: w, bottom: baseY - h * 0.08 },
  ];
  return (
    <g>
      <rect x={x - h * 0.05} y={baseY - h * 0.1} width={h * 0.1} height={h * 0.14} fill={look.tree} rx={2} />
      {tiers.map((t, i) => {
        const pts = `${x},${t.top} ${x - t.width},${t.bottom} ${x + t.width},${t.bottom}`;
        const capTop = t.top + (t.bottom - t.top) * 0.3;
        const capPts = `${x},${t.top} ${x - t.width * 0.42},${capTop} ${x + t.width * 0.42},${capTop}`;
        return (
          <g key={i}>
            <polygon points={pts} fill={i === 1 ? look.treeLight : look.tree} />
            {snow && <polygon points={capPts} fill={look.snow} opacity={0.82} />}
          </g>
        );
      })}
    </g>
  );
}

function Gift({ x, y, size, look, color }) {
  return (
    <g>
      <rect x={x} y={y - size} width={size} height={size} rx={3} fill={color} />
      <rect x={x + size * 0.42} y={y - size} width={size * 0.16} height={size} fill={look.gold} opacity={0.9} />
      <rect x={x} y={y - size * 0.62} width={size} height={size * 0.14} fill={look.gold} opacity={0.9} />
      <circle cx={x + size * 0.5} cy={y - size - 4} r={size * 0.16} fill={look.gold} />
    </g>
  );
}

function ChristmasScene({ year, look }) {
  const variant = (((year - 2026) % 4) + 4) % 4;
  const rand = rng(year * 7919 + 17);
  const stars = makeStars(rand, 54, 500);
  const moonX = 1080 + variant * 95;
  const moonY = 150 + (variant % 2) * 40;
  const trees = Array.from({ length: 15 }, (_, i) => {
    const x = 60 + i * 108 + (rand() - 0.5) * 60;
    const edge = i === 0 || i === 14;
    const h = edge ? 340 + rand() * 90 : 120 + rand() * 130;
    return { x: Math.round(x), h: Math.round(h), back: rand() > 0.55 };
  });
  const flakes = Array.from({ length: 46 }, () => ({
    x: Math.round(rand() * 1600),
    r: +(1.4 + rand() * 2.6).toFixed(2),
    o: +(0.45 + rand() * 0.5).toFixed(2),
    dur: +(7 + rand() * 9).toFixed(1),
    delay: +(rand() * 14).toFixed(1),
  }));
  const bulbs = Array.from({ length: 15 }, (_, i) => {
    const t = i / 14;
    const x = 80 + t * 1440;
    const y = 70 + Math.sin(t * Math.PI) * 70 + (i % 2) * 6;
    const colors = [look.accent, look.gold, look.glow, '#ffffff'];
    return { x: Math.round(x), y: Math.round(y), c: colors[i % colors.length] };
  });
  const ornaments = Array.from({ length: 7 }, (_, i) => ({
    x: 140 + i * 215 + Math.round(rand() * 40),
    drop: Math.round(40 + rand() * 90),
    r: Math.round(10 + rand() * 9),
    c: [look.accent, look.gold, look.glow][i % 3],
  }));

  return (
    <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="xmas-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={look.skyTop} />
          <stop offset="100%" stopColor={look.skyBottom} />
        </linearGradient>
        <radialGradient id="xmas-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={look.glow} stopOpacity="0.42" />
          <stop offset="100%" stopColor={look.glow} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="xmas-moon" cx="40%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor={look.moon} />
        </radialGradient>
      </defs>

      <rect width="1600" height="900" fill="url(#xmas-sky)" />
      <ellipse cx={moonX - 200} cy={330} rx="520" ry="190" fill="url(#xmas-glow)" />
      <ellipse cx="400" cy="240" rx="380" ry="130" fill="url(#xmas-glow)" opacity="0.5" />

      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#ffffff" opacity={s.o}>
          <animate attributeName="opacity" values={`${s.o};${(s.o * 0.35).toFixed(2)};${s.o}`} dur={`${2.6 + s.d}s`} repeatCount="indefinite" />
        </circle>
      ))}

      <circle cx={moonX} cy={moonY} r="145" fill={look.glow} opacity="0.16" />
      <circle cx={moonX} cy={moonY} r="66" fill="url(#xmas-moon)" />
      <circle cx={moonX - 18} cy={moonY - 12} r="9" fill={look.skyTop} opacity="0.12" />
      <circle cx={moonX + 20} cy={moonY + 16} r="13" fill={look.skyTop} opacity="0.1" />
      <circle cx={moonX + 8} cy={moonY - 26} r="6" fill={look.skyTop} opacity="0.12" />

      {(variant === 1 || variant === 3) &&
        bulbs.map((b, i) => (
          <g key={i}>
            <circle cx={b.x} cy={b.y - 10} r="7" fill={b.c} opacity="0.95" />
            <circle cx={b.x} cy={b.y - 10} r="16" fill={b.c} opacity="0.18" />
          </g>
        ))}
      {(variant === 2 || variant === 0) &&
        ornaments.map((o, i) => (
          <g key={i}>
            <line x1={o.x} y1="0" x2={o.x} y2={o.drop - o.r} stroke={look.gold} strokeWidth="2" opacity="0.5" />
            <circle cx={o.x} cy={o.drop} r={o.r} fill={o.c} />
            <circle cx={o.x - o.r * 0.3} cy={o.drop - o.r * 0.3} r={o.r * 0.28} fill="#ffffff" opacity="0.55" />
          </g>
        ))}

      {/* Far hills */}
      <path d="M0 640 Q 260 560 520 630 T 1040 615 T 1600 600 L1600 900 L0 900 Z" fill={look.hill2} />
      <path d="M0 700 Q 320 640 640 690 T 1280 670 T 1600 690 L1600 900 L0 900 Z" fill={look.hill} />

      {trees.filter((t) => t.back).map((t, i) => (
        <PineTree key={`b${i}`} x={t.x} baseY={740} h={t.h * 0.85} look={{ ...look, tree: look.hill2, treeLight: look.hill }} snow={false} />
      ))}
      {trees.filter((t) => !t.back).map((t, i) => (
        <PineTree key={`f${i}`} x={t.x} baseY={800} h={t.h} look={look} />
      ))}

      {/* Snow ground */}
      <path d="M0 760 Q 220 720 480 752 T 980 744 T 1600 730 L1600 900 L0 900 Z" fill={look.snow} opacity="0.96" />
      <path d="M0 820 Q 300 785 640 812 T 1260 800 T 1600 812 L1600 900 L0 900 Z" fill="#ffffff" opacity="0.35" />

      {variant === 0 && (
        <g>
          <Gift x={200} y={838} size={64} look={look} color={look.accent} />
          <Gift x={282} y={842} size={46} look={look} color={look.glow} />
          <Gift x={1310} y={840} size={58} look={look} color={look.gold} />
        </g>
      )}
      {variant === 3 && (
        <g>
          <Gift x={420} y={846} size={56} look={look} color={look.accent} />
          <Gift x={1090} y={842} size={50} look={look} color={look.glow} />
          <Gift x={1160} y={846} size={40} look={look} color={look.gold} />
        </g>
      )}

      {flakes.map((f, i) => (
        <g key={i} className="holiday-flake" style={{ animationDuration: `${f.dur}s`, animationDelay: `-${f.delay}s` }}>
          <circle cx={f.x} cy={-30} r={f.r} fill="#ffffff" opacity={f.o} />
        </g>
      ))}
    </svg>
  );
}

function Pumpkin({ x, y, size, look, face = true }) {
  const r = size / 2;
  return (
    <g>
      <rect x={x - 3} y={y - size - 8} width={6} height={12} rx={2} fill={look.treeLight} />
      <ellipse cx={x - r * 0.42} cy={y - r * 0.72} rx={r * 0.55} ry={r * 0.72} fill={look.accent} />
      <ellipse cx={x + r * 0.42} cy={y - r * 0.72} rx={r * 0.55} ry={r * 0.72} fill={look.accent} />
      <ellipse cx={x} cy={y - r * 0.75} rx={r * 0.72} ry={r * 0.85} fill={look.accent} />
      <ellipse cx={x} cy={y - r * 0.75} rx={r * 0.72} ry={r * 0.85} fill={look.glow} opacity="0.16" />
      {face && (
        <>
          <polygon points={`${x - r * 0.42},${y - r * 0.9} ${x - r * 0.16},${y - r * 0.62} ${x - r * 0.58},${y - r * 0.62}`} fill={look.gold} />
          <polygon points={`${x + r * 0.42},${y - r * 0.9} ${x + r * 0.58},${y - r * 0.62} ${x + r * 0.16},${y - r * 0.62}`} fill={look.gold} />
          <path
            d={`M ${x - r * 0.46} ${y - r * 0.36} Q ${x - r * 0.22} ${y - r * 0.5} ${x} ${y - r * 0.4} Q ${x + r * 0.22} ${y - r * 0.5} ${x + r * 0.46} ${y - r * 0.36} Q ${x + r * 0.2} ${y - r * 0.12} ${x} ${y - r * 0.2} Q ${x - r * 0.2} ${y - r * 0.12} ${x - r * 0.46} ${y - r * 0.36} Z`}
            fill={look.gold}
            opacity="0.92"
          />
        </>
      )}
    </g>
  );
}

function Bat({ x, y, s, color, dur }) {
  return (
    <g className="holiday-bat" style={{ animationDuration: `${dur}s` }}>
      <path
        d={`M ${x} ${y} q ${-14 * s} ${-12 * s} ${-30 * s} ${-6 * s} q ${10 * s} ${2 * s} ${14 * s} ${10 * s} q ${-10 * s} ${-4 * s} ${-18 * s} ${2 * s} q ${14 * s} ${8 * s} ${34 * s} ${6 * s} q ${20 * s} ${2 * s} ${34 * s} ${-6 * s} q ${-8 * s} ${-6 * s} ${-18 * s} ${-2 * s} q ${4 * s} ${-8 * s} ${14 * s} ${-10 * s} q ${-16 * s} ${-6 * s} ${-30 * s} ${6 * s} Z`}
        fill={color}
      />
    </g>
  );
}

function BareTree({ x, baseY, h, color }) {
  const branches = [
    [0, -h * 0.45, -h * 0.28, -h * 0.72],
    [0, -h * 0.55, h * 0.3, -h * 0.82],
    [0, -h * 0.68, -h * 0.18, -h * 0.98],
    [-h * 0.28, -h * 0.72, -h * 0.38, -h * 0.9],
    [h * 0.3, -h * 0.82, h * 0.42, -h * 0.98],
  ];
  return (
    <g stroke={color} strokeWidth={Math.max(5, h * 0.055)} strokeLinecap="round" fill="none">
      <path d={`M ${x} ${baseY} Q ${x - h * 0.04} ${baseY - h * 0.25} ${x} ${baseY - h * 0.6} T ${x + h * 0.03} ${baseY - h}`} />
      {branches.map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x + x1} y1={baseY + y1} x2={x + x2} y2={baseY + y2} />
      ))}
    </g>
  );
}

function HalloweenScene({ year, look }) {
  const variant = (((year - 2026) % 4) + 4) % 4;
  const rand = rng(year * 104729 + 31);
  const stars = makeStars(rand, 34, 420);
  const moonX = variant % 2 === 0 ? 1150 : 430;
  const moonY = 170;
  const houseX = variant % 2 === 0 ? 330 : 1060;
  const treeX = variant % 2 === 0 ? 1380 : 180;
  const bats = Array.from({ length: 11 }, () => ({
    x: Math.round(120 + rand() * 1360),
    y: Math.round(90 + rand() * 320),
    s: +(0.55 + rand() * 0.75).toFixed(2),
    dur: +(5 + rand() * 5).toFixed(1),
    o: +(0.7 + rand() * 0.3).toFixed(2),
  }));
  const flyers = Array.from({ length: 5 }, () => ({
    x: Math.round(rand() * 1500),
    y: Math.round(500 + rand() * 110),
    r: Math.round(9 + rand() * 8),
    dur: +(4 + rand() * 4).toFixed(1),
    delay: +(rand() * 4).toFixed(1),
  }));
  const pumpkins = [
    { x: houseX + (variant % 2 === 0 ? 420 : -240), size: 86 },
    { x: houseX + (variant % 2 === 0 ? 510 : -330), size: 58 },
    { x: variant % 2 === 0 ? 1490 : 110, size: 72 },
    { x: variant % 2 === 0 ? 1400 : 200, size: 46 },
  ];
  const windows = [0, 1, 2, 3];

  return (
    <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="boo-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={look.skyTop} />
          <stop offset="100%" stopColor={look.skyBottom} />
        </linearGradient>
        <radialGradient id="boo-moon" cx="42%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor={look.moon} />
        </radialGradient>
        <radialGradient id="boo-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={look.glow} stopOpacity="0.5" />
          <stop offset="100%" stopColor={look.glow} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="1600" height="900" fill="url(#boo-sky)" />

      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#ffffff" opacity={s.o}>
          <animate attributeName="opacity" values={`${s.o};${(s.o * 0.3).toFixed(2)};${s.o}`} dur={`${3 + s.d}s`} repeatCount="indefinite" />
        </circle>
      ))}

      <circle cx={moonX} cy={moonY} r="270" fill="url(#boo-glow)" />
      <circle cx={moonX} cy={moonY} r="118" fill="url(#boo-moon)" />
      <circle cx={moonX - 34} cy={moonY - 22} r="18" fill={look.skyTop} opacity="0.16" />
      <circle cx={moonX + 38} cy={moonY + 28} r="24" fill={look.skyTop} opacity="0.13" />
      <circle cx={moonX + 14} cy={moonY - 48} r="11" fill={look.skyTop} opacity="0.15" />
      <circle cx={moonX - 18} cy={moonY + 44} r="9" fill={look.skyTop} opacity="0.13" />

      {/* Thin clouds */}
      <ellipse cx={moonX - 220} cy={moonY + 40} rx="220" ry="20" fill={look.purple || '#7a3fa0'} opacity="0.25" />
      <ellipse cx={moonX + 180} cy={moonY - 30} rx="190" ry="16" fill={look.purple || '#7a3fa0'} opacity="0.22" />
      <ellipse cx={moonX + 60} cy={moonY + 96} rx="260" ry="22" fill={look.purple || '#7a3fa0'} opacity="0.18" />

      {bats.map((b, i) => (
        <Bat key={i} x={b.x} y={b.y} s={b.s} color={look.tree} dur={b.dur} />
      ))}

      {/* Far hills */}
      <path d="M0 650 Q 260 560 540 640 T 1080 620 T 1600 640 L1600 900 L0 900 Z" fill={look.hill2} />
      <path d="M0 720 Q 300 670 620 706 T 1240 690 T 1600 700 L1600 900 L0 900 Z" fill={look.hill} />

      {/* Haunted house */}
      <g transform={`translate(${houseX}, 700)`}>
        <rect x="-110" y="-210" width="220" height="210" fill={look.tree} />
        <polygon points="-130,-210 0,-310 130,-210" fill={look.tree} />
        <rect x="70" y="-360" width="70" height="180" fill={look.tree} />
        <polygon points="62,-360 105,-430 148,-360" fill={look.tree} />
        {windows.map((w) => {
          const wx = w < 2 ? -78 + w * 66 : -88 + (w - 2) * 176;
          const wy = w < 2 ? -170 : -230;
          const lit = (w + variant) % 3 !== 0;
          return (
            <g key={w}>
              <rect x={wx} y={wy} width="32" height="42" rx="4" fill={lit ? look.gold : look.hill2} opacity={lit ? 0.95 : 0.8} />
              {lit && <rect x={wx} y={wy} width="32" height="42" rx="4" fill={look.glow} opacity="0.25" />}
              <line x1={wx + 16} y1={wy} x2={wx + 16} y2={wy + 42} stroke={look.tree} strokeWidth="3" />
              <line x1={wx} y1={wy + 21} x2={wx + 32} y2={wy + 21} stroke={look.tree} strokeWidth="3" />
            </g>
          );
        })}
        <path d="M -20 0 L -20 -64 Q 0 -92 20 -64 L 20 0 Z" fill={look.hill2} />
        <polygon points="98,-360 105,-378 112,-360" fill={look.accent} />
      </g>

      <BareTree x={treeX} baseY={790} h={330} color={look.tree} />
      <BareTree x={treeX + (variant % 2 === 0 ? -160 : 160)} baseY={780} h={220} color={look.hill2} />

      {/* Ground */}
      <path d="M0 770 Q 260 735 560 762 T 1120 752 T 1600 760 L1600 900 L0 900 Z" fill={look.snow} />
      <path d="M0 820 Q 320 790 680 815 T 1300 805 T 1600 812 L1600 900 L0 900 Z" fill={look.hill} opacity="0.55" />

      {pumpkins.map((p, i) => (
        <Pumpkin key={i} x={p.x} y={828} size={p.size} look={look} />
      ))}

      {/* Fog */}
      <ellipse cx="300" cy="806" rx="320" ry="26" fill={look.purple || '#7a3fa0'} opacity="0.22" />
      <ellipse cx="1200" cy="820" rx="360" ry="30" fill={look.purple || '#7a3fa0'} opacity="0.2" />
      <ellipse cx="800" cy="850" rx="420" ry="34" fill="#ffffff" opacity="0.07" />

      {/* Little glowing spirits */}
      {flyers.map((f, i) => (
        <g key={i} className="holiday-float" style={{ animationDuration: `${f.dur}s`, animationDelay: `-${f.delay}s` }}>
          <circle cx={f.x} cy={f.y} r={f.r * 2.2} fill={look.glow} opacity="0.14" />
          <circle cx={f.x} cy={f.y} r={f.r} fill={look.gold} opacity="0.85" />
        </g>
      ))}
    </svg>
  );
}

export default function HolidayScene({ id }) {
  const parsed = parseHolidayBg(id);
  if (!parsed) return null;
  const look = holidayLook(parsed.holiday, parsed.year);
  return (
    <div className="holiday-scene" aria-hidden="true">
      {parsed.holiday === 'christmas' ? <ChristmasScene year={parsed.year} look={look} /> : <HalloweenScene year={parsed.year} look={look} />}
    </div>
  );
}
