// Cell canvas for fdialog. Layout and widgets draw into this grid; the grid is
// painted into an OpenTUI OptimizedBuffer each frame. Clipping is tracked here
// so widgets cannot bleed outside their containers.

import { RGBA, TextAttributes } from '@opentui/core';
import { COLOR_INDEX } from './colors.js';

const DEFAULT_FG = RGBA.defaultForeground();
const DEFAULT_BG = RGBA.defaultBackground();
const colorCache = new Map();

function toRGBA(color, isBg, colorEnabled) {
  if (!colorEnabled || !color || color === 'default') {
    return isBg ? DEFAULT_BG : DEFAULT_FG;
  }
  const key = (isBg ? 'b:' : 'f:') + color;
  let rgba = colorCache.get(key);
  if (rgba) return rgba;
  if (color.startsWith('#')) {
    rgba = RGBA.fromHex(color);
  } else {
    const idx = COLOR_INDEX[color];
    rgba = idx === undefined ? (isBg ? DEFAULT_BG : DEFAULT_FG) : RGBA.fromIndex(idx);
  }
  colorCache.set(key, rgba);
  return rgba;
}

export function attributesFor(style) {
  if (!style) return 0;
  let attrs = 0;
  if (style.bold) attrs |= TextAttributes.BOLD;
  if (style.dim) attrs |= TextAttributes.DIM;
  if (style.italic) attrs |= TextAttributes.ITALIC;
  if (style.underline) attrs |= TextAttributes.UNDERLINE;
  if (style.reverse) attrs |= TextAttributes.INVERSE;
  return attrs;
}

const BORDERS = {
  single: ['┌', '┐', '└', '┘', '─', '│'],
  double: ['╔', '╗', '╚', '╝', '═', '║'],
  rounded: ['╭', '╮', '╰', '╯', '─', '│'],
};

function isWide(ch) {
  const cp = ch.codePointAt(0);
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

export class Canvas {
  constructor(width, height) {
    this.w = Math.max(1, width);
    this.h = Math.max(1, height);
    this.chars = new Array(this.w * this.h).fill(' ');
    this.styles = new Array(this.w * this.h).fill(null);
    this.clips = [];
  }

  pushClip(x, y, w, h) {
    this.clips.push({ x0: x, y0: y, x1: x + w, y1: y + h });
  }

  popClip() {
    this.clips.pop();
  }

  inBounds(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    for (const c of this.clips) {
      if (x < c.x0 || y < c.y0 || x >= c.x1 || y >= c.y1) return false;
    }
    return true;
  }

  set(x, y, ch, style) {
    if (!this.inBounds(x, y)) return;
    const i = y * this.w + x;
    this.chars[i] = ch;
    this.styles[i] = style || null;
    if (ch && [...ch].length === 1 && isWide(ch) && x + 1 < this.w) {
      this.chars[i + 1] = '';
      this.styles[i + 1] = style || null;
    }
  }

  text(x, y, text, style, maxWidth = Infinity) {
    let cx = x;
    const limit = Math.min(this.w, x + maxWidth);
    for (const ch of String(text ?? '')) {
      if (cx >= limit) break;
      this.set(cx, y, ch, style);
      cx += isWide(ch) ? 2 : 1;
    }
  }

  fill(x, y, w, h, ch, style) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.set(xx, yy, ch, style);
    }
  }

  box(x, y, w, h, border = 'single', style = null, title = '', titleStyle = null) {
    if (w < 2 || h < 2) return;
    const [tl, tr, bl, br, hz, vt] = BORDERS[border] || BORDERS.single;
    for (let xx = x + 1; xx < x + w - 1; xx++) {
      this.set(xx, y, hz, style);
      this.set(xx, y + h - 1, hz, style);
    }
    for (let yy = y + 1; yy < y + h - 1; yy++) {
      this.set(x, yy, vt, style);
      this.set(x + w - 1, yy, vt, style);
    }
    this.set(x, y, tl, style);
    this.set(x + w - 1, y, tr, style);
    this.set(x, y + h - 1, bl, style);
    this.set(x + w - 1, y + h - 1, br, style);
    if (title && w > 4) {
      this.text(x + 2, y, ` ${title} `, titleStyle || style, w - 4);
    }
  }

  paintTo(buffer, colorEnabled = true) {
    const h = Math.min(this.h, buffer.height);
    const w = Math.min(this.w, buffer.width);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * this.w + x;
        const ch = this.chars[i];
        if (!ch) continue;
        const st = this.styles[i];
        if (ch === ' ' && (!st || (!st.bg && !st.reverse))) continue;
        const fg = toRGBA(st && st.fg, false, colorEnabled);
        const bg = toRGBA(st && st.bg, true, colorEnabled);
        buffer.setCell(x, y, ch, fg, bg, attributesFor(st));
      }
    }
  }
}
