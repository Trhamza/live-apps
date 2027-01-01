#!/bin/bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Removes the extension installed by install.sh. Leaves this folder alone.
set -uo pipefail

UUID=live-apps@local
TARGET=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID

gnome-extensions disable "$UUID" 2>/dev/null
rm -rf "$TARGET"
rm -f "${XDG_CONFIG_HOME:-$HOME/.config}/live-apps/settings.json"
echo "Uninstalled."
