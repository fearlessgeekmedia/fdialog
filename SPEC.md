# fdialog Specification

**Version 0.2 (draft)**

fdialog (fearless dialog) is an XML-based language for describing terminal dialogs, plus the command-line tool that renders them. It is meant as a replacement for the `whiptail` / `dialog` family for people who would rather write markup than memorize long flag chains.

Documents written for 0.1 are valid under 0.2. Version 0.2 only adds features.

---

## 1. Goals and non-goals

**Goals**

- A syntax web developers already know: tags, attributes, nesting.
- Dialogs that are readable files, not 400-character command lines.
- Shell-friendly output: easy to capture, eval, or pipe into `jq`.
- Sensible keyboard behavior with no configuration.
- Small, learnable tag set.

**Non-goals (for now)**

- Full-screen application frameworks. fdialog is for dialogs and forms.
- Scripting inside the XML. Logic lives in the calling shell script.
- Full mouse-driven forms. Buttons can be clicked; other widgets stay keyboard-driven.

---

## 2. Document structure

```xml
<fdialog version="0.2">
  <style>...</style>      <!-- optional -->
  <window id="...">...</window>
  <msgbox>...</msgbox>    <!-- shortcut windows, see section 8 -->
</fdialog>
```

### 2.1 Rules

1. The root element is `<fdialog>`. The `version` attribute is optional but recommended.
2. The root contains an optional `<style>` block followed by one or more windows. Shortcut elements (section 8) count as windows.
3. An XML declaration (`<?xml ...?>`) is optional.
4. Element and attribute names are lowercase. Unknown elements or attributes are an error (exit code 2), so typos get caught instead of ignored.
5. Boolean attributes accept `true` or `false`. A bare attribute is not valid XML, so write `required="true"`.
6. Text content is a caption or label. Leading and trailing whitespace is trimmed and internal whitespace is collapsed unless `wrap="pre"` is set.
7. Standard XML entities (`&amp;` `&lt;` `&gt;` `&quot;` `&apos;`) and `<![CDATA[...]]>` are supported.
8. Comments (`<!-- -->`) are ignored.

### 2.2 Identifiers

An `id` must match `[A-Za-z_][A-Za-z0-9_]*` so it is always a valid shell variable name. IDs must be unique across the entire document. Elements that produce output (inputs, checkboxes, groups, selects, menus, tabs, filepickers, calendars) require an `id`. Purely visual elements do not.

### 2.3 Interpolation

`${name}` in any attribute value or text content is replaced with a value supplied by `--set name=value` on the command line. An undefined variable is an error unless a default is given: `${name:-fallback}`.

---

## 3. Layout

### 3.1 Sizing

`width` and `height` accept:

| Value | Meaning |
|---|---|
| `40` | Exactly 40 character cells |
| `50%` | Percentage of the parent's available space |
| `fill` | Share all remaining space equally with other `fill` siblings |
| `auto` | Fit contents (default) |

A window larger than the terminal is clamped to the terminal size.

### 3.2 Containers

A `<window>` behaves like a column `<pane>`. A `<pane>` lays out children in `dir="column"` (default) or `dir="row"`. Children are separated by `gap` cells, and `padding` adds space inside the container's border.

### 3.3 Window attributes

| Attribute | Values | Default |
|---|---|---|
| `id` | identifier | none |
| `title` | text shown in the top border | none |
| `width`, `height` | sizing | `auto` |
| `border` | `single`, `double`, `rounded`, `none` | `single` |
| `center` | `true`, `false` | `true` |
| `padding` | integer | `1` |
| `class` | space-separated class names for styling | none |

---

## 4. Elements

### 4.1 Containers

**`<window>`** Top-level dialog. See 3.3.

**`<pane>`**

| Attribute | Meaning |
|---|---|
| `dir` | `column` (default) or `row` |
| `gap` | cells between children |
| `padding` | cells inside the border |
| `title` | if set, draws a border with this label |
| `width`, `height` | sizing |
| `scroll` | `true` to allow scrolling when contents overflow |
| `show-if` | condition (section 7) |

**`<tabs>` / `<tab>`** Tabbed container. Each `<tab title="...">` holds children. The `<tabs>` element needs an `id`, and its output is the title-slug (or `value`) of the active tab at submit time. Left/Right arrows switch tabs when the tab bar has focus. Alt-1..9 jumps to a tab.

```xml
<tabs id="section">
  <tab title="General" value="general">...</tab>
  <tab title="Network" value="network">...</tab>
</tabs>
```

**`<group>`** Invisible container that groups `<radio>` elements and gives the answer an `id`. Only one radio in a group can be checked. Attribute `dir` works as on panes.

**`<buttons>`** A row of buttons, normally the last child of a window. `align` is `left`, `center` (default), or `right`.

### 4.2 Display elements

**`<label>`** Static text.

| Attribute | Values |
|---|---|
| `align` | `left` (default), `center`, `right` |
| `wrap` | `true` (default), `false`, `pre` |
| `style` | space-separated: `bold`, `dim`, `italic`, `underline`, `reverse` |

**`<separator/>`** Horizontal rule across the container. Attribute `char` overrides the line character.

**`<spacer/>`** Empty flexible space. `size` sets a fixed number of cells. Without it, the spacer fills remaining space.

### 4.3 Input elements

All input elements accept `disabled`, `autofocus`, `show-if`, and `class`. Disabled elements are drawn dim, skipped by Tab, and omitted from output.

**`<input>`**

| Attribute | Meaning |
|---|---|
| `type` | `text` (default), `password`, `number` |
| `default` | initial value |
| `placeholder` | dim hint text shown when empty |
| `required` | must be non-empty |
| `pattern` | POSIX extended regex the value must match |
| `minlength`, `maxlength` | length limits |
| `min`, `max` | numeric limits (type `number`) |
| `error` | message shown if validation fails |

The text content of the element is its label, shown to the left (in a row) or above, depending on available width.

**`<textarea>`** Multi-line entry. Attributes: `rows`, `default`, `required`, `maxlength`, `error`.

**`<checkbox>`** Boolean. `checked="true"` for initial state. Output is `true` or `false`.

**`<radio>`** Lives inside a `<group>`. Attributes: `value` (required), `checked`. Output of the group is the `value` of the checked radio.

**`<select>`** Dropdown (`size="1"`, default) or list box (`size` greater than 1). `multiple="true"` allows several choices. Children are `<option value="...">Caption</option>`; a `selected="true"` option is preselected. If `value` is omitted, the caption is used.

**`<menu>`** Pick-one list shown fully with a highlighted cursor, like `dialog --menu`. Children are `<item value="...">Caption</item>`, optionally with a `hint` attribute shown dim on the right. Enter selects the highlighted item.

**`<filepicker>`**

| Attribute | Meaning |
|---|---|
| `mode` | `file` (default), `dir`, `save` |
| `start` | initial directory (default: current directory) |
| `filter` | glob pattern, e.g. `*.png` (multiple with `;`) |
| `multiple` | `true` allows several files in `file` mode |
| `hidden` | `true` shows dotfiles |
| `required` | a selection must be made |

Output is an absolute path. With `multiple`, paths are handled like any multi-value (see 9.3). In `save` mode the user can type a new file name, and an existing file prompts for overwrite confirmation.

**`<calendar>`**

| Attribute | Meaning |
|---|---|
| `default` | `YYYY-MM-DD`, or `today` (default) |
| `min`, `max` | `YYYY-MM-DD` limits |
| `week-start` | `sun` or `mon` (default `sun`) |

Arrows move by day, PgUp/PgDn by month, Shift+PgUp/PgDn by year, `t` jumps to today. Output is always ISO `YYYY-MM-DD`.

### 4.4 Feedback elements

**`<progress>`**

| Attribute | Meaning |
|---|---|
| `value` | current value (default 0) |
| `max` | maximum (default 100) |
| `indeterminate` | `true` shows an animated bar |
| `source` | live feed (section 6) |
| `label-for` | id of a `<label>` updated by feed messages |

### 4.5 Buttons

**`<button>`**

| Attribute | Meaning |
|---|---|
| `value` | string reported as `button` in the output |
| `default` | triggered by Enter anywhere in the window (one per window) |
| `cancel` | triggered by Esc; exits with code 1 |
| `hotkey` | single letter; Alt+letter triggers the button |
| `goto` | id of the next window to show (section 5) |
| `validate` | `false` skips validation for this button (default `true`, except cancel buttons) |

Text content is the caption. If `hotkey` matches a letter in the caption, that letter is underlined.

---

## 5. Behavior rules

### 5.1 Focus and keyboard

| Key | Action |
|---|---|
| Tab / Shift-Tab | next / previous focusable element, in document order |
| Arrow keys | move within a group, list, menu, calendar, or tab bar |
| Space | toggle checkbox or radio, open or close a dropdown |
| Enter | activate focused button; elsewhere trigger the `default` button |
| Esc | trigger the `cancel` button, or exit 1 if none exists |
| Alt+letter | trigger the button with that `hotkey` |
| Left click | focus and activate a button |
| Ctrl-C | abort immediately, exit 1 (no output) |

Focus starts on the element with `autofocus="true"`, otherwise the first focusable element. Hidden (`show-if` false) and disabled elements are skipped. In a multi-line `<textarea>`, Enter inserts a newline, and the `default` button is triggered with Ctrl-Enter or by tabbing to it.

### 5.2 Validation

1. Validation runs when a button with validation enabled is activated. Cancel buttons and `validate="false"` buttons skip it.
2. Each failing field is highlighted and its `error` message (or a generic one) shown in the status line at the bottom of the window.
3. Focus jumps to the first failing field, and the window does not close.
4. Hidden and disabled fields are not validated.
5. Rules checked, in order: `required`, `minlength`, `maxlength`, `pattern`, `min`, `max`.

### 5.3 Hotkeys

`hotkey="o"` makes Alt-O fire that button. Two buttons in the same window must not share a hotkey (parse error). Matching is case-insensitive.

### 5.4 Multiple windows

- By default only the first window is shown. `--window <id>` shows a different one.
- A button with `goto="other_id"` closes the current window (after validation) and opens `other_id`. Values entered so far are kept and included in the final output.
- A window reached by `goto` is shown on top of an empty screen, not stacked. To go back, add a button with `goto` pointing at the earlier window. Fields in a revisited window keep their last values.
- The document ends when a button without `goto` is activated, or a cancel is triggered.
- `goto` to an unknown id is a parse error, found before anything is drawn.

### 5.5 Output keys across windows

Output keys are the element ids, which are globally unique, so no prefixing is needed. If a window is skipped, its fields are absent from the output.

### 5.6 Terminal handling

The UI is drawn on `/dev/tty`, so stdout stays clean for results. On exit, the terminal is restored. Terminal resize redraws the dialog and re-centers it. If the terminal is too small for a window's minimum size, fdialog exits with code 2 and a message on stderr.

---

## 6. Live progress feed

A `<progress>` element with `source` updates itself from a stream while the dialog is open.

```xml
<progress id="p" source="stdin" label-for="status"/>
```

### 6.1 Sources

| Value | Meaning |
|---|---|
| `stdin` | read the feed from standard input. The document must then come from a file argument, not stdin |
| `file:<path>` | read from a file or named pipe (FIFO) |
| `cmd:<command>` | run a shell command and read its stdout |

### 6.2 Feed protocol

One message per line:

| Line | Effect |
|---|---|
| `NN` | set progress to NN, as a percentage of `max` |
| `NN text` | set progress and update the `label-for` label with `text` |
| `# text` | update the label only |
| `done` | mark complete and close the window (equivalent to activating the default button) |

End of input also completes the progress bar. If a `default` button exists, the window waits for the user to press it unless the progress element has `autoclose="true"`.

A bar with `source` and `indeterminate="true"` ignores numeric lines and animates until `done` or end of input.

---

## 7. Conditionals

`show-if` shows an element only while its condition is true. It works on any element except `<window>` and `<button>` (use `disabled` for buttons, or `goto` flows).

### 7.1 Condition syntax

| Form | Meaning |
|---|---|
| `id` | field is true / non-empty / has a value |
| `!id` | field is false / empty |
| `id=value` | field equals `value` |
| `id!=value` | field does not equal `value` |
| `a and b`, `a or b` | combine conditions (`and` binds tighter than `or`) |
| `(a or b) and c` | parentheses group |

For multi-selects, `id=value` is true if `value` is among the selected items.

### 7.2 Semantics

- Conditions are re-evaluated after every change, so visibility updates live.
- A hidden element takes no space, is skipped by Tab, is not validated, and its value is omitted from the output.
- A condition may only reference ids that exist. Referencing an unknown id is a parse error. An element cannot depend on itself.
- Chains are allowed (A shows B, B shows C), but cycles are a parse error.

---

## 8. Shortcut windows

For the common one-line dialogs, these elements stand in for a full `<window>`. They are shown by `--window <id>` or as the first element in the document, just like a window.

| Tag | Equivalent | Buttons | Output / exit |
|---|---|---|---|
| `<msgbox>` | text with OK | OK | `button=ok`, exit 0 |
| `<yesno>` | question with two choices | Yes, No | `button=yes` exit 0, or `button=no` exit 1 |
| `<confirm>` | question with OK and Cancel | OK, Cancel | `button=ok` exit 0, cancel exit 1 |
| `<infobox>` | text, no buttons, closes after `timeout` or on any key | none | exit 0 |

Shared attributes: `id`, `title`, `width`, `height`, `border`, `class`. The text content is the message. `<infobox>` also takes `timeout` in seconds.

`<yesno>` and `<confirm>` accept `default="yes|no"` (or `ok|cancel`) to choose which button has focus initially, and `yes-label`, `no-label`, `ok-label`, `cancel-label` to rename buttons.

Shortcuts can also be used straight from the command line, with no file:

```bash
fdialog --msgbox "Done!" --title "Info"
fdialog --yesno "Delete everything?" --default no
fdialog --confirm "Proceed?"
```

---

## 9. Output

### 9.1 Where output goes

Results are written to **stdout** after the dialog closes. The UI is drawn on `/dev/tty`. Errors and diagnostics go to **stderr**.

### 9.2 Formats

Choose with `--format`:

**`env` (default)**: POSIX-shell-safe assignments, one per line, values in single quotes with embedded quotes escaped as `'\''`. Safe for `eval "$(fdialog form.xml)"`.

```
path='/home/will/.local'
docs='true'
mode='user'
button='ok'
```

**`bash`**: like `env`, but multi-values are real bash arrays (`tags=('a' 'b c')`). Requires bash.

**`json`**: one JSON object. Booleans are JSON booleans, numbers are JSON numbers, multi-values are arrays.

```json
{"path":"/home/will/.local","docs":true,"mode":"user","button":"ok"}
```

### 9.3 Multi-values

In `env` format, a multi-value (multi-select, multiple files) is a single-quoted string with items joined by the `--sep` character (default: newline). In `bash` format it is an array. In `json` it is an array.

### 9.4 Reserved keys

| Key | Meaning |
|---|---|
| `button` | `value` of the button that ended the dialog (`cancel` if Esc was used and no value was set) |
| `window` | id of the window that was active when the dialog ended |

An element may not use `button` or `window` as its `id` (parse error).

### 9.5 Values by element

| Element | Value |
|---|---|
| input, textarea | the text |
| input type number | the number, as typed |
| checkbox | `true` or `false` |
| group | `value` of the checked radio, empty if none |
| select, menu | `value` of the choice(s) |
| tabs | `value` of the active tab |
| filepicker | absolute path(s) |
| calendar | `YYYY-MM-DD` |
| progress | not included in the output |

### 9.6 Exit codes

| Code | Meaning |
|---|---|
| `0` | a non-cancel button was activated |
| `1` | cancelled (cancel button, Esc, Ctrl-C), or `no` in a `<yesno>` |
| `2` | document or usage error (details on stderr) |
| `3` | terminal error (no tty, terminal too small) |

On exit code 1, nothing is written to stdout except `button` and `window` (unless `--quiet`).

---

## 10. Styling

### 10.1 The `<style>` block

A `<style>` element directly under `<fdialog>` holds rules in a CSS-like syntax:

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

### 10.2 Selectors

| Selector | Matches |
|---|---|
| `tag` | all elements with this tag name |
| `.class` | elements whose `class` attribute contains this class |
| `#id` | the element with this id |
| `tag.class` | tag and class together |
| `:focus` | pseudo-class, element currently has focus |
| `:disabled` | pseudo-class, element is disabled |
| `:invalid` | pseudo-class, element failed validation |

Specificity from lowest to highest: tag, class, id. Among equal specificity, later rules win. There is no inheritance except that children inherit `fg` and `bg` from their container when unset.

### 10.3 Properties

| Property | Values |
|---|---|
| `fg`, `bg` | color |
| `border-fg` | color of window/pane border |
| `title-fg` | color of window/pane title |
| `bold`, `dim`, `italic`, `underline`, `reverse` | `true` or `false` |

### 10.4 Colors

The 16 standard terminal colors by name: `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white`, and their `bright-` variants. Also `default` (terminal default), and `#rrggbb` hex. On terminals without truecolor, hex colors are mapped to the nearest 256-color or 16-color value.

### 10.5 Themes

`--theme <name|path>` loads a theme. A name picks a built-in theme: `default`, `classic` (blue background, like old `dialog`), `mono` (no color, attributes only), `dark`, `light`. A path loads an XML file whose root is `<fdialog>` containing only a `<style>` block.

Precedence, lowest to highest: built-in default, `--theme`, the document's own `<style>`.

`NO_COLOR` in the environment, or `--theme mono`, disables color.

---

## 11. Command line

```
fdialog [options] <file.xml>
fdialog [options] --msgbox|--yesno|--confirm "text"
fdialog [options] - < file.xml        # read the document from stdin
```

| Option | Meaning |
|---|---|
| `--window <id>` | show this window first |
| `--set name=value` | define a variable for `${name}` interpolation (repeatable) |
| `--format env\|bash\|json` | output format (default `env`) |
| `--sep <char>` | multi-value separator for `env` (default newline) |
| `--theme <name\|path>` | select theme |
| `--check` | parse and validate the document, print nothing, exit 0 or 2 |
| `--quiet` | no stdout output on cancel |
| `--title`, `--default`, `--width`, `--height` | for command-line shortcuts |
| `--version`, `--help` | |

---

## 12. Error handling

Document errors are reported to stderr as `file:line:col: message` and exit with code 2. Errors are found before anything is drawn, so a bad document never flashes a half-built dialog. Checked at load time:

- XML well-formedness
- unknown elements or attributes
- duplicate or invalid ids, reserved ids
- unknown ids in `show-if`, `goto`, `label-for`
- `show-if` cycles
- duplicate hotkeys in a window
- more than one `default` button in a window
- radios outside a group, empty groups
- unresolved `${var}` without a default

---

## 13. Complete element reference (summary)

| Element | Category | Needs `id` |
|---|---|---|
| `fdialog` | root | no |
| `style` | styling | no |
| `window` | container | recommended |
| `pane` | container | no |
| `tabs`, `tab` | container | `tabs` yes |
| `group` | container | yes |
| `buttons` | container | no |
| `label` | display | no |
| `separator`, `spacer` | display | no |
| `input`, `textarea` | input | yes |
| `checkbox` | input | yes |
| `radio` | input | no (value only) |
| `select`, `option` | input | `select` yes |
| `menu`, `item` | input | `menu` yes |
| `filepicker` | input | yes |
| `calendar` | input | yes |
| `progress` | feedback | only with `label-for` or `source` use |
| `button` | action | no |
| `msgbox`, `yesno`, `confirm`, `infobox` | shortcut | no |

---

## 14. Open questions

- **Mouse support beyond buttons:** clickable checkboxes, lists, tabs and calendar days.
- **Escape hatch for custom widgets:** `<exec>` or plugin elements, or keep the tag set closed?
- **Localization:** built-in button captions (Yes/No/OK/Cancel) need a translation hook.
- **Time picker** to pair with `<calendar>`.
- **Accessibility:** screen-reader-friendly mode that avoids box drawing.
- **Namespaces:** reserved prefix (`x-`) for experimental elements.
