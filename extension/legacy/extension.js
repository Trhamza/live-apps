// SPDX-License-Identifier: GPL-2.0-or-later
// GNOME 3.36 to 44. tray.js next to this file is generated from ../tray.js by ../../build.py.
const Me = imports.misc.extensionUtils.getCurrentExtension();

let tray = null;

function init() {
}

function enable() {
    tray = new Me.imports.tray.Tray(Me.dir);
}

function disable() {
    tray.destroy();
    tray = null;
}
