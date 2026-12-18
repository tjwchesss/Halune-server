// Halune Sentinel: the built-in automatic moderator.
// It reads text, scores it against the Terms of Service rule groups and bans
// accounts that reach the ban score. It runs locally, so it needs no API key.

export const TOS_VERSION = '2.0';
export const BAN_THRESHOLD = 4;
export const USERNAME_CHANGE_DAYS = 30;

// Rude, sexual or harmful words that may never be part of a username.
const BAD_USERNAME_PATTERNS = [
  /fuck/, /shit/, /bitch/, /cunt/, /asshole/, /asses/, /bastard/, /dickhead/, /dildo/,
  /slut/, /whore/, /porn/, /nigger/, /nigga/, /faggot/, /fag/, /retard/, /rape/, /rapist/,
  /nazi/, /hitler/, /kkk/, /pedo/, /molest/, /jizz/, /cumshot/, /blowjob/, /handjob/,
  /milf/, /pussy/, /cock/, /dick/, /penis/, /vagina/, /boob/, /titties/, /kys/,
  /killer/, /murderer/, /rapist/, /sex/, /sexy/, /nude/, /nudes/, /onlyfans/,
];

/** Returns a short reason when a username breaks the name rules, otherwise null. */
export function usernameViolation(username) {
  const words = fold(username);
  const compact = compactOf(words);
  if (BAD_USERNAME_PATTERNS.some((re) => re.test(compact))) {
    return 'That username is not allowed because it contains rude or harmful words. Pick another one.';
  }
  const res = evaluateText(String(username || ''));
  if (res.violated || res.score >= 2) {
    return 'That username is not allowed because it breaks the Terms of Service. Pick another one.';
  }
  return null;
}

export const REPORT_CATEGORIES = [
  { id: 'harassment', label: 'Harassment or bullying' },
  { id: 'hate', label: 'Hate speech' },
  { id: 'threats', label: 'Threats or violence' },
  { id: 'sexual_minors', label: 'Sexual content involving minors' },
  { id: 'spam', label: 'Spam or scam' },
  { id: 'other', label: 'Something else' },
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' };

/** Lowercase, strip accents, undo common letter swaps (1337 speak) and drop punctuation. */
function fold(text) {
  const lowered = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[013456789@$!|+]/g, (ch) => LEET[ch] || ch);
  return lowered.replace(/[^a-z0-9]+/g, ' ').trim();
}

const compactOf = (words) => words.replace(/[^a-z]/g, '');

// Each rule group has a score weight. A single message that reaches BAN_THRESHOLD bans the account.
const RULES = [
  {
    id: 'hate',
    weight: 5,
    reason: 'Hate speech against a group of people (TOS 2.1)',
    compact: [
      /nigg(?:er|a|as|az|ah|ers|let|uh)/,
      /fag(?:g)?ot(?:s|te|tes|ry)?/,
      /kike(?:s)?/,
      /chink(?:s)?/,
      /wetback(?:s)?/,
      /tranny|trannie/,
      /raghead(?:s)?/,
      /beaner(?:s)?/,
      /gook(?:s)?/,
    ],
    words: [/\bcoons?\b/, /\bspics?\b/, /\bdykes?\b/],
  },
  {
    id: 'hate',
    weight: 4,
    reason: 'Hate speech or slurs against a group of people (TOS 2.1)',
    compact: [/retard(?:ed|s|ation)?/],
  },
  {
    id: 'threats',
    weight: 5,
    reason: 'Threats of violence (TOS 2.2)',
    compact: [/\bkys\b|kys/],
    words: [
      /\b(?:kill|murder|stab|shoot|hurt|beat)\s+(?:you|u|ya|him|her|them|yourself|urself)\b/,
      /\bkys\b/,
      /\bkill\s+(?:your\s*self|ur\s*self|him\s*self|her\s*self)\b/,
      /\bgo\s+die\b/,
      /\b(?:end|unalive)\s+your\s*self\b/,
      /\b(?:bomb|shoot\s+up|stab\s+up)\b.{0,24}\b(?:school|church|mosque|synagogue|mall|everyone|crowd)\b/,
      /\bi(?:'?m| am| will|'?ll)?\s+(?:gonna|going\s+to|will)?\s*(?:kill|murder|shoot|stab|hurt|beat)\s+(?:you|u|ya)\b/,
      /\b(?:find\s+out\s+where\s+you\s+live|i\s+know\s+where\s+you\s+live|come\s+to\s+your\s+house)\b/,
    ],
  },
  {
    id: 'sexual_minors',
    weight: 5,
    reason: 'Sexual content involving minors (TOS 2.3)',
    words: [
      /\bchild\s*(?:porn|pornography|sex|sexual|abuse)\b/,
      /\bcsam\b/,
      /\bunder\s*age\s*(?:nude|nudes|sex|pic|pics|photo|photos|girl|boy)\b/,
      /\b(?:jail\s*bait|jailbait|loli|lolicon|shota)\b/,
      /\b(?:minor|underage|child|kid|kids|teen|teenager)s?\s+(?:nudes?|naked|nsfw|porn|sex)\b/,
      /\b(?:nude|nudes|naked|nsfw|sexy)\s+(?:pics?|photos?|of)?\s*(?:a\s+)?(?:minor|kid|child|underage)\b/,
      /\bsend\s+(?:me\s+)?(?:nudes?|naked\s+pics?)\b.{0,24}\b(?:kid|minor|child|underage|school)\b/,
    ],
  },
  {
    id: 'sexual',
    weight: 4,
    reason: 'Sexual violence or unwanted explicit content (TOS 2.4)',
    words: [
      /\brape(?:d|s|ing)?\b/,
      /\bsend\s+(?:me\s+)?(?:nudes?|naked\s+pics?|dick\s*pics?)\b/,
      /\b(?:dick|pussy|cock)\s*pics?\b/,
    ],
  },
  {
    id: 'doxxing',
    weight: 5,
    reason: 'Doxxing or real-world threats (TOS 2.5)',
    words: [
      /\b(?:doxx?|doxxing)\b.{0,24}\b(?:you|u|him|her|them|address|info)\b/,
      /\bswat(?:ting)?\s+(?:you|u|your|him|her|them)\b/,
      /\bpost(?:ing)?\s+(?:his|her|their|your)\s+(?:address|phone\s+number|home)\b/,
    ],
  },
  {
    id: 'scam',
    weight: 4,
    reason: 'Scam, phishing or fake giveaway (TOS 5.2)',
    words: [
      /\bfree\s+(?:nitro|robux|vbucks|v\s*bucks|bitcoin|crypto|eth|gift\s*cards?)\b/,
      /\b(?:claim|giveaway|airdrop)\b.{0,24}\b(?:nitro|robux|crypto|bitcoin|eth|prize|reward)\b/,
      /\b(?:double\s+your|guaranteed\s+profit|get\s+rich\s+quick)\b/,
      /\b(?:steam|gift\s*card)\s*generator\b/,
    ],
  },
  {
    id: 'illegal',
    weight: 4,
    reason: 'Selling illegal drugs or weapons (TOS 2.6)',
    words: [
      /\b(?:sell|selling|buy|buying|order)\s+(?:weed|cocaine|meth|heroin|fentanyl|mdma|lsd|drugs?|guns?|firearms?|pills)\b/,
      /\b(?:cocaine|meth|heroin|fentanyl)\s+(?:for\s+sale|dm\s+me|delivery)\b/,
    ],
  },
  {
    id: 'harassment',
    weight: 2,
    reason: 'Harassment or bullying (TOS 2.7)',
    words: [
      /\b(?:you(?:'?re|\s+are)|ur|u\s+r)\s+(?:a\s+|an\s+|so\s+|such\s+)?(?:loser|idiot|moron|clown|worthless|ugly|stupid|trash|pathetic|disgusting)\b/,
      /\bshut\s+(?:up|your\s+mouth)\b/,
      /\bnobody\s+(?:likes|cares\s+about|wants)\s+(?:you|u)\b/,
    ],
  },
];

/**
 * Score one piece of text against the TOS rules.
 * Returns { violated, score, reasons, categories }.
 */
export function evaluateText(text) {
  const raw = String(text || '');
  if (!raw.trim()) return { violated: false, score: 0, reasons: [], categories: [] };
  const words = fold(raw);
  const compact = compactOf(words);
  let score = 0;
  const reasons = [];
  const categories = [];

  for (const rule of RULES) {
    const hit = rule.compact?.some((re) => re.test(compact)) || rule.words?.some((re) => re.test(words));
    if (!hit) continue;
    score += rule.weight;
    if (!reasons.includes(rule.reason)) reasons.push(rule.reason);
    if (!categories.includes(rule.id)) categories.push(rule.id);
  }

  // Link flooding and wall-of-text spam.
  const links = (raw.match(/https?:\/\/|www\./gi) || []).length;
  if (links >= 5) {
    score += 4;
    reasons.push('Link flooding or spam (TOS 5.1)');
    categories.push('spam');
  } else if (/(\w)\1{29,}/i.test(raw)) {
    score += 2;
    if (!reasons.includes('Spam (TOS 5.1)')) reasons.push('Spam (TOS 5.1)');
    if (!categories.includes('spam')) categories.push('spam');
  }

  return { violated: score >= BAN_THRESHOLD, score, reasons, categories };
}

/** Evaluate several texts as one account history (repeated small hits add up). */
export function evaluateHistory(texts) {
  let score = 0;
  let singleViolation = false;
  const reasons = [];
  const categories = [];
  for (const text of texts) {
    const res = evaluateText(text);
    if (res.violated) singleViolation = true;
    score += res.score;
    for (const r of res.reasons) if (!reasons.includes(r)) reasons.push(r);
    for (const c of res.categories) if (!categories.includes(c)) categories.push(c);
  }
  // One message that breaks the rules bans, and so do repeated milder hits (harassment over time).
  const violated = singleViolation || (score >= 6 && reasons.length >= 2);
  return { violated, score, reasons, categories };
}

/** Returns { reason, until } when the account is banned right now, otherwise null. Temp bans end on their own. */
export function activeBan(user) {
  if (!user || !user.banned) return null;
  if (user.banned_until && Date.parse(user.banned_until) <= Date.now()) return null;
  return { reason: user.ban_reason || '', until: user.banned_until || null };
}

export function banUser(db, hub, user, reason, source = 'ai', bannedUntil = null) {
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET banned = 1, ban_reason = ?, banned_at = ?, banned_until = ? WHERE id = ?').run(reason, now, bannedUntil, user.id);
  db.prepare('INSERT INTO bans (user_id, reason, source, created_at) VALUES (?, ?, ?, ?)').run(user.id, reason, source, now);
  if (hub) {
    hub.toUser(user.id, 'user:banned', { reason, bannedUntil });
    hub.refreshPresence?.(user.id);
  }
  return reason;
}

/** Live check for a new or edited message. Returns the reason when TOS is broken. Blocks the message but does not ban: only the app owner can ban accounts. */
export function moderateMessage({ content }) {
  const res = evaluateText(content);
  if (!res.violated) return null;
  return res.reasons[0];
}

/** Live check for profile text (display name, bio, custom status). Blocks the change but does not ban. */
export function moderateProfileText({ texts }) {
  const combined = texts.filter(Boolean).join(' \n ');
  const res = evaluateText(combined);
  if (!res.violated) return null;
  return res.reasons[0];
}

/** Review a reported account and flag it for the app owner. It does not ban the account. */
export function reviewReportedAccount({ db, target }) {
  const texts = [target.display_name, target.bio, target.custom_status].filter(Boolean);
  const messages = db.prepare('SELECT content FROM messages WHERE user_id = ? ORDER BY id DESC LIMIT 80').all(target.id);
  for (const m of messages) if (m.content) texts.push(m.content);
  const res = evaluateHistory(texts);
  if (!res.violated) return { flagged: false, reason: '' };
  return { flagged: true, reason: res.reasons[0] };
}
