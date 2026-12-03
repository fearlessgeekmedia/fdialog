#!/usr/bin/env bun
// fdialog command line entrypoint.

import fs from 'node:fs';
import { DocError, loadDocument } from './doc.js';
import { parseXml, XmlError } from './xml.js';
import {
  BUILTIN_THEMES,
  StyleError,
  builtinThemeRules,
  parseStyleSheet,
} from './style.js';
import { formatValues } from './output.js';
import { App, TerminalError } from './app.js';

const VERSION = '0.0.1';

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

const HELP = `Usage:
  fdialog [options] <file.xml>
  fdialog [options] --msgbox|--yesno|--confirm "text"
  fdialog [options] - < file.xml

Options:
  --window <id>          show this window first
  --set name=value       define a value for \${name} interpolation (repeatable)
  --format env|bash|json output format (default: env)
  --sep <text>           multi-value separator for env output (default: newline)
  --theme <name|path>    default, classic, mono, dark, light, or a theme file
  --check                validate the document and print nothing
  --quiet                no stdout output on cancel
  --title <text>         title for command-line shortcuts
  --default yes|no|ok|cancel  initial button for --yesno/--confirm
  --width <size>         width for command-line shortcuts
  --height <size>        height for command-line shortcuts
  --version              print the version
  --help                 print this help
`;

function xmlEscape(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseArgs(argv) {
  const opts = {
    vars: {},
    format: 'env',
    sep: '\n',
    quiet: false,
    check: false,
    window: null,
    theme: null,
    shortcut: null,
    text: null,
    title: null,
    defaultChoice: null,
    width: null,
    height: null,
    file: null,
    help: false,
    version: false,
  };

  let i = 0;
  const need = (name) => {
    if (i + 1 >= argv.length) throw new UsageError(`${name} requires a value`);
    return argv[++i];
  };

  while (i < argv.length) {
    const arg = argv[i];

    if (arg === '--') {
      i++;
      for (; i < argv.length; i++) {
        if (opts.file !== null) throw new UsageError('only one document may be given');
        opts.file = argv[i];
      }
      break;
    }

    if (arg === '-') {
      if (opts.file !== null) throw new UsageError('only one document may be given');
      opts.file = '-';
      i++;
      continue;
    }

    if (arg === '' || !arg.startsWith('-')) {
      if (opts.file !== null) throw new UsageError('only one document may be given');
      opts.file = arg;
      i++;
      continue;
    }

    let name = arg;
    let inline = null;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        name = arg.slice(0, eq);
        inline = arg.slice(eq + 1);
      }
    }
    const value = () => (inline !== null ? inline : need(name));

    switch (name) {
      case '--help':
      case '-h':
        opts.help = true;
        i++;
        break;
      case '--version':
      case '-V':
        opts.version = true;
        i++;
        break;
      case '--window':
        opts.window = value();
        i++;
        break;
      case '--set': {
        const pair = value();
        const eq = pair.indexOf('=');
        if (eq < 1) throw new UsageError('--set expects name=value');
        const key = pair.slice(0, eq);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          throw new UsageError(`invalid variable name "${key}"`);
        }
        opts.vars[key] = pair.slice(eq + 1);
        i++;
        break;
      }
      case '--format': {
        const format = value();
        if (!['env', 'bash', 'json'].includes(format)) {
          throw new UsageError('--format must be env, bash or json');
        }
        opts.format = format;
        i++;
        break;
      }
      case '--sep':
        opts.sep = value();
        i++;
        break;
      case '--theme':
        opts.theme = value();
        i++;
        break;
      case '--check':
        opts.check = true;
        i++;
        break;
      case '--quiet':
        opts.quiet = true;
        i++;
        break;
      case '--title':
        opts.title = value();
        i++;
        break;
      case '--default':
        opts.defaultChoice = value();
        i++;
        break;
      case '--width':
        opts.width = value();
        i++;
        break;
      case '--height':
        opts.height = value();
        i++;
        break;
      case '--msgbox':
      case '--yesno':
      case '--confirm':
        if (opts.shortcut) {
          throw new UsageError('choose only one of --msgbox, --yesno, --confirm');
        }
        opts.shortcut = name.slice(2);
        opts.text = value();
        i++;
        break;
      default:
        throw new UsageError(`unknown option "${name}"`);
    }
  }
  return opts;
}

function buildShortcutSource(opts) {
  const attrs = [];
  const add = (name, value) => {
    if (value !== null && value !== undefined && value !== '') {
      attrs.push(`${name}="${xmlEscape(value)}"`);
    }
  };
  add('title', opts.title);
  add('width', opts.width);
  add('height', opts.height);
  if (opts.defaultChoice !== null) add('default', opts.defaultChoice);
  const attrText = attrs.length ? ' ' + attrs.join(' ') : '';
  const body = xmlEscape(opts.text ?? '');
  const tag = opts.shortcut;
  return `<fdialog version="0.2"><${tag}${attrText}>${body}</${tag}></fdialog>`;
}

function loadTheme(arg) {
  if (BUILTIN_THEMES.has(arg)) return builtinThemeRules(arg) || [];

  let source;
  try {
    source = fs.readFileSync(arg, 'utf8');
  } catch (err) {
    throw new DocError(err.message, arg, 1, 1);
  }

  let root;
  try {
    root = parseXml(source);
  } catch (err) {
    if (err instanceof XmlError) throw new DocError(err.message, arg, err.line, err.col);
    throw err;
  }
  if (root.tag !== 'fdialog') {
    throw new DocError('root element must be <fdialog>', arg, root.line, root.col);
  }
  const styles = root.children.filter((c) => c.tag === 'style');
  const other = root.children.find((c) => c.tag !== 'style');
  if (other) {
    throw new DocError(
      'a theme may only contain a <style> block',
      arg,
      other.line,
      other.col
    );
  }
  if (styles.length > 1) {
    throw new DocError(
      'only one <style> block is allowed',
      arg,
      styles[1].line,
      styles[1].col
    );
  }
  if (!styles.length) return [];

  const el = styles[0];
  const text = el.textNodes.map((t) => t.text).join('');
  const first = el.textNodes[0] || { line: el.line, col: el.col + 7 };
  try {
    return parseStyleSheet(text, first.line, first.col);
  } catch (err) {
    if (err instanceof StyleError) {
      throw new DocError(err.message, arg, err.line, err.col);
    }
    throw err;
  }
}

async function main(argv) {
  const opts = parseArgs(argv);

  if (opts.help) {
    process.stdout.write(HELP + '\n');
    return 0;
  }
  if (opts.version) {
    process.stdout.write(`fdialog ${VERSION}\n`);
    return 0;
  }

  if (opts.shortcut && opts.file !== null) {
    throw new UsageError('a document file and a shortcut cannot be combined');
  }
  if (!opts.shortcut && opts.file === null) {
    throw new UsageError('no document given (pass a file, "-", or a shortcut)');
  }

  if (opts.shortcut === 'yesno' && opts.defaultChoice !== null) {
    if (!['yes', 'no'].includes(opts.defaultChoice)) {
      throw new UsageError('--default must be yes or no for --yesno');
    }
  }
  if (opts.shortcut === 'confirm' && opts.defaultChoice !== null) {
    if (!['ok', 'cancel'].includes(opts.defaultChoice)) {
      throw new UsageError('--default must be ok or cancel for --confirm');
    }
  }

  const themeRules = opts.theme ? loadTheme(opts.theme) : [];

  let source;
  let file;
  let docFromStdin = false;
  if (opts.shortcut) {
    source = buildShortcutSource(opts);
    file = '<command-line>';
  } else if (opts.file === '-') {
    try {
      source = fs.readFileSync(0, 'utf8');
    } catch (err) {
      throw new DocError(err.message, '<stdin>', 1, 1);
    }
    file = '<stdin>';
    docFromStdin = true;
  } else {
    try {
      source = fs.readFileSync(opts.file, 'utf8');
    } catch (err) {
      throw new DocError(err.message, opts.file, 1, 1);
    }
    file = opts.file;
  }

  const doc = loadDocument(source, {
    file,
    vars: opts.vars,
    themeRules,
    docFromStdin,
  });

  if (opts.check) return 0;

  let win = doc.windows[0];
  if (opts.window) {
    win = doc.windowsById.get(opts.window);
    if (!win) {
      throw new DocError(`no window with id "${opts.window}"`, file, 1, 1);
    }
  }

  const colorEnabled = !(
    process.env.NO_COLOR !== undefined || opts.theme === 'mono'
  );
  const app = new App(doc, { window: win, quiet: opts.quiet, colorEnabled });
  const result = await app.run();

  if (result.silent) return 1;

  if (result.code === 0 || (result.code === 1 && !opts.quiet)) {
    const values = app.resultValues();
    const text = formatValues(values, opts.format, opts.sep);
    if (text !== '') process.stdout.write(text + '\n');
  }
  return result.code;
}

function finishProcess(code) {
  process.exitCode = code;
  // Flush stdout, then exit so lingering terminal/stream handles cannot keep
  // a compiled CLI alive after the dialog is gone.
  const leave = () => process.exit(code);
  process.stdout.write('', leave);
  const timer = setTimeout(leave, 500);
  timer.unref?.();
}

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => {
      finishProcess(code);
    })
    .catch((err) => {
      if (err instanceof DocError) {
        process.stderr.write(
          `${err.file}:${err.line}:${err.col}: ${err.message}\n`
        );
        finishProcess(2);
      } else if (err instanceof UsageError) {
        process.stderr.write(`fdialog: ${err.message}\n`);
        finishProcess(2);
      } else if (err instanceof TerminalError) {
        process.stderr.write(`fdialog: ${err.message}\n`);
        finishProcess(3);
      } else {
        process.stderr.write(`fdialog: ${err.message}\n`);
        finishProcess(2);
      }
    });
}
