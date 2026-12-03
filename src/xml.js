// A small, strict XML parser that keeps line/column positions for every
// element, attribute and text run. fdialog only needs the XML subset described
// in the spec, and error messages are part of the UX, so positions matter.

export class XmlError extends Error {
  constructor(message, line, col) {
    super(message);
    this.name = 'XmlError';
    this.line = line;
    this.col = col;
  }
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function parseXml(src) {
  let i = 0;
  let line = 1;
  let col = 1;
  const n = src.length;
  if (src.charCodeAt(0) === 0xfeff) i = 1;

  const fail = (msg, l = line, c = col) => {
    throw new XmlError(msg, l, c);
  };

  const adv = (k = 1) => {
    for (let j = 0; j < k && i < n; j++) {
      if (src[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  const ws = () => {
    while (i < n && /\s/.test(src[i])) adv();
  };

  const nameStart = (c) => /[A-Za-z_:]/.test(c || '');
  const nameChar = (c) => /[-A-Za-z0-9_:.]/.test(c || '');

  function readName() {
    if (!nameStart(src[i])) fail('expected a tag or attribute name');
    const start = i;
    while (i < n && nameChar(src[i])) adv();
    return src.slice(start, i);
  }

  function decode(raw, l, c) {
    let out = '';
    for (let j = 0; j < raw.length; j++) {
      const ch = raw[j];
      if (ch !== '&') {
        out += ch;
        continue;
      }
      const semi = raw.indexOf(';', j);
      if (semi < 0) fail('unterminated entity reference', l, c);
      const body = raw.slice(j + 1, semi);
      let rep;
      if (body[0] === '#') {
        const hex = body[1] === 'x' || body[1] === 'X';
        const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) {
          fail(`invalid character reference &${body};`, l, c);
        }
        try {
          rep = String.fromCodePoint(code);
        } catch {
          fail(`invalid character reference &${body};`, l, c);
        }
      } else {
        rep = ENTITIES[body];
        if (rep === undefined) fail(`unknown entity &${body};`, l, c);
      }
      out += rep;
      j = semi;
    }
    return out;
  }

  function skipComment() {
    const startLine = line;
    const startCol = col;
    const end = src.indexOf('-->', i + 4);
    if (end < 0) fail('unterminated comment', startLine, startCol);
    adv(end + 3 - i);
  }

  function expect(ch, msg) {
    if (src[i] !== ch) fail(msg || `expected '${ch}'`);
    adv();
  }

  function parseElement() {
    if (src[i] !== '<') fail('expected an element');
    const elLine = line;
    const elCol = col;
    adv();
    const tag = readName();
    if (src[i] === ':') fail('element names must be lowercase, without a namespace prefix');
    const attrs = {};
    const attrPos = {};
    let selfClosing = false;

    for (;;) {
      ws();
      if (i >= n) fail(`unclosed start tag <${tag}>`, elLine, elCol);
      if (src.startsWith('/>', i)) {
        adv(2);
        selfClosing = true;
        break;
      }
      if (src[i] === '>') {
        adv();
        break;
      }
      const al = line;
      const ac = col;
      const name = readName();
      ws();
      if (src[i] !== '=') fail(`expected '=' after attribute "${name}"`, line, col);
      adv();
      ws();
      const quote = src[i];
      if (quote !== '"' && quote !== "'") {
        fail(`expected a quoted value for attribute "${name}"`);
      }
      const qLine = line;
      const qCol = col;
      adv();
      const valueStart = i;
      while (i < n && src[i] !== quote) adv();
      if (i >= n) fail(`unterminated value for attribute "${name}"`, qLine, qCol);
      const raw = src.slice(valueStart, i);
      adv();
      if (raw.includes('<')) fail('"<" is not allowed in attribute values', al, ac);
      if (Object.prototype.hasOwnProperty.call(attrs, name)) {
        fail(`duplicate attribute "${name}"`, al, ac);
      }
      attrs[name] = decode(raw, al, ac);
      attrPos[name] = { line: al, col: ac };
    }

    const el = {
      tag,
      attrs,
      attrPos,
      children: [],
      textNodes: [],
      line: elLine,
      col: elCol,
      text: '',
    };

    if (!selfClosing) {
      for (;;) {
        if (i >= n) fail(`unclosed element <${tag}>`, elLine, elCol);
        if (src.startsWith('</', i)) {
          const closeLine = line;
          const closeCol = col;
          adv(2);
          const endTag = readName();
          ws();
          if (src[i] !== '>') fail(`expected '>' to close </${endTag}>`);
          adv();
          if (endTag !== tag) {
            fail(`mismatched closing tag </${endTag}>, expected </${tag}>`, closeLine, closeCol);
          }
          break;
        }
        if (src.startsWith('<!--', i)) {
          skipComment();
          continue;
        }
        if (src.startsWith('<![CDATA[', i)) {
          const cl = line;
          const cc = col;
          const end = src.indexOf(']]>', i + 9);
          if (end < 0) fail('unterminated CDATA section', cl, cc);
          const raw = src.slice(i + 9, end);
          adv(end + 3 - i);
          el.textNodes.push({ text: raw, line: cl, col: cc });
          continue;
        }
        if (src[i] === '<') {
          if (src[i + 1] === '!' || src[i + 1] === '?') {
            fail('unsupported markup inside an element');
          }
          el.children.push(parseElement());
          continue;
        }
        const tl = line;
        const tc = col;
        const start = i;
        while (i < n && src[i] !== '<') adv();
        const raw = src.slice(start, i);
        if (raw) el.textNodes.push({ text: decode(raw, tl, tc), line: tl, col: tc });
      }
    }

    el.text = el.textNodes.map((t) => t.text).join('');
    return el;
  }

  // Prolog: declarations and comments before the root.
  for (;;) {
    ws();
    if (src.startsWith('<?', i)) {
      const sl = line;
      const sc = col;
      const end = src.indexOf('?>', i + 2);
      if (end < 0) fail('unterminated XML declaration', sl, sc);
      adv(end + 2 - i);
      continue;
    }
    if (src.startsWith('<!--', i)) {
      skipComment();
      continue;
    }
    if (src.startsWith('<!DOCTYPE', i)) fail('DOCTYPE declarations are not supported');
    break;
  }

  if (i >= n) fail('no root element');
  const root = parseElement();

  ws();
  while (src.startsWith('<!--', i)) {
    skipComment();
    ws();
  }
  if (i < n) fail('unexpected content after the root element');
  return root;
}
