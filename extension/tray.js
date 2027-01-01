// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeDesktop from 'gi://GnomeDesktop';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import * as Compat from './compat.js';

// Edges the bar can sit on. The bottom edge belongs to the dock.
// thickness: depth of the strip that holds the bar; it floats above windows and reserves no space.
const EDGES = {
    left: {side: St.Side.LEFT, vertical: true, thickness: 54},
    right: {side: St.Side.RIGHT, vertical: true, thickness: 54},
    top: {side: St.Side.TOP, vertical: false, thickness: 58},
};
const DEFAULT_PLACE = {edge: 'right', offset: 0.5};  // offset: position along the edge, 0 is the start, 1 the end
const DRAG_THRESHOLD = 10;   // a drag starts only after moving this many pixels, otherwise it is a click
const EDGE_SWITCH_GAP = 40;  // extra distance needed at a corner, so the bar doesn't flicker between two edges
const SETTINGS_FILE = GLib.build_filenamev(
    [GLib.get_user_config_dir(), 'live-apps', 'settings.json']);
// Icon sizes to choose from in the bar's settings; the bar grows with the icons.
const ICON_SIZES = {small: 20, medium: 26, large: 32};
const DEFAULT_ICON_SIZE = 'medium';
// Background colors of the bar to choose from in its settings; "theme" keeps the stylesheet's color.
const BAR_COLORS = {
    theme: null,
    black: [0, 0, 0],
    gray: [72, 72, 78],
    blue: [28, 48, 86],
    purple: [64, 38, 92],
    teal: [16, 74, 80],
    green: [34, 76, 44],
    red: [100, 30, 38],
    brown: [86, 58, 36],
};
const BAR_OPACITY = 0.92;
const SEE_THROUGH_OPACITY = 0.6;
// Your own colors, loaded on top of the extension's stylesheet. "Edit colors…" creates it.
const USER_STYLE_FILE = GLib.build_filenamev(
    [GLib.get_user_config_dir(), 'live-apps', 'style.css']);
const STYLE_RELOAD_MS = 200;      // saving a file can report several changes at once
// GNOME 47 added an accent color, which stylesheets use as -st-accent-color.
const HAS_ACCENT_COLOR = 'accent_color' in St.Settings.get();
const USER_STYLE_EXAMPLE = `/* Live Apps: your own colors and shapes.
 * Remove the comment marks around a line to use it, then save: the bar changes right away.
 * Colors can be written as #rrggbb or rgba(red, green, blue, opacity). */

/* Background of the bar */
/* .live-apps-tray { background-color: rgba(36, 36, 40, 0.92); } */

/* Round or square corners */
/* .live-apps-tray { border-radius: 16px; } */

/* Notification badges */
/* .live-apps-badge { background-color: #e95420; } */

/* Dots under the app in front */
/* .live-apps-item:checked .live-apps-dot { background-color: #e95420; } */

/* Clock */
/* .live-apps-clock { color: white; font-size: 0.7em; } */
`;
const MAX_DOTS = 3;
const PREVIEW_WIDTH = 220;        // largest size of a window in the preview
const PREVIEW_HEIGHT = 140;
const PREVIEW_DELAY_MS = 350;
const PREVIEW_SWITCH_MS = 120;    // moving to the next icon while a preview is open
const PREVIEW_HIDE_MS = 250;      // keeps the preview open while the pointer travels from the icon to it
const SCROLL_INTERVAL_MS = 100;   // stops windows from flying past on a fast scroll
const MAX_BADGE = 9;
const TERMINAL_APP = 'terminator.desktop';
const TERMINAL_SCAN_MS = 3000;
const DRAG_POLL_MS = 16;
const SOUND_SCAN_DELAY_MS = 300;  // read a burst of sound events in one go
// Icons in the bar, in order. No Super+Alt+8: GNOME's magnifier uses it.
const SHORTCUTS = [1, 2, 3, 4, 5, 6, 7, 9].map(n => [n, `<Super><Alt>${n}`]);
const PROGRAM_MIN_AGE = 2;        // seconds; short-lived commands should not become icons
// A <program>.svg in this folder replaces the one from the icon theme. Set by Tray.
let iconDir = null;
// The mark at the start of a terminal title. Old GJS does not know \p{L}.
const TITLE_MARK = (() => {
    try {
        return new RegExp('^[^\\p{L}\\p{N}]+', 'u');
    } catch {
        return /^[^0-9A-Za-z\u00c0-\u024f\u0370-\u04ff]+/;
    }
})();
const SHELLS = ['sh', 'bash', 'dash', 'zsh', 'fish'];
// GNOME 51 renamed the buttons; 50 still has the old names.
const ALL_BUTTONS =
    (St.ButtonMask.PRIMARY ?? St.ButtonMask.ONE) |
    (St.ButtonMask.MIDDLE ?? St.ButtonMask.TWO) |
    (St.ButtonMask.SECONDARY ?? St.ButtonMask.THREE);

function appWindows(app) {
    return app.get_windows()
        .filter(w => !w.skip_taskbar)
        .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(value, max));
}

function bundledIcon(program) {
    const file = iconDir.get_child(`${program}.svg`);
    return file.query_exists(null) ? new Gio.FileIcon({file}) : null;
}

function readText(path) {
    try {
        return Compat.decode(GLib.file_get_contents(path)[1]);
    } catch {
        return '';  // the process may have exited in the meantime
    }
}

// /proc/<pid>/stat, the fields after the process name
function readStat(pid) {
    const text = readText(`/proc/${pid}/stat`);
    return text.slice(text.lastIndexOf(')') + 2).split(' ');
}

// The file holds the bar's place on each display, the icon order set by hand and the bar's settings.
// Older versions saved a single place; it becomes the starting place on every display.
function loadSettings() {
    const settings = {
        places: {},
        order: [],
        defaultPlace: DEFAULT_PLACE,
        showClock: true,
        iconSize: DEFAULT_ICON_SIZE,
        barColor: 'theme',
        seeThrough: false,
    };
    const validPlace = place => Object.keys(EDGES).includes(place?.edge) && Number.isFinite(place.offset)
        ? {edge: place.edge, offset: clamp(place.offset, 0, 1)} : null;
    try {
        const [, bytes] = GLib.file_get_contents(SETTINGS_FILE);
        const saved = JSON.parse(Compat.decode(bytes));
        settings.defaultPlace = validPlace(saved) ?? DEFAULT_PLACE;
        for (const [connector, place] of Object.entries(saved.places ?? {})) {
            if (validPlace(place))
                settings.places[connector] = validPlace(place);
        }
        if (Array.isArray(saved.order))
            settings.order = saved.order.filter(key => typeof key === 'string');
        if (typeof saved.showClock === 'boolean')
            settings.showClock = saved.showClock;
        if (Object.keys(ICON_SIZES).includes(saved.iconSize))
            settings.iconSize = saved.iconSize;
        if (Object.keys(BAR_COLORS).includes(saved.barColor))
            settings.barColor = saved.barColor;
        if (typeof saved.seeThrough === 'boolean')
            settings.seeThrough = saved.seeThrough;
    } catch (e) {
        if (!e.matches?.(GLib.FileError, GLib.FileError.NOENT))
            console.warn('live-apps: could not read the settings:', e);
    }
    return settings;
}

function saveSettings({places, order, showClock, iconSize, barColor, seeThrough}) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(SETTINGS_FILE), 0o755);
        // Ids such as "window:75" disappear with the window, so they are not saved.
        const lasting = order.filter(key => !key.startsWith('window:'));
        GLib.file_set_contents(SETTINGS_FILE, JSON.stringify({places, order: lasting, showClock, iconSize, barColor, seeThrough}));
    } catch (e) {
        console.warn('live-apps: could not save the settings:', e);
    }
}

// Does the window want the user? (windows that ask to come forward without a notification)
function wantsAttention(window) {
    return (window.demands_attention || window.urgent) && !window.has_focus();
}

// Watches which program runs in each Terminator window. The running program comes from /proc,
// the window it is in comes from Terminator's D-Bus service.
class Terminals {
    constructor(onChange) {
        this._onChange = onChange;
        this._cancellable = new Gio.Cancellable();
        this._ids = new Map();       // shell process -> Terminator's terminal id
        this._windows = new Map();   // Terminator's window id -> Meta.Window
        this._contents = new Map();  // Meta.Window -> [{program, pid}]
        this._iconTheme = Compat.iconTheme();
        this._timer = GLib.timeout_add(GLib.PRIORITY_LOW, TERMINAL_SCAN_MS, () => {
            this.scan();
            return GLib.SOURCE_CONTINUE;
        });
        this.scan();
    }

    destroy() {
        GLib.source_remove(this._timer);
        this._cancellable.cancel();
    }

    programOf(window) {
        return this._contents.get(window)?.[0]?.program ?? null;
    }

    // The window of the terminal running one of these processes
    windowOfPids(pids) {
        return [...this._contents]
            .find(([, contents]) => contents.some(c => pids.includes(c.pid)))?.[0] ?? null;
    }

    scan() {
        if (this._scanning) {
            this._rescan = true;
            return;
        }
        this._scanning = true;
        this._scan().catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) && e.message !== this._lastError)
                console.warn('live-apps: could not read the terminal:', e.message);
            this._lastError = e.message;
        }).finally(() => {
            this._scanning = false;
            if (this._rescan && !this._cancellable.is_cancelled()) {
                this._rescan = false;
                this.scan();
            }
        });
    }

    async _scan() {
        const app = Shell.AppSystem.get_default().lookup_app(TERMINAL_APP);
        const windows = app ? appWindows(app) : [];
        const running = windows.length > 0 ? this._runningPrograms(windows[0].get_pid()) : new Map();
        const contents = new Map();
        if (running.size > 0) {
            // Terminator is asked again only when the programs or windows change.
            const state = JSON.stringify([
                [...running].map(([id, {program}]) => [id, program]),
                windows.map(w => w.get_id())]);
            if (state !== this._state || [...running.keys()].some(id => !this._places.has(id))) {
                this._places = await this._locate([...running.keys()], windows);
                this._state = state;
            }
            for (const [id, content] of running) {
                const window = this._places.get(id);
                if (window)
                    contents.set(window, [...contents.get(window) ?? [], content]);
            }
        }
        const summary = map => JSON.stringify([...map].map(([w, c]) => [w.get_id(), c]));
        const changed = summary(contents) !== this._summary;
        this._contents = contents;
        this._summary = summary(contents);
        if (changed)
            this._onChange();
    }

    // terminal id -> {program, pid}
    _runningPrograms(terminalPid) {
        const running = new Map();
        const ids = new Map();
        for (const pid of this._children(terminalPid)) {
            const id = this._ids.get(pid) ??
                readText(`/proc/${pid}/environ`).match(/(?:^|\0)TERMINATOR_UUID=([^\0]+)/)?.[1];
            if (!id)
                continue;
            ids.set(pid, id);
            // The process currently in the foreground of the terminal
            const front = readStat(pid)[5];
            const program = this._programName(front);
            if (!program)
                continue;
            running.set(id, {program, pid: Number(front)});
        }
        this._ids = ids;
        return running;
    }

    _children(pid) {
        const children = [];
        try {
            const tasks = Gio.File.new_for_path(`/proc/${pid}/task`)
                .enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            // Old GJS cannot use for...of on a file list.
            for (let task = tasks.next_file(null); task; task = tasks.next_file(null))
                children.push(...readText(`/proc/${pid}/task/${task.get_name()}/children`).split(' '));
        } catch {
            // the terminal has closed
        }
        return children.map(c => c.trim()).filter(c => c);
    }

    _programName(pid) {
        if (!(pid > 0))
            return null;
        const name = readText(`/proc/${pid}/comm`).trim();
        if (!name || SHELLS.includes(name))
            return null;
        const uptime = parseFloat(readText('/proc/uptime'));
        if (uptime - readStat(pid)[19] / 100 < PROGRAM_MIN_AGE)
            return null;
        // A windowed app started from the terminal already has its own icon in the bar.
        const app = Shell.AppSystem.get_default().lookup_app(`${name}.desktop`);
        const known = app ? app.get_app_info().get_boolean('Terminal')
            : bundledIcon(name) || this._iconTheme.has_icon(name);
        return known ? name : null;
    }

    async _call(method, ...args) {
        const reply = await new Promise((resolve, reject) => {
            Gio.DBus.session.call(this._bus, '/net/tenshu/Terminator2', this._bus, method,
                args.length > 0 ? new GLib.Variant('(v)', args.map(a => new GLib.Variant('s', a))) : null,
                null, Gio.DBusCallFlags.NO_AUTO_START, 2000, this._cancellable, (bus, result) => {
                    try {
                        resolve(bus.call_finish(result));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
        return reply.recursiveUnpack()[0];
    }

    // terminal id -> Meta.Window. Terminator knows its windows by its own ids; the matching
    // window is found by its title, and once found it does not change.
    async _locate(ids, windows) {
        const names = await new Promise((resolve, reject) => {
            Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
                'org.freedesktop.DBus', 'ListNames', null, null,
                Gio.DBusCallFlags.NONE, 2000, this._cancellable, (bus, result) => {
                    try {
                        resolve(bus.call_finish(result).recursiveUnpack()[0]);
                    } catch (e) {
                        reject(e);
                    }
                });
        });
        this._bus = names.find(n => n.startsWith('net.tenshu.Terminator2'));
        if (!this._bus)
            return new Map();

        const owners = new Map();
        const titles = new Map();
        for (const id of ids) {
            const owner = await this._call('get_window', id);
            owners.set(id, owner);
            if (!titles.has(owner))
                titles.set(owner, await this._call('get_window_title', id));
        }
        for (const [owner, window] of this._windows) {
            if (!windows.includes(window))
                this._windows.delete(owner);
        }
        // The mark at the start of the title (the working animation) keeps changing.
        const plain = title => (title ?? '').replace(TITLE_MARK, '');
        const known = new Set(this._windows.values());
        for (const [owner, title] of titles) {
            if (this._windows.has(owner))
                continue;
            const matches = windows.filter(w => !known.has(w) && plain(w.get_title()) === plain(title));
            const window = windows.length === 1 ? windows[0] : matches.length === 1 ? matches[0] : null;
            if (window) {
                this._windows.set(owner, window);
                known.add(window);
            }
        }
        return new Map(ids.map(id => [id, this._windows.get(owners.get(id))]).filter(([, w]) => w));
    }
}

// Notifications waiting in the message list. Going to the app marks them as seen;
// those of terminal programs stay until the program removes the notification.
class Notifications {
    constructor(onChange) {
        this._onChange = onChange;
        this._seen = new WeakSet();
        this._sources = new Set();
        this._watched = new WeakSet();  // notifications, on GNOME 45 and older
        Compat.connect(Main.messageTray, this, {
            'source-added': (_tray, source) => this._watch(source),
            'source-removed': (_tray, source) => {
                this._sources.delete(source);
                onChange();
            },
        });
        Main.messageTray.getSources().forEach(source => this._watch(source));
    }

    destroy() {
        Compat.disconnect(Main.messageTray, this);
        this._sources.forEach(source => Compat.disconnect(source, this));
        this._sources.clear();
    }

    // GNOME 46 changed the signals: before it, a removed notification is destroyed instead.
    _watch(source) {
        this._sources.add(source);
        const shown = (_source, notification) => {
            this._seen.delete(notification);
            this._onChange();
        };
        if (GObject.signal_lookup('notification-request-banner', source.constructor.$gtype)) {
            Compat.connect(source, this, {
                'notification-request-banner': shown,
                'notification-removed': () => this._onChange(),
            });
        } else {
            const watch = notification => {
                if (this._watched.has(notification))
                    return;
                this._watched.add(notification);
                notification.connect('destroy', () => this._onChange());
            };
            Compat.connect(source, this, {
                'notification-added': (_source, notification) => {
                    watch(notification);
                    shown(_source, notification);
                },
                'notification-show': shown,
            });
            source.notifications.forEach(watch);
        }
    }

    of(entry) {
        // The "is ready" notification is not counted; that window is highlighted on the icon anyway.
        return Main.messageTray.getSources()
            .filter(source => source.constructor.name !== 'WindowAttentionSource')
            .filter(source => source.app
                ? source.app === entry.app && !entry.program
                : source.title?.toLowerCase() === entry.name.toLowerCase())
            .flatMap(source => source.notifications)
            .filter(n => n.urgency !== MessageTray.Urgency.LOW && !this._seen.has(n));
    }

    markSeen(entry) {
        if (!entry.program)
            this.of(entry).forEach(n => this._seen.add(n));
    }
}

// The apps' audio streams. GNOME's volume control can mute streams but does not know which one
// is playing or which process it belongs to; that is read from pw-dump.
class Sounds {
    constructor(terminals, onChange) {
        this._terminals = terminals;
        this._onChange = onChange;
        this._cancellable = new Gio.Cancellable();
        this._streams = [];  // {id, pids, running}
        this._control = getMixerControl();
        Compat.connect(this._control, this, {
            'state-changed': () => this._queueScan(),
            'stream-added': (_control, id) => this._onStream(id),
            'stream-changed': (_control, id) => this._onStream(id),
            'stream-removed': (_control, id) => {
                if (this._streams.some(s => s.id === id))
                    this._queueScan();
            },
        });
        this._queueScan();
    }

    destroy() {
        Compat.disconnect(this._control, this);
        this._cancellable.cancel();
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = null;
    }

    // The app's streams: is any playing, are all of them muted
    of(entry) {
        const streams = this._streams.filter(({pids}) => {
            if (this._appOf(pids) !== entry.app)
                return false;
            // Sound from a terminal has a known window; it is not shown on the other display's icon.
            const window = this._terminals.windowOfPids(pids);
            return window ? entry.windows().includes(window) : !entry.program;
        });
        const inputs = streams.map(({id}) => this._control.lookup_stream_id(id)).filter(s => s);
        return {
            inputs,
            playing: streams.some(s => s.running),
            muted: inputs.length > 0 && inputs.every(s => s.is_muted),
        };
    }

    setMuted(entry, muted) {
        this.of(entry).inputs.forEach(stream => stream.change_is_muted(muted));
    }

    // Sound is often played by a child process, not by the one that owns the window.
    _appOf(pids) {
        const tracker = Shell.WindowTracker.get_default();
        for (const pid of pids) {
            const app = tracker.get_app_from_pid(pid);
            if (app)
                return app;
        }
        return null;
    }

    _onStream(id) {
        if (this._control.get_sink_inputs().some(s => s.id === id))
            this._queueScan();
    }

    _queueScan() {
        this._timer ??= GLib.timeout_add(GLib.PRIORITY_LOW, SOUND_SCAN_DELAY_MS, () => {
            this._timer = null;
            this._scan().catch(e => {
                if (!this._cancellable.is_cancelled())
                    console.warn('live-apps: could not read the audio streams:', e.message);
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    async _scan() {
        const inputs = this._control.get_sink_inputs().filter(s => !s.is_event_stream);
        const nodes = inputs.length === 0 ? new Map() : await this._readStreams(inputs);
        if (this._cancellable.is_cancelled())
            return;
        this._streams = inputs.filter(s => nodes.has(s.index)).map(s => {
            const {pid, running} = nodes.get(s.index);
            return {id: s.id, pids: this._ancestors(pid), running};
        });
        this._onChange();
    }

    // Output of a command
    async _run(argv) {
        const launcher = new Gio.SubprocessLauncher(
            {flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE});
        launcher.setenv('LC_ALL', 'C.UTF-8', true);
        const process = launcher.spawnv(argv);
        return new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, this._cancellable, (_process, result) => {
                try {
                    resolve(process.communicate_utf8_finish(result)[1]);
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    // Stream number -> {pid, running}. PipeWire knows it where it plays the sound; where PulseAudio
    // does (Ubuntu 22.04 and older, Debian 11), PulseAudio is asked, even if PipeWire is installed.
    async _readStreams(inputs) {
        const nodes = Compat.hasCommand('pw-dump')
            ? await this._readNodes().catch(e => {
                if (!Compat.hasCommand('pactl'))
                    throw e;
                return new Map();
            }) : new Map();
        if (inputs.every(s => nodes.has(s.index)) || !Compat.hasCommand('pactl'))
            return nodes;
        return new Map([...await this._readSinkInputs(), ...nodes]);
    }

    async _readNodes() {
        const objects = JSON.parse(await this._run(['pw-dump', '-N']));
        const clients = new Map(objects.filter(o => o.type === 'PipeWire:Interface:Client')
            .map(o => [o.id, o.info?.props ?? {}]));
        const nodes = new Map();
        for (const {info} of objects) {
            const props = info?.props;
            if (props?.['media.class'] !== 'Stream/Output/Audio')
                continue;
            const client = clients.get(props['client.id']) ?? {};
            const pid = props['application.process.id'] ?? client['application.process.id'] ??
                client['pipewire.sec.pid'];
            nodes.set(props['object.serial'], {pid: Number(pid), running: info.state === 'running'});
        }
        return nodes;
    }

    // A paused stream is "corked".
    async _readSinkInputs() {
        const text = await this._run(['pactl', 'list', 'sink-inputs']);
        const nodes = new Map();
        for (const block of text.split(/^Sink Input #/m).slice(1)) {
            const pid = block.match(/application\.process\.id = "(\d+)"/);
            if (pid)
                nodes.set(parseInt(block, 10), {pid: Number(pid[1]), running: !/Corked: yes/.test(block)});
        }
        return nodes;
    }

    // The process, its parent, its parent's parent...
    _ancestors(pid) {
        const pids = [];
        while (pid > 1 && !pids.includes(pid)) {
            pids.push(pid);
            pid = Number(readStat(pid)[1]);
        }
        return pids;
    }
}

// What an icon in the bar stands for: an app, or a program running in the terminal.
// Covers only the windows on the bar's own display.
class Entry {
    constructor(bar, app, program) {
        this._bar = bar;
        this._tray = bar.tray;
        this.app = app;
        this.program = program;
        this._programApp = program
            ? Shell.AppSystem.get_default().lookup_app(`${program}.desktop`) : null;
        this.name = program
            ? this._programApp?.get_name() ?? program[0].toUpperCase() + program.slice(1)
            : app.get_name();
    }

    static key(app, program) {
        return `${app.get_id()}/${program ?? ''}`;
    }

    get key() {
        return Entry.key(this.app, this.program);
    }

    createIcon(size) {
        if (!this.program)
            return this.app.create_icon_texture(size);
        const gicon = bundledIcon(this.program);
        if (gicon)
            return new St.Icon({gicon, icon_size: size});
        return this._programApp?.create_icon_texture(size) ??
            new St.Icon({icon_name: this.program, icon_size: size});
    }

    windows() {
        return appWindows(this.app).filter(w => this._bar.holds(w) &&
            this._tray.terminals.programOf(w) === this.program);
    }

    notifications() {
        return this._tray.notifications.of(this);
    }

    titleOf(window) {
        return window.get_title() || this.name;
    }

    // Does the window want to come forward?
    isWaiting(window) {
        return wantsAttention(window);
    }
}

// Invisible strip along the edge; places the bar inside it according to the offset.
// The place is kept even as the bar grows and shrinks with apps opening and closing.
const EdgeStrip = GObject.registerClass({
    GTypeName: `LiveAppsEdgeStrip${GLib.get_monotonic_time()}`,
},
class EdgeStrip extends St.Bin {
    setPlace(vertical, offset) {
        this._vertical = vertical;
        this._offset = offset;
        this.queue_relayout();
    }

    // GNOME 3.36 and 3.38 also pass allocation flags.
    vfunc_allocate(box, ...flags) {
        this.set_allocation(box, ...flags);
        const [, , naturalWidth, naturalHeight] = this.child.get_preferred_size();
        const [width, height] = [box.get_width(), box.get_height()];
        const w = Math.min(naturalWidth, width);
        const h = Math.min(naturalHeight, height);
        const x = Math.round((width - w) * (this._vertical ? 0.5 : this._offset));
        const y = Math.round((height - h) * (this._vertical ? this._offset : 0.5));
        this.child.allocate(new Clutter.ActorBox({x1: x, y1: y, x2: x + w, y2: y + h}), ...flags);
    }
});

// With a menu open, GNOME's menu manager switches menus when the pointer reaches another icon,
// and a click on another icon only closes the open menu. Here the pointer does not switch
// menus, and the clicked icon behaves as if no menu had been open.
class TrayMenuManager extends PopupMenu.PopupMenuManager {
    constructor(owner) {
        super(owner);
        // GNOME 51 detects clicks outside the menu with this gesture and never calls _onCapturedEvent.
        // The gesture's event is gone once the menu closes, so the pressed spot is stored beforehand.
        let pressed = null;
        this._clickGesture?.connect('may-recognize', gesture => {
            pressed = this._pressedItem(gesture.get_point_event(0), this.activeMenu);
            return true;
        });
        this._clickGesture?.connect('recognize', () => pressed?.());
    }

    _changeMenu() {
    }

    // GNOME 50
    _onCapturedEvent(actor, event) {
        const result = super._onCapturedEvent(actor, event);
        if (event.type() === Clutter.EventType.BUTTON_PRESS)
            this._pressedItem(event, actor._delegate)?.();
        return result;
    }

    // If an icon other than the open menu's was pressed, a function that clicks it
    _pressedItem(event, openMenu) {
        const menu = this._findMenuForSource(global.stage.get_event_actor(event));
        if (!menu || menu === openMenu)
            return null;
        const button = event.type() === Clutter.EventType.BUTTON_PRESS
            ? event.get_button() : Clutter.BUTTON_PRIMARY;
        return () => menu.sourceActor.emit('clicked', button);
    }
}

// The same name can't be registered twice when the code is reloaded, so it differs every time.
const TrayItem = GObject.registerClass({
    GTypeName: `LiveAppsTrayItem${GLib.get_monotonic_time()}`,
},
class TrayItem extends St.Button {
    _init(entry, bar) {
        const {app} = entry;
        const size = ICON_SIZES[bar.tray.settings.iconSize];
        super._init({
            style_class: 'live-apps-item',
            style: `width: ${size + 10}px; height: ${size + 14}px;`,
            button_mask: ALL_BUTTONS,
            track_hover: true,
            accessible_name: entry.name,
        });
        this.app = app;
        this.entry = entry;
        this._bar = bar;

        const box = new St.BoxLayout({
            ...Compat.orientation(true),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'live-apps-item-box',
            x_expand: true,
            y_expand: true,
        });
        box.add_child(entry.createIcon(size));
        this._dots = new St.BoxLayout({
            style_class: 'live-apps-dots',
            x_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._dots);
        this._badge = new St.Label({
            style_class: 'live-apps-badge',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._sound = new St.Icon({
            style_class: 'live-apps-sound',
            icon_size: 10,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        const content = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });
        content.add_child(box);
        content.add_child(this._sound);
        content.add_child(this._badge);
        this.set_child(content);

        this.menu = new PopupMenu.PopupMenu(this, 0.5, bar.side);
        this.menu.actor.hide();
        Main.uiGroup.add_child(this.menu.actor);
        bar.menuManager.addMenu(this.menu);
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                bar.preview.hide();
        });

        Compat.connect(app, this, {'windows-changed': () => this.sync()});
        this.connect('clicked', (_button, button) => this._onClicked(button));
        this.connect('notify::hover', () => {
            if (this.hover)
                bar.preview.queueShow(this);
            else
                bar.preview.queueHide();
        });
        this.connect('scroll-event', (_actor, event) => this._onScroll(event));
        this.connect('destroy', () => {
            bar.preview.forget(this);
            Compat.disconnect(app, this);
            this.menu.destroy();
        });
        this.sync();
    }

    syncBadge() {
        const count = this.entry.notifications().length;
        this._badge.visible = count > 0;
        this._badge.text = count > MAX_BADGE ? `${MAX_BADGE}+` : `${count}`;
        this.accessible_name = count > 0 ? `${this.entry.name}, ${count} ${count > 1 ? 'notifications' : 'notification'}` : this.entry.name;
        if (this.entry.windows().some(wantsAttention))
            this.add_style_class_name('attention');
        else
            this.remove_style_class_name('attention');
    }

    _syncSound() {
        const {playing, muted} = this._bar.tray.sounds.of(this.entry);
        this._sound.visible = playing;
        this._sound.icon_name = muted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
    }

    sync() {
        const windows = this.entry.windows();
        const ids = windows.map(w => w.get_id()).join();
        const windowsChanged = ids !== this._windowIds;
        this._windowIds = ids;

        const count = Math.min(windows.length, MAX_DOTS);
        while (this._dots.get_n_children() > count)
            this._dots.get_last_child().destroy();
        while (this._dots.get_n_children() < count)
            this._dots.add_child(new St.Widget({style_class: 'live-apps-dot'}));
        this._syncSound();
        if (windowsChanged)
            this._bar.preview.refresh(this);
    }

    setFocused(focused) {
        if (focused)
            this.add_style_pseudo_class('checked');
        else
            this.remove_style_pseudo_class('checked');
    }

    onDragBegin() {
        this.menu.close();
    }

    // Scrolling goes through the app's windows. If the app is in the background, its last used
    // window comes first. If the bar does not fit on the screen, scrolling moves the bar.
    _onScroll(event) {
        const step = {
            [Clutter.ScrollDirection.UP]: -1,
            [Clutter.ScrollDirection.LEFT]: -1,
            [Clutter.ScrollDirection.DOWN]: 1,
            [Clutter.ScrollDirection.RIGHT]: 1,
        }[event.get_scroll_direction()];
        const windows = this.entry.windows();
        if (!step || windows.length < 2 || this._bar.overflows)
            return Clutter.EVENT_PROPAGATE;
        const now = GLib.get_monotonic_time() / 1000;
        if (now - (this._lastScroll ?? 0) < SCROLL_INTERVAL_MS)
            return Clutter.EVENT_STOP;
        this._lastScroll = now;
        this._cycle(windows, step);
        return Clutter.EVENT_STOP;
    }

    // Goes to the next window if the app is in front, or to its last used one if it is not.
    _cycle(windows, step) {
        const current = windows.findIndex(w => w.has_focus());
        Main.activateWindow(current < 0
            ? windows.reduce((a, b) => b.get_user_time() > a.get_user_time() ? b : a)
            : windows[(current + step + windows.length) % windows.length]);
    }

    // Keyboard shortcut: a window that is waiting comes first.
    activate() {
        this._bar.preview.hide();
        const windows = this.entry.windows();
        const waiting = windows.find(w => this.entry.isWaiting(w) && !w.has_focus());
        if (waiting)
            Main.activateWindow(waiting);
        else if (windows.length > 0)
            this._cycle(windows, 1);
    }

    _onClicked(button) {
        this._bar.preview.hide();
        const windows = this.entry.windows();
        const waiting = windows.filter(w => this.entry.isWaiting(w));
        if (button === Clutter.BUTTON_MIDDLE) {
            if (this.app.can_open_new_window())
                this.app.open_new_window(-1);
        } else if (button === Clutter.BUTTON_PRIMARY && waiting.length === 1 && !waiting[0].has_focus()) {
            Main.activateWindow(waiting[0]);
        } else if (button === Clutter.BUTTON_SECONDARY || windows.length > 1) {
            this._openMenu(windows);
        } else if (windows.length === 1) {
            const [window] = windows;
            if (window.has_focus() && !window.minimized && window.can_minimize())
                window.minimize();
            else
                Main.activateWindow(window);
        }
    }

    _openMenu(windows) {
        if (this.menu.isOpen) {
            this.menu.close();
            return;
        }
        this.menu.removeAll();
        for (const window of windows) {
            const item = new PopupMenu.PopupMenuItem(this.entry.titleOf(window));
            item.label.x_expand = true;
            item.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            item.label.add_style_class_name('live-apps-title');
            if (window.has_focus())
                item.setOrnament(PopupMenu.Ornament.DOT);
            item.connect('activate', () => Main.activateWindow(window));
            if (this.entry.isWaiting(window)) {
                item.add_child(new St.Widget({
                    style_class: 'live-apps-waiting',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            const close = new St.Button({
                style_class: 'live-apps-close',
                child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}),
                y_align: Clutter.ActorAlign.CENTER,
                accessible_name: 'Close window',
            });
            close.connect('clicked', () => {
                this.menu.close();
                window.delete(global.get_current_time());
            });
            item.add_child(close);
            this.menu.addMenuItem(item);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        if (this.app.can_open_new_window())
            this.menu.addAction('New window', () => this.app.open_new_window(-1));
        const {tray} = this._bar;
        const {inputs, muted} = tray.sounds.of(this.entry);
        if (inputs.length > 0)
            this.menu.addAction(muted ? 'Unmute' : 'Mute', () => tray.sounds.setMuted(this.entry, !muted));
        const labels = this._bar.vertical ? ['Move up', 'Move down'] : ['Move left', 'Move right'];
        for (const [i, step] of [-1, 1].entries()) {
            if (this._bar.canMove(this, step))
                this.menu.addAction(labels[i], () => this._bar.move(this, step));
        }
        // The window is only asked to close; the app still prompts if there is unsaved work.
        this.menu.addAction(windows.length > 1 ? 'Close all' : 'Close', () => {
            for (const window of this.entry.windows())
                window.delete(global.get_current_time());
        });
        // The bar's own settings are here too, so they can be reached with the clock hidden.
        const settings = new PopupMenu.PopupSubMenuMenuItem('Bar settings');
        this._bar.tray.fillSettingsMenu(settings.menu);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addMenuItem(settings);
        this.menu.actor.updateArrowSide(this._bar.side);
        this.menu.open();
    }
});

// Shows the app's name and small live pictures of its windows when the pointer rests on an icon.
// The bar has a single preview, which moves from icon to icon.
class Preview {
    constructor(bar) {
        this._bar = bar;
    }

    queueShow(item) {
        this._clearTimer();
        if (item === this._item || this._bar.dragging)
            return;
        this._setTimer(this._item ? PREVIEW_SWITCH_MS : PREVIEW_DELAY_MS, () => {
            if (!this._bar.dragging && !this._bar.menuManager.activeMenu)
                this._show(item);
        });
    }

    queueHide() {
        this._clearTimer();
        if (!this._item)
            return;
        this._setTimer(PREVIEW_HIDE_MS, () => {
            this._actor.sync_hover();
            if (!this._actor.hover && !this._item.hover)
                this.hide();
        });
    }

    hide() {
        this._clearTimer();
        this._actor?.destroy();
        this._actor = null;
        this._item = null;
        this._cards = null;
    }

    // A window of the previewed app has opened or closed.
    refresh(item) {
        if (item !== this._item)
            return;
        this.hide();
        if (item.entry.windows().length === 0)
            return;
        this._show(item);
        this.queueHide();  // close if the shrunken preview is no longer under the pointer
    }

    forget(item) {
        if (item === this._item)
            this.hide();
        else if (item.hover)
            this._clearTimer();
    }

    syncCards() {
        this._cards?.forEach(({card}, window) => {
            if (this._item.entry.isWaiting(window))
                card.add_style_class_name('waiting');
            else
                card.remove_style_class_name('waiting');
            if (window.has_focus())
                card.add_style_pseudo_class('checked');
            else
                card.remove_style_pseudo_class('checked');
        });
    }

    _setTimer(delay, callback) {
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._timer = null;
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimer() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = null;
    }

    _show(item) {
        this.hide();
        const windows = item.entry.windows();
        const {monitor} = this._bar;
        if (windows.length === 0)
            return;
        this._item = item;
        this._actor = new St.BoxLayout({
            style_class: 'live-apps-preview',
            ...Compat.orientation(true),
            reactive: true,
            track_hover: true,
        });
        this._actor.connect('notify::hover', actor => {
            if (actor.hover)
                this._clearTimer();
            else
                this.queueHide();
        });
        const name = new St.Label({
            style_class: 'live-apps-preview-name',
            text: item.entry.name,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._actor.add_child(name);

        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        // With many windows, they all shrink to fit on the screen.
        const maxWidth = Math.min(PREVIEW_WIDTH * scale,
            monitor.width * 0.8 / windows.length - 24 * scale);
        const row = new St.BoxLayout({style_class: 'live-apps-preview-row'});
        this._actor.add_child(row);
        this._cards = new Map();
        for (const window of windows) {
            const card = this._createCard(window, scale, maxWidth, PREVIEW_HEIGHT * scale);
            this._cards.set(window, card);
            row.add_child(card.actor);
        }
        this.syncCards();
        Main.layoutManager.addTopChrome(this._actor);
        this._place(monitor);
    }

    _createCard(window, scale, maxWidth, maxHeight) {
        const title = this._item.entry.titleOf(window);
        const frame = window.get_frame_rect();
        const buffer = window.get_buffer_rect();
        const zoom = Math.min(maxWidth / frame.width, maxHeight / frame.height, 1);
        // The picture includes the shadow around the window, which is left out.
        const picture = new Clutter.Actor({
            width: Math.round(frame.width * zoom),
            height: Math.round(frame.height * zoom),
            clip_to_allocation: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        });
        picture.add_child(new Clutter.Clone({
            source: window.get_compositor_private(),
            x: (buffer.x - frame.x) * zoom,
            y: (buffer.y - frame.y) * zoom,
            width: buffer.width * zoom,
            height: buffer.height * zoom,
        }));
        const label = new St.Label({
            text: title,
            style_class: 'live-apps-preview-title',
            style: `max-width: ${Math.round(maxWidth / scale)}px;`,
            x_align: Clutter.ActorAlign.CENTER,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const content = new St.BoxLayout({
            style_class: 'live-apps-preview-content',
            ...Compat.orientation(true),
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });
        content.add_child(picture);
        content.add_child(label);
        const card = new St.Button({
            style_class: 'live-apps-preview-card',
            child: content,
            track_hover: true,
            accessible_name: title,
        });
        card.connect('clicked', () => {
            this.hide();
            Main.activateWindow(window);
        });

        // The × is on top of the card, not inside it, so that clicking it does not open the window.
        const close = new St.Button({
            style_class: 'live-apps-preview-close',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}),
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
            opacity: 0,
            accessible_name: 'Close window',
        });
        close.connect('clicked', () => window.delete(global.get_current_time()));
        const actor = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
        });
        actor.connect('notify::hover', () => {
            close.opacity = actor.hover ? 255 : 0;
        });
        actor.add_child(card);
        actor.add_child(close);
        return {actor, card};
    }

    _place(monitor) {
        const [x, y] = this._item.get_transformed_position();
        const [w, h] = this._item.get_transformed_size();
        const [, , width, height] = this._actor.get_preferred_size();
        let left = x + (w - width) / 2;
        let top = y + (h - height) / 2;
        if (this._bar.side === St.Side.RIGHT)
            left = x - width - 12;
        else if (this._bar.side === St.Side.LEFT)
            left = x + w + 12;
        else
            top = y + h + 12;
        this._actor.set_position(
            Math.round(clamp(left, monitor.x, monitor.x + monitor.width - width)),
            Math.round(clamp(top, monitor.y, monitor.y + monitor.height - height)));
    }
}

// Dragging the bar. GNOME 49 and newer have a gesture for it; older ones are followed by hand.
class Drag {
    // items: returns the icons, which must not take the release as a click
    constructor(actor, items, {begin, update, end}) {
        this._actor = actor;
        this._items = items;
        this._handlers = {begin, update, end};
        if (Clutter.PanGesture)
            this._addGesture();
        else
            this._pressId = actor.connect('captured-event', (_actor, event) => this._onPress(event));
    }

    destroy() {
        this._release();
        if (this._pressId)
            this._actor.disconnect(this._pressId);
        this._pressId = 0;
    }

    _addGesture() {
        const {begin, update, end} = this._handlers;
        const gesture = new Clutter.PanGesture({
            max_n_points: 1,
            required_button: Clutter.BUTTON_PRIMARY,
        });
        gesture.set_begin_threshold(DRAG_THRESHOLD);
        const finish = () => {
            this._grab?.dismiss();
            this._grab = null;
            end();
        };
        gesture.connect('recognize', () => {
            // Without this, the drag is cancelled when the pointer enters a window.
            this._grab = global.stage.grab(this._actor);
            const from = gesture.get_begin_centroid_abs();
            begin(from.x, from.y);
            const at = gesture.get_centroid_abs();
            update(at.x, at.y);
        });
        gesture.connect('pan-update', () => {
            const at = gesture.get_centroid_abs();
            update(at.x, at.y);
        });
        gesture.connect('end', finish);
        gesture.connect('cancel', finish);
        this._actor.add_action(gesture);
    }

    // The pressed icon grabs the pointer, so the moves are read from the screen, not from the bar.
    _onPress(event) {
        if (event.type() !== Clutter.EventType.BUTTON_PRESS || event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._release();
        const [fromX, fromY] = event.get_coords();
        this._poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DRAG_POLL_MS, () => {
            const [x, y, mods] = global.get_pointer();
            const held = mods & Clutter.ModifierType.BUTTON1_MASK;
            if (!this._dragging && held && Math.hypot(x - fromX, y - fromY) > DRAG_THRESHOLD) {
                this._dragging = true;
                // The icon under the pointer must not count the release as a click.
                this._items().forEach(item => item.set_reactive(false));
                this._handlers.begin(fromX, fromY);
            }
            if (this._dragging)
                this._handlers.update(x, y);
            if (held)
                return GLib.SOURCE_CONTINUE;
            this._poll = null;
            this._release();
            return GLib.SOURCE_REMOVE;
        });
        return Clutter.EVENT_PROPAGATE;
    }

    _release() {
        if (this._poll)
            GLib.source_remove(this._poll);
        this._poll = null;
        if (this._dragging) {
            this._dragging = false;
            this._items().forEach(item => item.set_reactive(true));
            this._handlers.end();
        }
    }
}

// The bar of one display. Shows the windows open on that display.
class Bar {
    constructor(tray, monitor, connector) {
        this.tray = tray;
        this.monitor = monitor;
        this.connector = connector;
        this.dragging = false;
        this._items = new Map();  // Entry.key -> TrayItem
        this._place = {...tray.settings.places[connector] ?? tray.settings.defaultPlace};

        this._box = new St.BoxLayout({
            style_class: 'live-apps-box',
        });
        // Only the icons scroll when they don't fit; the clock stays at the end of the bar.
        this._scroll = Compat.scrollView({x_expand: true, y_expand: true}, this._box);
        // Keeps GNOME 51's scroll gesture from clashing with dragging the bar.
        this._scroll.set_touch_scrolling?.(false);
        // A right click on the clock opens the bar's settings; a left click still drags the bar.
        this._clock = new St.Button({
            style_class: 'live-apps-clock',
            button_mask: St.ButtonMask.SECONDARY ?? St.ButtonMask.THREE,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            accessible_name: 'Bar settings',
        });
        this._clock.connect('clicked', () => this.openSettings());
        this._pill = new St.BoxLayout({
            style_class: 'live-apps-tray',
            reactive: true,
        });
        this._pill.add_child(this._scroll);
        this._pill.add_child(this._clock);
        this.actor = new EdgeStrip({name: 'liveAppsTray', child: this._pill});
        this.menuManager = new TrayMenuManager(this.actor);
        this.preview = new Preview(this);
        this._settingsMenu = new PopupMenu.PopupMenu(this._pill, 0.5, this.side);
        this._settingsMenu.actor.hide();
        Main.uiGroup.add_child(this._settingsMenu.actor);
        this.menuManager.addMenu(this._settingsMenu);
        this._settingsMenu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this.preview.hide();
        });
        // Only the bar itself takes clicks, not the whole strip (this matters on X11).
        Main.layoutManager.addChrome(this.actor,
            Compat.chrome({affectsStruts: false, affectsInputRegion: false, trackFullscreen: false}));
        Main.layoutManager.trackChrome(this._pill, Compat.chrome({affectsInputRegion: true}));

        this._drag = new Drag(this._pill, () => this.items, {
            begin: (x, y) => this._onDragBegin(x, y),
            update: (x, y) => this._onDragUpdate(x, y),
            end: () => this._onDragEnd(),
        });

        this.layout();
    }

    destroy() {
        this._drag.destroy();
        this._onDragEnd();
        Main.layoutManager.untrackChrome(this._pill);
        this.preview.hide();
        this._items.forEach(item => item.destroy());
        this._items.clear();
        this._settingsMenu.destroy();
        this.actor.destroy();
    }

    get side() {
        return EDGES[this._place.edge].side;
    }

    get vertical() {
        return EDGES[this._place.edge].vertical;
    }

    // In bar order
    get items() {
        return this._box.get_children();
    }

    // Do the icons not fit in the bar?
    get overflows() {
        return Compat.adjustments(this._scroll).some(a => a.upper > a.page_size + 1);
    }

    // Is the window on this display?
    holds(window) {
        const index = window.get_monitor();
        return (index < 0 ? Main.layoutManager.primaryIndex : index) === this.monitor.index;
    }

    // The area the bar can use: the display, minus the top panel if it has one.
    _area() {
        const {x, y, width, height, index} = this.monitor;
        const top = index === Main.layoutManager.primaryIndex ? Main.layoutManager.panelBox.height : 0;
        return {x, y: y + top, width, height: height - top};
    }

    layout() {
        const area = this._area();
        const {edge, offset} = this._place;
        const {vertical} = EDGES[edge];
        const thickness = EDGES[edge].thickness +
            ICON_SIZES[this.tray.settings.iconSize] - ICON_SIZES[DEFAULT_ICON_SIZE];
        Compat.setVertical(this._box, vertical);
        Compat.setVertical(this._pill, vertical);
        this.syncClock();
        this.syncColor();
        this._scroll.set_policy(vertical ? St.PolicyType.NEVER : St.PolicyType.EXTERNAL,
            vertical ? St.PolicyType.EXTERNAL : St.PolicyType.NEVER);
        this.actor.set_position(
            edge === 'right' ? area.x + area.width - thickness : area.x, area.y);
        this.actor.set_size(
            vertical ? thickness : area.width,
            vertical ? area.height : thickness);
        this.actor.setPlace(vertical, offset);
    }

    syncClock() {
        this._clock.label = this.tray.clockText();
        this._clock.visible = this.tray.settings.showClock;
    }

    // The color chosen in the settings; with "theme" the stylesheet, or the user's style.css, decides.
    syncColor() {
        const color = this.tray.barColor();
        this._pill.style = color ? `background-color: ${color};` : null;
    }

    openSettings() {
        if (this._settingsMenu.isOpen) {
            this._settingsMenu.close();
            return;
        }
        this._settingsMenu.removeAll();
        this.tray.fillSettingsMenu(this._settingsMenu);
        this._settingsMenu.actor.updateArrowSide(this.side);
        this._settingsMenu.open();
    }

    // beginX, beginY: where the pointer was pressed
    _onDragBegin(beginX, beginY) {
        this.dragging = true;
        this.preview.hide();
        this._items.forEach(item => item.onDragBegin());
        this._pill.add_style_pseudo_class('active');
        // The bar moves from where it is held; its middle does not jump to the pointer.
        const [x, y] = this._pill.get_transformed_position();
        const [w, h] = this._pill.get_transformed_size();
        this._grab = this.vertical ? beginY - y - h / 2 : beginX - x - w / 2;
    }

    _onDragUpdate(x, y) {
        if (!this.dragging)
            return;
        const area = this._area();
        const distances = {
            left: x - area.x,
            right: area.x + area.width - x,
            top: y - area.y,
        };
        const nearest = Object.keys(distances)
            .reduce((a, b) => distances[b] < distances[a] ? b : a);
        let {edge} = this._place;
        if (distances[edge] - distances[nearest] > EDGE_SWITCH_GAP) {
            edge = nearest;
            this._grab = 0;
        }

        const {vertical} = EDGES[edge];
        // The bar turns when the edge changes and its length differs, so it is measured again.
        this._place = {edge, offset: this._place.offset};
        this.layout();
        const [, , naturalWidth, naturalHeight] = this._pill.get_preferred_size();
        const free = vertical ? area.height - naturalHeight : area.width - naturalWidth;
        const start = vertical
            ? y - area.y - this._grab - naturalHeight / 2
            : x - area.x - this._grab - naturalWidth / 2;
        this._place.offset = free > 0 ? clamp(start / free, 0, 1) : 0.5;
        this.actor.setPlace(vertical, this._place.offset);
    }

    _onDragEnd() {
        if (!this.dragging)
            return;
        this.dragging = false;
        this._pill.remove_style_pseudo_class('active');
        this.tray.savePlace(this.connector, this._place);
    }

    canMove(item, step) {
        const index = this.items.indexOf(item) + step;
        return index >= 0 && index < this.items.length;
    }

    move(item, step) {
        if (!this.canMove(item, step))
            return;
        this._box.set_child_at_index(item, this.items.indexOf(item) + step);
        this.tray.saveOrder(this.items.map(i => i.entry.key));
    }

    sync() {
        const wanted = new Map();
        for (const app of Shell.AppSystem.get_default().get_running()) {
            for (const window of appWindows(app).filter(w => this.holds(w))) {
                const program = this.tray.terminals.programOf(window);
                const key = Entry.key(app, program);
                if (!wanted.has(key))
                    wanted.set(key, {app, program, order: window.get_stable_sequence()});
            }
        }
        for (const [key, item] of this._items) {
            if (!wanted.has(key)) {
                this._items.delete(key);
                item.destroy();
            }
        }
        [...wanted].filter(([key]) => !this._items.has(key))
            .sort(([, a], [, b]) => a.order - b.order)
            .forEach(([key, {app, program}]) => {
                const index = this._indexFor(key, app);
                const item = new TrayItem(new Entry(this, app, program), this);
                this._items.set(key, item);
                this._box.insert_child_at_index(item, index);
            });
        this._items.forEach(item => item.sync());
    }

    // A new icon goes to its hand-set position if it has one. Otherwise it is added at the end;
    // a program opened in the terminal goes next to the terminal's icon.
    _indexFor(key, app) {
        const {items} = this;
        const {order} = this.tray.settings;
        const rank = order.indexOf(key);
        if (rank >= 0) {
            const next = items.findIndex(item => order.indexOf(item.entry.key) > rank);
            return next >= 0 ? next : items.length;
        }
        return items.map(item => item.app).lastIndexOf(app) + 1 || items.length;
    }

    syncFocus(focusedApp, window, program) {
        this._items.forEach(item => {
            const isFocused = item.app === focusedApp && item.entry.program === program &&
                window !== null && this.holds(window);
            item.setFocused(isFocused);
            if (isFocused)
                this.tray.notifications.markSeen(item.entry);
        });
    }

    // Seen notifications are shared between displays, so this is called after syncFocus.
    syncBadges() {
        this._items.forEach(item => item.syncBadge());
        this.preview.syncCards();
    }

    syncVisible(inOverview) {
        this._pill.visible = !inOverview && this._items.size > 0;
        if (inOverview)
            this.preview.hide();
    }
}

// Super+Alt+number goes to the app at that place in the bar on the active window's display.
class Shortcuts {
    constructor(onActivate) {
        this._actions = new Map();  // number given by Mutter -> place in the bar
        for (const [number, accelerator] of SHORTCUTS) {
            const action = global.display.grab_accelerator(
                accelerator, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
            if (action === Meta.KeyBindingAction.NONE) {
                console.warn(`live-apps: ${accelerator} is used by something else`);
                continue;
            }
            this._allow(action, Shell.ActionMode.NORMAL);
            this._actions.set(action, number - 1);
        }
        Compat.connect(global.display, this, {
            'accelerator-activated': (_display, action) => {
                if (this._actions.has(action))
                    onActivate(this._actions.get(action));
            },
        });
    }

    destroy() {
        Compat.disconnect(global.display, this);
        for (const action of this._actions.keys()) {
            this._allow(action, Shell.ActionMode.NONE);
            global.display.ungrab_accelerator(action);
        }
    }

    _allow(action, modes) {
        Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), modes);
    }
}

// Stylesheets on top of the extension's own: the GNOME accent color (GNOME 47 and newer) and the
// user's style.css, which is loaded again whenever it is saved. GNOME carries them over to a new theme.
class Styles {
    constructor(dir) {
        const user = Gio.File.new_for_path(USER_STYLE_FILE);
        this._files = HAS_ACCENT_COLOR ? [dir.get_child('accent.css'), user] : [user];
        this._loaded = [];
        this._monitor = user.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', () => {
            this._timer ??= GLib.timeout_add(GLib.PRIORITY_DEFAULT, STYLE_RELOAD_MS, () => {
                this._timer = null;
                this._load();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._load();
    }

    destroy() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = null;
        this._monitor.cancel();
        this._unload();
    }

    _unload() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        this._loaded.forEach(file => theme.unload_stylesheet(file));
        this._loaded = [];
    }

    _load() {
        this._unload();
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        for (const file of this._files.filter(f => f.query_exists(null))) {
            try {
                theme.load_stylesheet(file);
                this._loaded.push(file);
            } catch (e) {
                console.warn(`live-apps: could not load ${file.get_path()}:`, e.message);
            }
        }
    }
}

// The bars of all displays and the information they share.
export class Tray {
    // dir: the folder of the extension
    constructor(dir) {
        iconDir = dir.get_child('icons');
        this.settings = loadSettings();
        this._bars = [];

        this.notifications = new Notifications(() => this._queueSync());
        this.terminals = new Terminals(() => this._queueSync());
        this.sounds = new Sounds(this.terminals, () => this._queueSync());
        this._shortcuts = new Shortcuts(index => this._activate(index));
        // The wall clock ticks on the minute, and also after suspend or a change of time zone or format.
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._wallClock = new GnomeDesktop.WallClock();
        this._styles = new Styles(dir);
        Compat.connect(this._wallClock, this,
            {'notify::clock': () => this._bars.forEach(bar => bar.syncClock())});

        Compat.connect(Main.layoutManager, this, {'monitors-changed': () => this._rebuild()});
        Compat.connect(Main.layoutManager.panelBox, this,
            {'notify::height': () => this._bars.forEach(bar => bar.layout())});
        Compat.connect(Main.overview, this, {
            'showing': () => this._syncVisible(true),
            'hidden': () => this._syncVisible(false),
        });
        Compat.connect(Shell.AppSystem.get_default(), this,
            {'app-state-changed': () => this._queueSync()});
        Compat.connect(global.display, this, {
            'notify::focus-window': () => this._syncFocus(),
            'window-entered-monitor': () => this._queueSync(),
            'window-left-monitor': () => this._queueSync(),
            'window-demands-attention': () => this._queueSync(),
            'window-marked-urgent': () => this._queueSync(),
        });
        Compat.connect(Shell.WindowTracker.get_default(), this, {
            'notify::focus-app': () => this._syncFocus(),
            'tracked-windows-changed': () => {
                this.terminals.scan();
                this._queueSync();
            },
        });

        this._inOverview = Main.overview.visible;
        this._rebuild();
    }

    // When a display is plugged in or out, the bars are built again. Each display's place is
    // remembered by its connector name (HDMI-1, eDP-1).
    _rebuild() {
        this._bars.forEach(bar => bar.destroy());
        // Older versions do not tell the connector names; the display's number is used there.
        const logicals = global.backend?.get_monitor_manager?.().get_logical_monitors?.() ?? [];
        const connectors = new Map(logicals.map(
            logical => [logical.get_number(), logical.get_monitors()[0].get_connector()]));
        this._bars = Main.layoutManager.monitors
            .map(monitor => new Bar(this, monitor, connectors.get(monitor.index) ?? `${monitor.index}`));
        this._sync();
    }

    // The bar's settings, in the clock's menu and at the bottom of every icon's menu
    fillSettingsMenu(menu) {
        const clock = new PopupMenu.PopupSwitchMenuItem('Show clock', this.settings.showClock);
        clock.connect('toggled', (_item, state) => {
            this.settings.showClock = state;
            saveSettings(this.settings);
            this._bars.forEach(bar => bar.syncClock());
        });
        menu.addMenuItem(clock);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addMenuItem(this._colorItem());
        const seeThrough = new PopupMenu.PopupSwitchMenuItem('See-through', this.settings.seeThrough);
        seeThrough.connect('toggled', (_item, state) => {
            this.settings.seeThrough = state;
            saveSettings(this.settings);
            this._bars.forEach(bar => bar.syncColor());
        });
        menu.addMenuItem(seeThrough);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const [size, label] of [['small', 'Small icons'], ['medium', 'Medium icons'], ['large', 'Large icons']]) {
            const item = menu.addAction(label, () => this._setIconSize(size));
            item.setOrnament(size === this.settings.iconSize ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
        }
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Edit colors…', () => this._editColors());
    }

    // CSS color of the bar's background, or null to leave it to the stylesheet
    barColor() {
        const rgb = BAR_COLORS[this.settings.barColor];
        const opacity = this.settings.seeThrough ? SEE_THROUGH_OPACITY : BAR_OPACITY;
        if (rgb)
            return `rgba(${rgb.join(', ')}, ${opacity})`;
        // The theme's color, only made lighter when asked to
        return this.settings.seeThrough ? `rgba(36, 36, 40, ${opacity})` : null;
    }

    // A row of color swatches; the menu stays open so colors can be tried one after another.
    _colorItem() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const row = new St.BoxLayout({style_class: 'live-apps-swatches', x_expand: true});
        const swatches = [];
        const mark = () => swatches.forEach(([name, button]) => {
            if (name === this.settings.barColor)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        });
        for (const [name, rgb] of Object.entries(BAR_COLORS)) {
            const button = new St.Button({
                style_class: 'live-apps-swatch',
                style: `background-color: rgb(${(rgb ?? [36, 36, 40]).join(', ')});`,
                accessible_name: name === 'theme' ? 'Theme color' : name,
                can_focus: true,
            });
            button.connect('clicked', () => {
                this.settings.barColor = name;
                saveSettings(this.settings);
                this._bars.forEach(bar => bar.syncColor());
                mark();
            });
            swatches.push([name, button]);
            row.add_child(button);
        }
        mark();
        item.add_child(row);
        return item;
    }

    // The icons are made again at the new size, once the menu that asked for it has closed.
    _setIconSize(size) {
        if (size === this.settings.iconSize)
            return;
        this.settings.iconSize = size;
        saveSettings(this.settings);
        this._rebuildIdle ??= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildIdle = null;
            this._rebuild();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Opens the user's style file in the text editor, first writing an example if there is none.
    _editColors() {
        try {
            if (!GLib.file_test(USER_STYLE_FILE, GLib.FileTest.EXISTS)) {
                GLib.mkdir_with_parents(GLib.path_get_dirname(USER_STYLE_FILE), 0o755);
                GLib.file_set_contents(USER_STYLE_FILE, USER_STYLE_EXAMPLE);
            }
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(USER_STYLE_FILE).get_uri(),
                global.create_app_launch_context(0, -1));
        } catch (e) {
            console.warn('live-apps: could not open the style file:', e.message);
        }
    }

    // "14:05", or "2:05" if GNOME is set to 12 hours
    clockText() {
        const now = GLib.DateTime.new_now_local();
        const hours = this._interface.get_string('clock-format') === '12h'
            ? `${now.get_hour() % 12 || 12}` : now.format('%H');
        return `${hours}:${now.format('%M')}`;
    }

    savePlace(connector, place) {
        // The other bars' current places are saved too, so they don't return to the default next time.
        for (const bar of this._bars)
            this.settings.places[bar.connector] ??= {...this.settings.defaultPlace};
        this.settings.places[connector] = {...place};
        saveSettings(this.settings);
    }

    // The new icon order; icons that are not in the bar right now keep their position.
    saveOrder(keys) {
        const {order} = this.settings;
        order.push(...keys.filter(key => !order.includes(key)));
        const moved = [...keys];
        this.settings.order = order.map(key => keys.includes(key) ? moved.shift() : key);
        for (const bar of this._bars)
            this.settings.places[bar.connector] ??= {...this.settings.defaultPlace};
        saveSettings(this.settings);
    }

    _activate(index) {
        const window = global.display.focus_window;
        const bar = this._bars.find(b => window ? b.holds(window)
            : b.monitor.index === global.display.get_current_monitor());
        bar?.items[index]?.activate();
    }

    _queueSync() {
        this._syncIdle ??= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._syncIdle = null;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _sync() {
        this._bars.forEach(bar => bar.sync());
        this._syncFocus();
        this._syncVisible(this._inOverview);
    }

    _syncFocus() {
        const focused = Shell.WindowTracker.get_default().focus_app;
        // If a dialog is in front, the window it belongs to is used.
        let window = global.display.focus_window;
        while (window?.get_transient_for())
            window = window.get_transient_for();
        const program = window ? this.terminals.programOf(window) : null;
        this._bars.forEach(bar => bar.syncFocus(focused, window, program));
        this._bars.forEach(bar => bar.syncBadges());
    }

    _syncVisible(inOverview) {
        this._inOverview = inOverview;
        this._bars.forEach(bar => bar.syncVisible(inOverview));
    }

    destroy() {
        for (const timer of [this._syncIdle, this._rebuildIdle]) {
            if (timer)
                GLib.source_remove(timer);
        }
        this._syncIdle = null;
        this._rebuildIdle = null;
        for (const object of [Main.layoutManager, Main.layoutManager.panelBox, Main.overview,
            global.display, Shell.AppSystem.get_default(), Shell.WindowTracker.get_default(),
            this._wallClock])
            Compat.disconnect(object, this);
        this._wallClock.run_dispose();
        this._bars.forEach(bar => bar.destroy());
        this._bars = [];
        this._shortcuts.destroy();
        this.sounds.destroy();
        this.terminals.destroy();
        this.notifications.destroy();
        this._styles.destroy();
    }
}
