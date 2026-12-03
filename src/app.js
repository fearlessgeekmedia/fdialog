// Application loop: OpenTUI renderer, keyboard handling, window flow, live
// progress feeds and result collection.

import fs from 'node:fs';
import tty from 'node:tty';
import readline from 'node:readline';
import { execSync, spawn } from 'node:child_process';
import { createCliRenderer, Renderable } from '@opentui/core';
import { Canvas } from './canvas.js';
import { layoutWindow } from './layout.js';
import { drawDocument } from './draw.js';
import { refreshVisibility, collectValues } from './doc.js';
import {
  focusNode,
  initWindowFocus,
  moveFocus,
  setFocus,
  setTab,
  handleWidgetKey,
  validateWindow,
  insertText,
} from './controls.js';
import { filepickerType, filepickerValue } from './files.js';

export class TerminalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TerminalError';
  }
}

export function terminalSize() {
  try {
    const out = execSync('stty size < /dev/tty', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const [rows, cols] = out.split(/\s+/).map(Number);
    if (rows > 0 && cols > 0) return { w: cols, h: rows };
  } catch {
    // fall through to environment/default sizing
  }
  const cols = Number(process.env.COLUMNS);
  const rows = Number(process.env.LINES);
  if (cols > 0 && rows > 0) return { w: cols, h: rows };
  return { w: 80, h: 24 };
}

class Screen extends Renderable {
  constructor(ctx, app) {
    super(ctx, {
      id: 'fdialog-screen',
      width: '100%',
      height: '100%',
      onMouseDown: (event) => app.onMouseDown(event),
    });
    this.app = app;
  }

  renderSelf(buffer) {
    this.app.paint(buffer, this.ctx);
  }
}

export class App {
  constructor(doc, opts = {}) {
    this.doc = doc;
    this.opts = opts;
    this.window = opts.window || doc.windows[0];
    this.byUid = doc.byUid;
    this.rules = doc.styleRules;
    this.colorEnabled = opts.colorEnabled !== false;
    this.quiet = !!opts.quiet;

    this.visited = new Set();
    this.savedFocus = new Map();
    this.focusUid = null;
    this.focusables = [];
    this.invalid = new Set();
    this.error = null;
    this.dropdown = null;
    this.overwrite = null;
    this.cursor = null;

    this.renderer = null;
    this.screen = null;
    this.resolveRun = null;
    this.finished = null;
    this.feeds = [];
    this.infoboxTimer = null;
    this.animTimer = null;
  }

  async run() {
    const size = terminalSize();
    if (size.w < 4 || size.h < 3) {
      throw new TerminalError('terminal is too small');
    }

    let fd;
    try {
      fd = fs.openSync('/dev/tty', 'r+');
    } catch {
      throw new TerminalError('cannot open /dev/tty (no controlling terminal)');
    }

    const stdin = new tty.ReadStream(fd);
    const stdout = fs.createWriteStream('/dev/tty');
    stdout.columns = size.w;
    stdout.rows = size.h;
    stdout.isTTY = true;
    stdin.on('error', () => {});
    stdout.on('error', () => {});
    this.fd = fd;
    this.stdinStream = stdin;
    this.stdoutStream = stdout;

    try {
      this.renderer = await createCliRenderer({
        stdin,
        stdout,
        width: size.w,
        height: size.h,
        screenMode: 'alternate-screen',
        exitOnCtrlC: false,
        consoleMode: 'disabled',
        autoFocus: false,
        useMouse: true,
        enableMouseMovement: false,
        targetFps: 30,
      });
    } catch (err) {
      throw new TerminalError(err?.message || 'cannot initialize terminal');
    }

    this.screen = new Screen(this.renderer, this);
    this.renderer.root.add(this.screen);

    this.renderer.keyInput.on('keypress', (key) => this.onKey(key));
    this.renderer.keyInput.on('paste', (event) => this.onPaste(event));
    this.renderer.on('resize', () => this.render());

    this.startWindow(this.window);

    this.animTimer = setInterval(() => {
      if (this.hasIndeterminate()) this.render();
    }, 120);
    this.animTimer.unref?.();

    return await new Promise((resolve) => {
      this.resolveRun = resolve;
    });
  }

  render() {
    if (this.finished || !this.renderer) return;
    this.renderer.requestRender();
  }

  hasIndeterminate() {
    return this.doc.allNodes.some(
      (n) =>
        n.tag === 'progress' &&
        n.indeterminate &&
        n.window === this.window &&
        n.visible
    );
  }

  paint(buffer, ctx) {
    if (!this.window) return;
    const w = buffer.width;
    const h = buffer.height;
    const canvas = new Canvas(w, h);
    layoutWindow(this.window, w, h);
    drawDocument(this.doc, canvas, this);
    canvas.paintTo(buffer, this.colorEnabled);
    if (this.cursor) {
      const x = Math.max(0, Math.min(w - 1, this.cursor.x));
      const y = Math.max(0, Math.min(h - 1, this.cursor.y));
      // OpenTUI's cursor coordinates are 1-based; canvas cells are 0-based.
      ctx.setCursorPosition(x + 1, y + 1, true);
    } else {
      ctx.setCursorPosition(0, 0, false);
    }
  }

  startWindow(win) {
    if (!win) return;
    if (this.window) this.savedFocus.set(this.window.key, this.focusUid);
    this.stopFeeds();
    if (this.infoboxTimer) {
      clearTimeout(this.infoboxTimer);
      this.infoboxTimer = null;
    }

    this.window = win;
    this.visited.add(win.key);
    this.invalid = new Set();
    this.error = null;
    this.dropdown = null;
    this.overwrite = null;

    refreshVisibility(this.doc);
    initWindowFocus(this, win, this.savedFocus.get(win.key));
    this.startFeeds(win);

    if (win.shortcut === 'infobox') {
      const timeout = Number(win.attrs.timeout);
      if (Number.isFinite(timeout) && timeout > 0) {
        this.infoboxTimer = setTimeout(() => this.finish(0, null), timeout * 1000);
      }
    }
    this.render();
  }

  afterChange() {
    refreshVisibility(this.doc);
    const current = focusNode(this);
    if (!current || !current.visible || current.disabled) {
      initWindowFocus(this, this.window, this.focusUid);
    }
    if (this.dropdown && !this.dropdown.node.visible) this.dropdown = null;
  }

  defaultButton() {
    const walk = (node) => {
      for (const child of node.children) {
        if (!child.visible) continue;
        if (child.tag === 'button' && !child.disabled && child.default) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this.window);
  }

  cancelButton() {
    const walk = (node) => {
      for (const child of node.children) {
        if (!child.visible) continue;
        if (child.tag === 'button' && !child.disabled && child.cancel) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this.window);
  }

  hotkeyButton(letter) {
    const lower = letter.toLowerCase();
    let found = null;
    const walk = (node) => {
      for (const child of node.children) {
        if (!child.visible || found) continue;
        if (
          child.tag === 'button' &&
          !child.disabled &&
          child.hotkey === lower
        ) {
          found = child;
          return;
        }
        walk(child);
      }
    };
    walk(this.window);
    return found;
  }

  onKey(key) {
    if (this.finished || !this.window) return;

    if (key.ctrl && key.name === 'c') {
      this.finish(1, null, { silent: true });
      return;
    }

    if (this.window.shortcut === 'infobox') {
      this.finish(0, null);
      return;
    }

    if (this.overwrite) {
      this.handleOverwriteKey(key);
      return;
    }

    if (key.name === 'escape') {
      if (this.dropdown) {
        this.dropdown = null;
        this.render();
        return;
      }
      const cancel = this.cancelButton();
      if (cancel) this.activateButton(cancel);
      else this.finish(1, 'cancel');
      return;
    }

    const alt = key.meta || key.option;
    if (alt && /^[a-zA-Z]$/.test(key.name)) {
      const button = this.hotkeyButton(key.name);
      if (button) this.activateButton(button);
      return;
    }

    if (alt && /^[1-9]$/.test(key.name)) {
      const index = Number(key.name) - 1;
      let tabs = null;
      const current = focusNode(this);
      if (current && current.tag === 'tabs') tabs = current;
      if (!tabs) {
        tabs = this.doc.allNodes.find(
          (n) => n.tag === 'tabs' && n.window === this.window && n.visible
        );
      }
      if (tabs && setTab(this, tabs, index)) this.afterChange();
      this.render();
      return;
    }

    if (key.name === 'tab') {
      moveFocus(this, key.shift ? -1 : 1);
      this.render();
      return;
    }

    const node = focusNode(this);

    if (key.name === 'return') {
      if (node && node.tag === 'textarea' && !key.ctrl) {
        if (handleWidgetKey(this, node, key)) this.afterChange();
        this.render();
        return;
      }
      if (node && node.tag === 'button') {
        this.activateButton(node);
        return;
      }
      const wasOpen = !!(this.dropdown && this.dropdown.node === node);
      const result = node ? handleWidgetKey(this, node, key) : false;
      if (result && result.submit) {
        const def = this.defaultButton();
        if (def) this.activateButton(def);
        else this.finish(0, 'ok');
        return;
      }
      if (wasOpen || result === true) {
        this.afterChange();
        this.render();
        return;
      }
      const def = this.defaultButton();
      if (def) this.activateButton(def);
      else this.render();
      return;
    }

    if (key.name === 'space' && node && node.tag === 'button') {
      this.activateButton(node);
      return;
    }

    const changed = handleWidgetKey(this, node, key);
    if (changed) this.afterChange();
    this.render();
  }

  onMouseDown(event) {
    if (this.finished || !this.window) return;
    if (event.button !== 0) return;
    const button = this.buttonAt(event.x, event.y);
    if (!button) return;
    event.preventDefault?.();
    setFocus(this, button);
    this.activateButton(button);
  }

  buttonAt(x, y) {
    for (const node of this.doc.allNodes) {
      if (
        node.tag !== 'button' ||
        node.window !== this.window ||
        !node.visible ||
        node.disabled
      ) {
        continue;
      }
      const r = node.rect;
      if (r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
        return node;
      }
    }
    return null;
  }

  onPaste(event) {
    if (this.finished) return;
    const node = focusNode(this);
    if (!node) return;
    const text = Buffer.from(event.bytes).toString('utf8');
    let changed = false;
    if (node.tag === 'input') {
      changed = insertText(node, text.replace(/[\r\n]+/g, ' '));
    } else if (node.tag === 'textarea') {
      changed = insertText(node, text);
    } else if (node.tag === 'filepicker' && node.mode === 'save') {
      for (const ch of text.replace(/[\r\n]+/g, '')) {
        changed = filepickerType(node, ch) || changed;
      }
    }
    if (changed) {
      this.afterChange();
      this.render();
    }
  }

  pendingOverwrite() {
    for (const node of this.doc.allNodes) {
      if (
        node.tag !== 'filepicker' ||
        node.window !== this.window ||
        !node.visible ||
        node.disabled ||
        node.mode !== 'save'
      ) {
        continue;
      }
      const value = filepickerValue(node);
      if (
        typeof value === 'string' &&
        value !== '' &&
        node.overwriteOk !== value &&
        fs.existsSync(value)
      ) {
        return { node, path: value };
      }
    }
    return null;
  }

  handleOverwriteKey(key) {
    const ow = this.overwrite;
    if (!ow) return;
    const name = key.name;
    if (name === 'escape' || name === 'n') {
      this.overwrite = null;
      if (ow.node.visible) setFocus(this, ow.node);
      this.render();
      return;
    }
    if (name === 'y') {
      this.confirmOverwrite();
      return;
    }
    if (name === 'left' || name === 'right' || name === 'tab') {
      ow.choice = ow.choice === 'yes' ? 'no' : 'yes';
      this.render();
      return;
    }
    if (name === 'return' || name === 'space') {
      if (ow.choice === 'yes') this.confirmOverwrite();
      else {
        this.overwrite = null;
        if (ow.node.visible) setFocus(this, ow.node);
        this.render();
      }
    }
  }

  confirmOverwrite() {
    const ow = this.overwrite;
    if (!ow) return;
    this.overwrite = null;
    ow.node.overwriteOk = ow.path;
    this.render();
    this.activateButton(ow.button);
  }

  activateButton(button) {
    if (!button || button.disabled || this.finished) return;
    const needsValidation = button.cancel
      ? button.attrs.validate === 'true'
      : button.validate !== false;
    if (needsValidation) {
      const result = validateWindow(this.window, this);
      if (!result.ok) {
        this.render();
        return;
      }
    }
    if (!button.cancel) {
      const pending = this.pendingOverwrite();
      if (pending) {
        this.overwrite = { ...pending, choice: 'no', button };
        this.render();
        return;
      }
    }
    if (button.gotoId) {
      const target = this.doc.windowsById.get(button.gotoId);
      if (target) this.startWindow(target);
      return;
    }
    if (button.cancel) this.finish(1, button.value);
    else this.finish(0, button.value);
  }

  startFeeds(win) {
    for (const node of this.doc.allNodes) {
      if (node.tag !== 'progress' || node.window !== win || !node.source) continue;
      this.startFeed(node);
    }
  }

  startFeed(node) {
    const feed = { node, rl: null, stream: null, child: null, usesStdin: false };
    const source = node.source;
    let input;

    if (source === 'stdin') {
      input = process.stdin;
      feed.usesStdin = true;
    } else if (source.startsWith('file:')) {
      const file = source.slice(5);
      try {
        feed.stream = fs.createReadStream(file);
      } catch (err) {
        node.sourceError = err.message;
        return;
      }
      input = feed.stream;
    } else if (source.startsWith('cmd:')) {
      const command = source.slice(4);
      const shell = process.env.SHELL || '/bin/sh';
      try {
        feed.child = spawn(shell, ['-c', command], {
          stdio: ['ignore', 'pipe', 'inherit'],
        });
      } catch (err) {
        node.sourceError = err.message;
        return;
      }
      feed.stream = feed.child.stdout;
      input = feed.stream;
    } else {
      return;
    }

    input.on?.('error', (err) => {
      node.sourceError = err.message;
      this.render();
    });

    feed.rl = readline.createInterface({ input });
    feed.rl.on('line', (line) => {
      if (this.finished) return;
      this.onFeedLine(node, line);
    });
    feed.rl.on('close', () => {
      if (this.finished) return;
      this.onFeedEnd(node);
    });
    this.feeds.push(feed);
  }

  stopFeeds() {
    for (const feed of this.feeds) {
      try {
        feed.rl?.close();
      } catch {
        // ignore
      }
      try {
        if (feed.stream && feed.stream !== process.stdin) feed.stream.destroy();
      } catch {
        // ignore
      }
      try {
        feed.child?.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    if (this.feeds.some((f) => f.usesStdin)) {
      try {
        process.stdin.pause();
      } catch {
        // ignore
      }
    }
    this.feeds = [];
  }

  setFeedLabel(node, text) {
    if (!node.labelFor) return;
    const target = this.doc.byId.get(node.labelFor);
    if (!target) return;
    target.text = text;
    target.rawText = text;
  }

  onFeedLine(node, line) {
    const text = line.replace(/\r$/, '');
    const trimmed = text.trim();
    if (trimmed === 'done') {
      node.progressValue = node.progressMax;
      this.completeProgress();
      return;
    }
    if (text.startsWith('#')) {
      this.setFeedLabel(node, text.slice(1).trim());
      this.render();
      return;
    }
    if (node.indeterminate) return;
    const match = /^\s*(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(text);
    if (!match) return;
    const pct = Number(match[1]);
    node.progressValue = Math.max(
      0,
      Math.min(node.progressMax, (node.progressMax * pct) / 100)
    );
    if (match[2]) this.setFeedLabel(node, match[2].trim());
    this.render();
  }

  onFeedEnd(node) {
    node.progressValue = node.progressMax;
    const def = this.defaultButton();
    if (node.autoclose || !def) this.completeProgress();
    else this.render();
  }

  completeProgress() {
    const def = this.defaultButton();
    if (def) this.activateButton(def);
    else this.finish(0, 'ok');
  }

  finish(code, buttonValue, opts = {}) {
    if (this.finished) return;
    this.finished = {
      code,
      buttonValue,
      silent: !!opts.silent,
      window: this.window,
    };
    this.stopFeeds();
    if (this.infoboxTimer) clearTimeout(this.infoboxTimer);
    if (this.animTimer) clearInterval(this.animTimer);
    this.infoboxTimer = null;
    this.animTimer = null;

    const renderer = this.renderer;
    this.renderer = null;
    this.screen = null;

    const done = async () => {
      if (renderer) {
        try {
          renderer.destroy();
          await renderer.closed;
        } catch {
          // the terminal has already been restored or is unusable
        }
      }
      try {
        this.stdinStream?.destroy();
      } catch {
        // ignore
      }
      try {
        this.stdoutStream?.end();
      } catch {
        // ignore
      }
      try {
        if (this.fd !== undefined) fs.closeSync(this.fd);
      } catch {
        // the renderer may already have closed it
      }
      this.stdinStream = null;
      this.stdoutStream = null;
      this.fd = undefined;
      if (this.resolveRun) this.resolveRun(this.finished);
    };
    void done();
  }

  resultValues() {
    if (!this.finished) return {};
    if (this.finished.code === 1) {
      const values = {};
      if (this.finished.buttonValue != null) {
        values.button = this.finished.buttonValue;
      }
      if (this.window && this.window.id) values.window = this.window.id;
      return values;
    }
    if (this.finished.code !== 0) return {};
    return collectValues(
      this.doc,
      this.visited,
      this.window,
      this.finished.buttonValue
    );
  }
}
