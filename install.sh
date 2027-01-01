#!/bin/bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Installs the Live Apps bar. Needs no sudo and can be run again to update.
# To undo: ./uninstall.sh
set -euo pipefail
cd "$(dirname "$0")"

UUID=live-apps@local
EXTENSIONS=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions
TARGET=$EXTENSIONS/$UUID

if [ "$(id -u)" = 0 ]; then
	echo "ERROR: run this as your normal user, not with sudo."
	exit 1
fi
for tool in gnome-shell gnome-extensions gsettings python3; do
	if ! command -v "$tool" >/dev/null; then
		echo "ERROR: '$tool' not found. This extension needs the GNOME desktop."
		exit 1
	fi
done
# "3.36" for the old numbering, "46" from GNOME 40 on
VERSION=$(gnome-shell --version | grep -oE '[0-9]+(\.[0-9]+)?' | head -1)
MAJOR=${VERSION%%.*}
if [ "$MAJOR" -ge 40 ]; then
	VERSION=$MAJOR
fi
if ! grep -q "\"$VERSION\"" extension/metadata.json; then
	echo "ERROR: GNOME $VERSION is not supported (see shell-version in extension/metadata.json)."
	exit 1
fi

# GNOME 44 and older load extensions in a different way and get their own two files.
if [ "$MAJOR" -ge 45 ]; then
	CODE=(extension/extension.js extension/tray.js extension/compat.js)
else
	CODE=(extension/legacy/extension.js extension/legacy/tray.js)
fi

RELOGIN=no
# Old GNOME cannot reload tray.js without a new session either.
if [ "$MAJOR" -lt 45 ] && [ -e "$TARGET/tray.js" ] && ! cmp -s extension/legacy/tray.js "$TARGET/tray.js"; then
	RELOGIN=yes
fi
if [ -e "$TARGET/extension.js" ] && ! cmp -s "${CODE[0]}" "$TARGET/extension.js"; then
	RELOGIN=yes
fi
# tray.js imports compat.js by a fixed address, so GNOME keeps the old copy until a new session.
if [ "$MAJOR" -ge 45 ] && [ -e "$TARGET/compat.js" ] && ! cmp -s extension/compat.js "$TARGET/compat.js"; then
	RELOGIN=yes
fi
install -d "$TARGET"
install -m 644 "${CODE[@]}" extension/metadata.json extension/stylesheet.css extension/accent.css "$TARGET/"
# Start the icons afresh, so icons removed from this folder go away too.
rm -rf "${TARGET:?}/icons"
install -d "$TARGET/icons"
# Optional icons for terminal programs: extension/icons/<program>.svg
shopt -s nullglob
ICONS=(extension/icons/*.svg)
[ ${#ICONS[@]} -eq 0 ] || install -m 644 "${ICONS[@]}" "$TARGET/icons/"

if gnome-extensions info "$UUID" >/dev/null 2>&1; then
	# Turning it off and on reloads tray.js and stylesheet.css; extension.js needs a new session.
	gnome-extensions disable "$UUID"
	sleep 1
	gnome-extensions enable "$UUID"
else
	# GNOME finds a new extension at login; mark it as enabled now.
	RELOGIN=yes
	python3 - "$UUID" <<-'PY'
		import ast, subprocess, sys
		KEY = ["org.gnome.shell", "enabled-extensions"]
		new = sys.argv[1]
		text = subprocess.check_output(["gsettings", "get", *KEY], text=True).strip()
		items = [i for i in ast.literal_eval(text.replace("@as ", "")) if i != new]
		subprocess.check_call(["gsettings", "set", *KEY, str(items + [new])])
	PY
fi

echo "Installed."
[ "$RELOGIN" = no ] || echo "Log out and back in to see the bar (no restart needed)."
