#!/usr/bin/env bash
# Demonstrates how a script consumes fdialog output.
# Assumes an `fdialog` implementation is on your PATH.
set -u

here="$(cd "$(dirname "$0")" && pwd)"

# 1. Form with env output: eval the result into shell variables.
if result="$(fdialog --set app=Widget "$here/install.xml")"; then
  eval "$result"
  echo "Installing to: $path (mode: $mode, docs: $docs)"
else
  echo "Install cancelled."
fi

# 2. Yes/no shortcut: exit code carries the answer.
if fdialog "$here/shortcuts.xml" --window delete >/dev/null; then
  echo "Deleting..."
else
  echo "Kept."
fi

# 3. JSON output piped to jq.
fdialog --format json "$here/wizard.xml" | jq -r '.username, .shell, .start_date'

# 4. Live progress from a pipe.
{
  for i in 10 25 50 75 100; do
    echo "$i Copying file batch $i"
    sleep 1
  done
  echo done
} | fdialog "$here/progress.xml"

# 5. Validate a document without drawing it.
fdialog --check "$here/settings-tabs.xml" && echo "settings-tabs.xml is valid"

# 6. One-liner shortcut with no document at all.
fdialog --msgbox "All examples finished." --title "Done"
