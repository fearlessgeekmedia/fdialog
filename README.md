# fdialog

**XML-based terminal dialogs for shell scripts.**

**Status:** alpha (0.0.1) — usable, but interfaces may still change.

fdialog (fearless dialog) is a small language for describing terminal dialogs, plus the command-line tool that renders them. Instead of memorizing long `whiptail` / `dialog` flag chains, you write readable markup:

```xml
<fdialog version="0.2">
  <window id="install" title="Install" width="64" height="20" border="rounded">
    <label style="bold">Configure installation</label>
    <separator/>
    <checkbox id="docs" checked="true">Install docs</checkbox>
    <input id="path" default="~/.local" required="true"
           error="A path is required">Install path:</input>
    <spacer/>
    <buttons align="right">
      <button value="ok" default="true" hotkey="o">OK</button>
      <button value="cancel" cancel="true" hotkey="c">Cancel</button>
    </buttons>
  </window>
</fdialog>
```

Run it, capture the result, and use it in your script:

```bash
if result="$(fdialog install.xml)"; then
  eval "$result"
  echo "Installing to $path (docs: $docs)"
else
  echo "Cancelled."
fi
```

![fdialog screenshot](screenshot.png)

## Features

- Familiar XML syntax: tags, attributes, nesting, comments, CDATA.
- Forms with validation, conditional fields, tabs, wizards, file pickers, calendars and menus.
- Buttons are keyboard-driven and can be clicked with the mouse.
- Live progress bars fed from stdin, a file/FIFO, or a command.
- CSS-like styling with selectors, built-in themes, and 16/256/truecolor output.
- Shell-friendly results: `env`, `bash` arrays, or JSON — stdout stays clean because the UI is drawn on `/dev/tty`.
- Errors are caught at load time, so a typo never flashes a half-built dialog.
- One-liner shortcuts (`--msgbox`, `--yesno`, `--confirm`) for simple prompts.

## Requirements

- [Bun](https://bun.sh) **1.3.14 or newer** to build from source. The installer can
  install Bun automatically if it is missing.
- A terminal with an alternate screen. Mouse input is optional; buttons can be clicked.

## Install

The installer is the recommended route:

```bash
./install.sh
```

It installs Bun if necessary, installs the project dependencies, builds a standalone
`dist/fdialog`, and copies it to a bin directory. With no arguments it asks where to
install, using fdialog itself:

```bash
./install.sh            # choose interactively
./install.sh --user     # ~/.local/bin
./install.sh --system   # /usr/local/bin (uses doas or sudo when needed)
./install.sh --prefix DIR
./install.sh --no-build # install an existing dist/fdialog
```

When run as root, for example with `doas ./install.sh`, the chooser starts on the
system-wide install (`/usr/local/bin`). It resolves the invoking user's home for the
personal option, so a root shell does not offer `/root/.local/bin` as the only choice.
The installer's dialogs live in `installer-files/` and are rendered with fdialog itself.

The installed binary is standalone; Bun is only needed to build it.

### From source

```bash
bun install
bun link          # puts `fdialog` on your PATH
bun src/index.js install.xml
```

To build the binary without installing it:

```bash
bun run build     # writes dist/fdialog
./dist/fdialog install.xml
```

The OpenTUI dependency requires Bun 1.3.14 or newer. The installer can bootstrap Bun if
it is missing; the manual commands above assume Bun is already available.

## Usage

```
fdialog [options] <file.xml>
fdialog [options] --msgbox|--yesno|--confirm "text"
fdialog [options] - < file.xml
```

| Option | Meaning |
|---|---|
| `--window <id>` | Show this window first (default: the first window). |
| `--set name=value` | Define a `${name}` interpolation variable (repeatable). |
| `--format env\|bash\|json` | Output format (default: `env`). |
| `--sep <text>` | Multi-value separator for `env` output (default: newline). |
| `--theme <name\|path>` | `default`, `classic`, `mono`, `dark`, `light`, or a theme file. |
| `--check` | Validate the document, print nothing, exit 0 or 2. |
| `--quiet` | No stdout output on cancel. |
| `--title <text>` | Title for command-line shortcuts. |
| `--default yes\|no\|ok\|cancel` | Initial button for `--yesno` / `--confirm`. |
| `--width <size>`, `--height <size>` | Size for command-line shortcuts. |
| `--version`, `--help` | Print version or help. |

Command-line shortcuts skip the file entirely:

```bash
fdialog --msgbox "Done!" --title "Info"
fdialog --yesno "Delete everything?" --default no
fdialog --confirm "Proceed?"
```

## Documents

A document is an `<fdialog>` root containing an optional `<style>` block and one or more windows:

```xml
<?xml version="1.0"?>
<fdialog version="0.2">
  <style>...</style>
  <window id="main" title="Example">...</window>
  <msgbox id="done" title="Done">Finished.</msgbox>
</fdialog>
```

Element and attribute names are lowercase. Unknown elements or attributes are errors, so typos are caught instead of silently ignored. An `id` must match `[A-Za-z_][A-Za-z0-9_]*` and be unique across the document; elements that produce output require one.

`${name}` in attributes or text is replaced by `--set name=value`. Use `${name:-fallback}` to provide a default instead of failing.

### Elements

| Element | Purpose |
|---|---|
| `<window>` | Top-level dialog. `title`, `width`, `height`, `border` (`single`, `double`, `rounded`, `none`), `center`, `padding`. |
| `<pane>` | Column (`dir="column"`) or row (`dir="row"`) container, with `gap`, `padding`, `title`, `scroll`. |
| `<tabs>` / `<tab>` | Tabbed container. Requires an `id`; output is the active tab's `value` (or title slug). Alt-1..9 jumps to a tab. |
| `<group>` | Invisible container for `<radio>` buttons; output is the checked radio's `value`. |
| `<buttons>` | Button row with `align="left\|center\|right"`. |
| `<label>` | Text with `align`, `wrap` (`true`, `false`, `pre`), and inline `style`. |
| `<separator>` / `<spacer>` | Horizontal rule / flexible space (`size` for a fixed gap). |
| `<input>` | `type="text\|password\|number"`, `default`, `placeholder`, `required`, `pattern`, `minlength`, `maxlength`, `min`, `max`, `error`. |
| `<textarea>` | Multi-line text with `rows`, `default`, `required`, `maxlength`, `error`. |
| `<checkbox>` | Boolean, `checked="true"` initially; outputs `true` / `false`. |
| `<radio>` | Choice inside a `<group>`, with required `value`. |
| `<select>` / `<option>` | Dropdown, list box (`size`), or multi-select (`multiple="true"`). |
| `<menu>` / `<item>` | Pick-one list with a highlighted cursor and optional hint text. |
| `<filepicker>` | `mode="file\|dir\|save"`, `start`, `filter`, `multiple`, `hidden`, `required`. |
| `<calendar>` | Date picker with `default`, `min`, `max`, `week-start`; outputs `YYYY-MM-DD`. |
| `<progress>` | Progress bar with `value`, `max`, `indeterminate`, `source`, `label-for`, `autoclose`. |
| `<button>` | `value`, `default`, `cancel`, `hotkey`, `goto`, `validate`. |

All input elements accept `disabled`, `autofocus`, `show-if` and `class`.

### Shortcut windows

For simple prompts, use a shortcut element instead of a full window:

| Tag | Shows | Result |
|---|---|---|
| `<msgbox>` | Text and an OK button | `button=ok`, exit 0 |
| `<yesno>` | Yes / No buttons | `button=yes` exit 0, `button=no` exit 1 |
| `<confirm>` | OK / Cancel buttons | `button=ok` exit 0, cancel exit 1 |
| `<infobox>` | Text with no buttons | Closes after `timeout` seconds or any key |

They accept `id`, `title`, `width`, `height`, `border`, `class`, and (for yes/no and confirm) `default` and custom button labels such as `ok-label` / `cancel-label`.

### Keyboard

| Key | Action |
|---|---|
| Tab / Shift-Tab | Next / previous focusable element |
| Arrows | Move within a group, list, menu, calendar or tab bar |
| Space | Toggle a checkbox or radio; open/close a dropdown |
| Enter | Activate the focused button, otherwise the window's `default` button |
| Esc | Trigger the `cancel` button, or exit 1 |
| Alt+letter | Trigger the button with that `hotkey` |
| Ctrl-C | Abort immediately, exit 1, no output |

### Validation

Validation runs when a non-cancel, validating button is activated. Failing fields are highlighted, the first one gets focus, and its `error` message (or a generic one) appears in the status line. Checks run in order: `required`, `minlength`, `maxlength`, `pattern`, `min`, `max`. Put a `pattern` containing `<` or `&` in CDATA or escape it.

### Conditions

`show-if` makes an element appear only while its condition holds. It works on any element except `<window>` and `<button>`:

```xml
<checkbox id="deps">Install dependencies</checkbox>
<checkbox id="mirror" show-if="deps">Use a mirror</checkbox>
<input id="url" show-if="deps and mirror" pattern="^https?://.+">Mirror URL:</input>
```

| Form | Meaning |
|---|---|
| `id` | Field is true / non-empty |
| `!id` | Field is false / empty |
| `id=value`, `id!=value` | Compare with a value |
| `a and b`, `a or b` | Combine (`and` binds tighter) |
| `(a or b) and c` | Parentheses |

Conditions are re-evaluated after every change. Hidden elements take no space, are skipped by Tab, are not validated, and are omitted from output. Unknown references and cycles are parse errors.

### Multiple windows

Only the first window is shown unless you pass `--window <id>`. A button with `goto="other_id"` validates the current window, then opens the target; values entered so far are kept and end up in the final output. Windows are shown one at a time, not stacked, and revisiting a window keeps its values. The dialog ends when a button without `goto` is activated.

### Live progress

A `<progress>` with `source` updates while the dialog is open:

| Source | Meaning |
|---|---|
| `stdin` | Read the feed from standard input (the document must then be a file, not stdin) |
| `file:<path>` | Read from a file or named pipe (FIFO) |
| `cmd:<command>` | Run a shell command and read its stdout |

One message per line:

| Line | Effect |
|---|---|
| `NN` | Set progress to NN percent of `max` |
| `NN text` | Set progress and update the `label-for` label |
| `# text` | Update the label only |
| `done` | Complete the bar and close the window (default button) |

End of input also completes the bar. With a `default` button the window waits for the user unless the progress element has `autoclose="true"`.

```bash
./long-job.sh | fdialog progress.xml
```

## Output

Results go to stdout after the dialog closes; the UI lives on `/dev/tty`, and diagnostics go to stderr.

```bash
fdialog --format env install.xml
# path='/home/will/.local'
# docs='true'
# mode='user'
# button='ok'

eval "$(fdialog install.xml)"                       # env (default)
eval "$(fdialog --format bash form.xml)"            # real bash arrays for multi-values
fdialog --format json form.xml | jq .               # JSON object
```

| Format | Multi-values |
|---|---|
| `env` | One single-quoted string, items joined by `--sep` (default newline) |
| `bash` | Real bash array, e.g. `tags=('a' 'b c')` |
| `json` | JSON array; booleans and numbers keep their types |

Two reserved keys are always available: `button` (the value of the button that ended the dialog) and `window` (the id of the active window). They cannot be used as element ids.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | A non-cancel button was activated |
| `1` | Cancelled (cancel button, Esc, Ctrl-C), or `no` in a `<yesno>` |
| `2` | Document, usage or validation error (details on stderr) |
| `3` | Terminal error (no tty, terminal too small) |

On exit code 1, stdout receives only `button` and `window` unless `--quiet` is given.

## Styling

Add a `<style>` block under `<fdialog>` using CSS-like rules:

```xml
<style>
  window        { border-fg: cyan; title-fg: bright-white; bg: blue; }
  label         { fg: white; }
  .danger       { fg: bright-red; bold: true; }
  button        { fg: black; bg: white; }
  button:focus  { fg: black; bg: bright-yellow; }
  #status       { dim: true; }
</style>
```

Selectors: `tag`, `.class`, `#id`, `tag.class`, and the pseudo-classes `:focus`, `:disabled`, `:invalid`. Specificity rises from tag to class to id; later rules win ties. Children inherit `fg` and `bg` from their container.

Properties: `fg`, `bg`, `border-fg`, `title-fg`, and the boolean attributes `bold`, `dim`, `italic`, `underline`, `reverse`. Colors are the 16 standard names plus `bright-` variants, `default`, and `#rrggbb` (mapped down on terminals without truecolor).

Themes: `--theme default|classic|mono|dark|light`, or a path to an XML file whose root is `<fdialog>` containing only a `<style>` block. Precedence is built-in default, then `--theme`, then the document's own style. `NO_COLOR` or `--theme mono` disables color.

## Examples

| File | Demonstrates |
|---|---|
| `install.xml` | Layout, inputs, validation, `show-if` |
| `settings-tabs.xml` | Tabs, file pickers, calendar, menu, custom styles |
| `wizard.xml` | Multi-window wizard with `goto` |
| `shortcuts.xml` | `msgbox`, `yesno`, `confirm`, `infobox` |
| `progress.xml` | Live progress fed from stdin |
| `run-examples.sh` | How a script consumes each output format |

Validate them all without drawing anything:

```bash
bun run check
```

Or check a single document:

```bash
fdialog --check settings-tabs.xml
```

Document errors are reported as `file:line:col: message` on stderr and exit 2, before anything is drawn.

## Development

```
src/index.js     CLI entrypoint, argument parsing, output formatting
src/doc.js       Document model: parsing, validation, conditions, values
src/schema.js    Element and attribute schema
src/xml.js       XML parser
src/layout.js    Sizing and layout
src/draw.js      Painting the widget tree
src/canvas.js    Cell buffer and text drawing
src/controls.js  Focus, keyboard handling and widget state
src/files.js     File picker
src/style.js     Stylesheets, selectors and built-in themes
src/output.js    env / bash / json serialization
src/app.js       Renderer, window flow and progress feeds
```

```bash
bun install
bun run check    # validate every example document
bun run build    # compile dist/fdialog
```

The complete language reference, including all attributes and behavior rules, is in [SPEC.md](SPEC.md).
