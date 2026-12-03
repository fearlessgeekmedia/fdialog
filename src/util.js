// Small text, date and glob helpers shared by the renderer and widgets.

export function collapse(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWideCodePoint(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function isZeroWidth(cp) {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff
  );
}

export function charWidth(ch) {
  const cp = ch.codePointAt(0);
  if (isZeroWidth(cp)) return 0;
  return isWideCodePoint(cp) ? 2 : 1;
}

export function textWidth(text) {
  let w = 0;
  for (const ch of String(text ?? '')) w += charWidth(ch);
  return w;
}

export function sliceToWidth(text, width) {
  if (width <= 0) return '';
  let out = '';
  let used = 0;
  for (const ch of String(text ?? '')) {
    const cw = charWidth(ch);
    if (used + cw > width) break;
    out += ch;
    used += cw;
  }
  return out;
}

// Truncate to width, using an ellipsis when there is room for one.
export function truncate(text, width) {
  if (width <= 0) return '';
  if (textWidth(text) <= width) return text;
  if (width === 1) return '…';
  return sliceToWidth(text, width - 1) + '…';
}

export function wrapWords(text, width) {
  if (width <= 0) return [];
  const words = collapse(text).split(' ').filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = '';
  for (let word of words) {
    while (textWidth(word) > width) {
      // Break a word that is longer than the line.
      if (line) {
        lines.push(line);
        line = '';
      }
      const head = sliceToWidth(word, width);
      lines.push(head);
      word = word.slice(head.length);
    }
    if (!word) continue;
    if (!line) line = word;
    else if (textWidth(line) + 1 + textWidth(word) <= width) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function hardWrap(text, width) {
  if (width <= 0) return [];
  const out = [];
  for (const chunk of String(text).split('\n')) {
    if (!chunk) {
      out.push('');
      continue;
    }
    let rest = chunk;
    while (textWidth(rest) > width) {
      const head = sliceToWidth(rest, width);
      out.push(head);
      rest = rest.slice(head.length);
    }
    out.push(rest);
  }
  return out.length ? out : [''];
}

// mode: 'wrap' (default), 'false', 'pre'
export function wrapText(text, width, mode = 'wrap') {
  const raw = String(text ?? '');
  if (mode === 'pre') return hardWrap(raw, width);
  const oneLine = collapse(raw);
  if (mode === 'false') return [oneLine];
  if (!oneLine) return [''];
  return wrapWords(oneLine, width);
}

export function maxTextWidth(text, mode = 'wrap') {
  const raw = String(text ?? '');
  if (mode === 'pre') {
    return raw.split('\n').reduce((m, l) => Math.max(m, textWidth(l)), 0);
  }
  return textWidth(collapse(raw));
}

export function padLine(text, width, align = 'left') {
  const t = truncate(text, width);
  const space = Math.max(0, width - textWidth(t));
  if (align === 'right') return ' '.repeat(space) + t;
  if (align === 'center') {
    const left = Math.floor(space / 2);
    return ' '.repeat(left) + t + ' '.repeat(space - left);
  }
  return t + ' '.repeat(space);
}

export function slugify(text, fallback = 'tab') {
  const s = collapse(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || fallback;
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function globToRegExp(pattern) {
  let out = '';
  for (const ch of String(pattern)) {
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else out += escapeRegExp(ch);
  }
  return new RegExp('^' + out + '$');
}

// ---- dates (UTC, so no DST surprises) ----

export function todayISO() {
  const d = new Date();
  return formatISO(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
}

export function formatISO(date) {
  return (
    String(date.getUTCFullYear()).padStart(4, '0') +
    '-' +
    String(date.getUTCMonth() + 1).padStart(2, '0') +
    '-' +
    String(date.getUTCDate()).padStart(2, '0')
  );
}

export function parseISODate(value) {
  if (value == null) return null;
  const s = String(value);
  if (s === 'today') return parseISODate(todayISO());
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

export function addDays(date, n) {
  return new Date(date.getTime() + n * 86400000);
}

export function addMonths(date, n) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + n;
  const target = new Date(Date.UTC(y, m, 1));
  const days = daysInMonth(target);
  return new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), days))
  );
}

export function addYears(date, n) {
  return addMonths(date, n * 12);
}

export function daysInMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

export function startOfMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function minDate(a, b) {
  return a && b ? (a.getTime() <= b.getTime() ? a : b) : a || b;
}

export function maxDate(a, b) {
  return a && b ? (a.getTime() >= b.getTime() ? a : b) : a || b;
}

export function clampDate(date, min, max) {
  let d = date;
  if (min && d.getTime() < min.getTime()) d = min;
  if (max && d.getTime() > max.getTime()) d = max;
  return d;
}
