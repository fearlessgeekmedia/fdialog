// CSS-like stylesheet parsing, theme presets, selector matching and cascade.

import { collapse } from './util.js';

export const COLOR_NAMES = new Set([
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'bright-black',
  'bright-red',
  'bright-green',
  'bright-yellow',
  'bright-blue',
  'bright-magenta',
  'bright-cyan',
  'bright-white',
  'default',
]);

const STYLE_PROPS = new Set([
  'fg',
  'bg',
  'border-fg',
  'title-fg',
  'bold',
  'dim',
  'italic',
  'underline',
  'reverse',
]);

const PSEUDO = new Set(['focus', 'disabled', 'invalid']);

export class StyleError extends Error {
  constructor(message, line, col) {
    super(message);
    this.name = 'StyleError';
    this.line = line;
    this.col = col;
  }
}

function parseBooleanProp(name, value, line, col) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new StyleError(`${name} must be true or false, found "${value}"`, line, col);
}

function validColor(value) {
  if (COLOR_NAMES.has(value)) return true;
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}

function parseSelector(selector, line, col) {
  const text = selector.trim();
  if (!text) throw new StyleError('empty selector', line, col);
  if (text.includes(' ')) {
    throw new StyleError(`descendant selectors are not supported: "${text}"`, line, col);
  }
  const m = /^([a-z][a-z0-9]*)?((?:[.#][A-Za-z_][A-Za-z0-9_-]*)*)(?::([a-z][a-z0-9-]*))?$/.exec(
    text
  );
  if (!m) throw new StyleError(`invalid selector "${text}"`, line, col);
  const tag = m[1] || null;
  const rest = m[2] || '';
  const classes = [];
  let id = null;
  const re = /([.#])([A-Za-z_][A-Za-z0-9_-]*)/g;
  let part;
  while ((part = re.exec(rest))) {
    if (part[1] === '.') classes.push(part[2]);
    else id = part[2];
  }
  const pseudo = m[3] || null;
  if (pseudo && !PSEUDO.has(pseudo)) {
    throw new StyleError(`unknown pseudo-class ":${pseudo}"`, line, col);
  }
  if (!tag && !id && !classes.length && !pseudo) {
    throw new StyleError(`invalid selector "${text}"`, line, col);
  }
  const specificity =
    (id ? 100 : 0) + (classes.length ? 10 * classes.length : 0) + (tag ? 1 : 0) + (pseudo ? 10 : 0);
  return { tag, id, classes, pseudo, specificity, text };
}

export function parseStyleSheet(text, baseLine = 1, baseCol = 1) {
  const rules = [];
  let idx = 0;

  const posAt = (offset) => {
    const before = text.slice(0, offset);
    let nl = 0;
    let last = -1;
    for (let i = 0; i < before.length; i++) {
      if (before[i] === '\n') {
        nl++;
        last = i;
      }
    }
    return { line: baseLine + nl, col: nl === 0 ? baseCol + offset : offset - last };
  };

  while (idx < text.length) {
    while (idx < text.length && /\s/.test(text[idx])) idx++;
    if (idx >= text.length) break;
    const selStart = idx;
    const brace = text.indexOf('{', idx);
    if (brace < 0) {
      const p = posAt(selStart);
      throw new StyleError('expected "{" after selector', p.line, p.col);
    }
    const selectorText = text.slice(selStart, brace);
    if (selectorText.includes('}')) {
      const p = posAt(selStart);
      throw new StyleError('expected "{" after selector', p.line, p.col);
    }
    const close = text.indexOf('}', brace + 1);
    if (close < 0) {
      const p = posAt(brace);
      throw new StyleError('unterminated rule: expected "}"', p.line, p.col);
    }
    const declText = text.slice(brace + 1, close);
    if (declText.includes('{')) {
      const p = posAt(brace);
      throw new StyleError('nested rules are not supported', p.line, p.col);
    }
    const pSel = posAt(selStart);
    const selectors = selectorText
      .split(',')
      .map((s) => parseSelector(s, pSel.line, pSel.col));

    const props = {};
    let dStart = brace + 1;
    for (const rawDecl of declText.split(';')) {
      const declOffset = dStart;
      dStart += rawDecl.length + 1;
      const decl = rawDecl.trim();
      if (!decl) continue;
      const p = posAt(declOffset + rawDecl.indexOf(decl));
      const colon = decl.indexOf(':');
      if (colon < 0) {
        throw new StyleError(`expected "property: value", found "${decl}"`, p.line, p.col);
      }
      const name = decl.slice(0, colon).trim();
      const value = collapse(decl.slice(colon + 1));
      if (!STYLE_PROPS.has(name)) {
        throw new StyleError(`unknown style property "${name}"`, p.line, p.col);
      }
      if (!value) throw new StyleError(`missing value for "${name}"`, p.line, p.col);
      if (name === 'fg' || name === 'bg' || name === 'border-fg' || name === 'title-fg') {
        if (!validColor(value)) {
          throw new StyleError(`invalid color "${value}"`, p.line, p.col);
        }
        props[name] = value;
      } else {
        props[name] = parseBooleanProp(name, value, p.line, p.col);
      }
    }

    for (const selector of selectors) {
      rules.push({ selector, props, line: pSel.line, col: pSel.col });
    }
    idx = close + 1;
  }
  return rules;
}

// Built-in themes are ordinary stylesheets. Lowest precedence is `default`.
const DEFAULT_THEME = `
  window        { border-fg: default; title-fg: bright-white; }
  label         { fg: default; }
  button        { fg: default; bg: default; }
  button:focus  { fg: black; bg: bright-cyan; bold: true; }
  input:focus   { underline: true; }
  textarea:focus { underline: true; }
`;

const CLASSIC_THEME = `
  window, pane, tab     { fg: white; bg: blue; border-fg: white; title-fg: bright-yellow; }
  label                 { fg: white; }
  button                { fg: black; bg: cyan; }
  button:focus          { fg: black; bg: bright-yellow; bold: true; }
  input, textarea       { fg: bright-white; bg: blue; }
  menu, select          { fg: white; bg: blue; }
  tabs, calendar        { fg: white; bg: blue; }
  separator             { fg: white; }
`;

const MONO_THEME = `
  window, pane, tab, tabs, label, button, input, textarea, checkbox, radio,
  select, menu, group, filepicker, calendar, progress, separator, spacer {
    fg: default; bg: default; border-fg: default; title-fg: default;
  }
  button:focus          { reverse: true; bold: true; }
`;

const DARK_THEME = `
  window, pane, tab     { fg: white; bg: black; border-fg: bright-black; title-fg: bright-cyan; }
  button                { fg: white; bg: bright-black; }
  button:focus          { fg: black; bg: bright-cyan; bold: true; }
  input, textarea       { fg: bright-white; bg: black; }
  label                 { fg: white; }
`;

const LIGHT_THEME = `
  window, pane, tab     { fg: black; bg: white; border-fg: black; title-fg: blue; }
  button                { fg: white; bg: bright-black; }
  button:focus          { fg: white; bg: blue; bold: true; }
  label                 { fg: black; }
`;

const THEMES = {
  default: '',
  classic: CLASSIC_THEME,
  mono: MONO_THEME,
  dark: DARK_THEME,
  light: LIGHT_THEME,
};

export const BUILTIN_THEMES = new Set(Object.keys(THEMES));

export function builtinThemeRules(name) {
  const text = THEMES[name];
  if (text === undefined) return null;
  return parseStyleSheet(text);
}

export function baseRules() {
  return parseStyleSheet(DEFAULT_THEME);
}

export function ruleMatches(selector, node, ui) {
  if (selector.tag && selector.tag !== node.tag) return false;
  if (selector.id && selector.id !== node.id) return false;
  if (selector.classes.length) {
    for (const c of selector.classes) {
      if (!node.classes.includes(c)) return false;
    }
  }
  if (selector.pseudo) {
    if (selector.pseudo === 'focus') {
      if (ui.focusUid !== node.uid) return false;
    } else if (selector.pseudo === 'disabled') {
      if (!node.disabled) return false;
    } else if (selector.pseudo === 'invalid') {
      if (!ui.invalid.has(node.uid)) return false;
    }
  }
  return true;
}

// Rules must already be in cascade order (specificity ascending, source order
// preserved for equal specificity).
export function sortRules(rules) {
  return rules
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.selector.specificity - b.r.selector.specificity || a.i - b.i)
    .map((x) => x.r);
}

export function resolveStyle(rules, node, ui, inherited) {
  const style = {};
  if (inherited) {
    if (inherited.fg !== undefined) style.fg = inherited.fg;
    if (inherited.bg !== undefined) style.bg = inherited.bg;
  }
  for (const rule of rules) {
    if (ruleMatches(rule.selector, node, ui)) Object.assign(style, rule.props);
  }
  if (node.inlineStyle) Object.assign(style, node.inlineStyle);
  return style;
}

export function parseInlineStyle(text) {
  const style = {};
  for (const token of collapse(text).split(' ').filter(Boolean)) {
    if (!STYLE_PROPS.has(token) || ['fg', 'bg', 'border-fg', 'title-fg'].includes(token)) {
      throw new Error(`unknown label style "${token}"`);
    }
    style[token] = true;
  }
  return style;
}
