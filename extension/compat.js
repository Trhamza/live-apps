// SPDX-License-Identifier: GPL-2.0-or-later
// Differences between GNOME Shell versions, 3.36 to 51. Everything here checks for the feature
// itself rather than the version number.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

// GNOME 50 dropped X11 and with it the input region; its addChrome() then refuses affectsInputRegion.
const HAS_INPUT_REGION = typeof globalThis.global?.set_stage_input_region === 'function';

// GJS adds properties only when asked, so an actual box is asked.
const probe = new St.BoxLayout();
const HAS_ORIENTATION = 'orientation' in probe;
probe.destroy();

// connectObject() appeared in GNOME 42.
const handlers = new WeakMap();  // owner -> [[object, id]]

export function connect(object, owner, signals) {
    const list = handlers.get(owner) ?? [];
    for (const [name, callback] of Object.entries(signals))
        list.push([object, object.connect(name, callback)]);
    handlers.set(owner, list);
}

export function disconnect(object, owner) {
    const list = handlers.get(owner) ?? [];
    handlers.set(owner, list.filter(([source, id]) => {
        if (source !== object)
            return true;
        source.disconnect(id);
        return false;
    }));
}

export function orientation(vertical) {
    return HAS_ORIENTATION
        ? {orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL}
        : {vertical};
}

export function setVertical(box, vertical) {
    Object.assign(box, orientation(vertical));
}

export function scrollView(params, child) {
    const view = new St.ScrollView(params);
    if (view.add_actor)
        view.add_actor(child);
    else
        view.set_child(child);
    return view;
}

export function adjustments(view) {
    return [view.vadjustment ?? view.vscroll.adjustment, view.hadjustment ?? view.hscroll.adjustment];
}

export function decode(bytes) {
    if (typeof TextDecoder !== 'undefined')
        return new TextDecoder().decode(bytes);
    // Old GJS stops at the first zero byte, and /proc/<pid>/environ is separated by them.
    const {toString} = globalThis.imports.byteArray;
    const parts = [];
    for (let start = 0, end = 0; end <= bytes.length; end++) {
        if (end === bytes.length || bytes[end] === 0) {
            parts.push(end > start ? toString(bytes.subarray(start, end)) : '');
            start = end + 1;
        }
    }
    return parts.join('\0');
}

export function iconTheme() {
    if (St.IconTheme)
        return new St.IconTheme();
    return globalThis.imports.gi.Gtk.IconTheme.get_default();
}

export function hasCommand(name) {
    return Gio.File.new_for_path(`/usr/bin/${name}`).query_exists(null);
}

// Parameters for addChrome() and trackChrome(), without the ones this GNOME does not know.
export function chrome(params) {
    const result = {...params};
    if (!HAS_INPUT_REGION)
        delete result.affectsInputRegion;
    return result;
}
