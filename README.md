<div align="center">

# Live Apps

**Your open apps in a small bar of their own. Your dock stays as it is.**

A GNOME Shell extension for Linux

GNOME 3.36 to 51 · Ubuntu 20.04 to 26.10 · Fedora 32 to 45

</div>

![The Live Apps bar on the right edge, with live previews of three Text Editor windows](media/overview.png)

A dock mixes the apps you pinned with the apps you have open. Live Apps shows only **what is open right now**, in a small
separate bar at the edge of the screen.

- **Takes no space.** It floats above your windows, so apps still use the whole screen.
- **Goes where you want.** Drag it to the left, right or top edge. It remembers its place.
- **Sees inside the terminal.** A program such as htop gets its own icon instead of hiding behind the terminal's.
- **One bar per display.** Each bar shows only the windows on its own display.

**See it in action:**
[Move the bar](#move-the-bar) ·
[Clicks](#clicks) ·
[Previews](#window-previews) ·
[Scroll](#flip-through-windows) ·
[Menu](#right-click-menu) ·
[Keyboard](#keyboard) ·
[Terminal programs](#terminal-programs) ·
[Notifications](#notification-badges) ·
[Sound](#sound) ·
[Displays](#multiple-displays) ·
[Full screen](#full-screen-and-overview) ·
[Many apps](#many-open-apps) ·
[Clock](#clock) ·
[Settings](#bar-settings)

Click any animation below to open it as a sharper video.

## Install

You need Linux with GNOME 3.36 to 51. It does not work on Windows, macOS or other desktops such as KDE.

### From a zip file

1. Check your GNOME version with `gnome-shell --version`.
2. From the [latest release](https://github.com/Trhamza/live-apps/releases/latest), download the file for it:
   - GNOME 45 to 51: `live-apps-<version>-gnome45-51.zip`
   - GNOME 3.36 to 44: `live-apps-<version>-gnome3.36-44.zip`
3. Install it, in the folder you downloaded it to:

   ```bash
   gnome-extensions install --force live-apps-*.zip
   ```

4. Log out and back in, then turn it on in the Extensions app, or with:

   ```bash
   gnome-extensions enable live-apps@local
   ```

To update, install the new file the same way, then log out and back in. To uninstall, run
`gnome-extensions uninstall live-apps@local`.

### From the source

This needs Git and Python 3, and turns the extension on for you.

```bash
git clone https://github.com/Trhamza/live-apps.git
cd live-apps
./install.sh
```

After the first install, log out and back in. You don't need `sudo`.

To update, run `git pull` and then `./install.sh` in the same folder.

To uninstall, run `./uninstall.sh`. It also deletes the saved settings of the bar, but keeps your own colors in
`~/.config/live-apps/style.css`.

## Using it

### Move the bar

Hold the bar anywhere and drag it along its edge, or over to the left, right or top edge.

[![The bar is dragged down the right edge, then to the top, then to the left](media/move-bar.gif)](media/move-bar.mp4)

### Clicks

| Click | What it does |
|---|---|
| Left | Goes to the app. If it is already in front, minimizes it. With several windows, opens a list to pick from |
| Middle | Opens a new window |
| Right | Opens the [menu](#right-click-menu) |

[![Left click switches to an app and minimizes it, a list picks a window, middle click opens a new one](media/clicks.gif)](media/clicks.mp4)

### Window previews

Rest the pointer on an icon to see its windows live. Click one to switch to it, or click its × to close it.

[![Live previews of three windows; one is opened, another is closed](media/preview.gif)](media/preview.mp4)

### Flip through windows

Scroll on an icon to go through that app's windows one by one.

[![Scrolling on an icon brings its windows to the front in turn](media/wheel.gif)](media/wheel.mp4)

### Right-click menu

The menu lists the app's windows, each with its own × button, followed by these entries:

| Entry | What it does |
|---|---|
| New window | Opens another window of the app |
| Mute / Unmute | Turns the sound of just this app off or on |
| Move up / Move down | Moves the icon within the bar |
| Move left / Move right | The same, when the bar is at the top |
| Close / Close all | Closes the window, or all of them |

If an app has unsaved work, it still asks before closing. The order you give the icons is remembered.

[![An icon is moved down, one window is closed, then all windows are closed](media/menu.gif)](media/menu.mp4)

### Keyboard

<kbd>Super</kbd>+<kbd>Alt</kbd>+<kbd>1</kbd>…<kbd>9</kbd> goes to the app at that place in the bar. Press it again for the
app's next window. A window that is waiting for you comes first. <kbd>8</kbd> is left out because GNOME's magnifier uses it.

[![Super+Alt+number switches between the apps in the bar](media/keyboard.gif)](media/keyboard.mp4)

## Terminal programs

Programs running in [Terminator](https://gnome-terminator.org) get their own icon, as long as your icon theme has one for
them. In other terminals you only see the terminal's own icon.

[![Starting htop turns the terminal icon into the htop icon; quitting brings it back](media/terminal.gif)](media/terminal.mp4)

## What the icons tell you

| Mark | Meaning |
|---|---|
| Dots below | Number of open windows, up to 3 |
| Colored number | Waiting notifications |
| Colored background | A window wants your attention |

The color is the accent color you chose in GNOME's Settings, under Appearance (GNOME 47 and newer). On older GNOME
it is orange.
| Speaker | The app is playing sound |

### Notification badges

The number clears when you go to the app. For a terminal program, it clears when the notification itself is dismissed.

[![Three notifications are counted on an icon, then cleared by opening the app](media/badges.gif)](media/badges.mp4)

### Sound

A speaker marks the app that is playing. Mute just that app from its menu. This needs PipeWire's `pw-dump` or
PulseAudio's `pactl`.

[![A media player gets a speaker mark, is muted from the menu and unmuted again](media/sound.gif)](media/sound.mp4)

## Displays and space

### Multiple displays

Every display has its own bar in its own position. Move a window to another display and its icon follows.

[![A window is dragged to the second display and its icon moves to that bar](media/monitors.gif)](media/monitors.mp4)

### Full screen and overview

The bar stays available over full-screen apps, and hides only in the overview.

[![The bar works over a full-screen window and hides in the overview](media/fullscreen.gif)](media/fullscreen.mp4)

### Many open apps

When the icons no longer fit, scrolling moves the bar itself instead of switching windows.

[![A bar with fifteen icons is scrolled](media/overflow.gif)](media/overflow.mp4)

### Clock

The time is shown in small type at the end of the bar, on any edge. It follows the 12 or 24-hour setting of GNOME, and it
stays in place when the icons scroll. You can hide it in the bar's settings.

## Bar settings

Right-click the clock, or open **Bar settings** at the bottom of any icon's menu. The second way works even with the
clock hidden.

| Setting | What it does |
|---|---|
| Show clock | Shows or hides the clock |
| Color circles | Background color of the bar; the first one is the theme's color |
| See-through | Makes the background of the bar more transparent |
| Small icons / Medium icons / Large icons | Size of the icons; the bar grows with them |
| Edit colors… | Opens your own style file, for everything else |

### Your own colors

For more than the menu offers, **Edit colors…** creates `~/.config/live-apps/style.css` with examples, such as the
shape of the corners or the color of the badges. A color picked in the menu wins over the background set here; pick the
first circle to use the file's. Remove the comment marks around a line and save: the bar changes right away. Updates never touch
this file.

## Privacy

Live Apps never connects to the internet and sends no data anywhere. Everything it reads stays on your computer:

- which program runs in a terminal, from `/proc` and from Terminator itself
- which app is playing sound, from `pw-dump` or `pactl`

All it saves is where the bars are, the order of the icons and the bar's settings, in
`~/.config/live-apps/settings.json`, and your own colors in `~/.config/live-apps/style.css` if you make that file.

## Known limits

- Linux with GNOME only.
- Separate icons for terminal programs work only in Terminator.
- The bottom edge is left to the dock, so the bar can't go there.

## Troubleshooting

**The bar does not appear.** Log out and back in after the first install. Then check that the extension is on:

```bash
gnome-extensions info live-apps@local
```

The `State` line should read `ACTIVE` (`ENABLED` on GNOME 44 and older). The bar also stays hidden while no app is
open, and in the overview.

**Something else is wrong.** Its messages are in the system log:

```bash
journalctl --user -b | grep live-apps
```

Found a bug? [Open an issue](https://github.com/Trhamza/live-apps/issues) with your GNOME version
(`gnome-shell --version`) and these messages.

<details>
<summary><b>Customize it</b></summary>

<br>

The settings are at the top of `extension/tray.js`. Run `./install.sh` after changing them (on GNOME 44 and older, run
`./build.py` first; it needs Node.js).

| Setting | What it controls |
|---|---|
| `EDGES` | The edges the bar can use, and its thickness there |
| `DEFAULT_PLACE` | Where the bar sits before you move it |
| `ICON_SIZES` | The icon sizes offered in the bar's settings |
| `PREVIEW_WIDTH`, `PREVIEW_HEIGHT` | Largest size of a window in the preview |
| `PREVIEW_DELAY_MS` | Delay before the preview opens |
| `SHORTCUTS` | Keyboard shortcuts |
| `TERMINAL_SCAN_MS` | How often to check what is running in the terminal |

- **Colors and shapes:** Bar settings → Edit colors… (see [Your own colors](#your-own-colors))
- **Icon for a terminal program:** add `extension/icons/<program>.svg`
- **Make windows leave room for the bar:** change `affectsStruts: false` to `true`

</details>

<details>
<summary><b>Files</b></summary>

<br>

- `extension/tray.js`: the bar itself
- `extension/compat.js`: differences between GNOME versions
- `extension/extension.js`: loads `tray.js`; if this file changes, log out and back in
- `extension/legacy/`: the same code for GNOME 3.36 to 44, generated from `tray.js` and `compat.js` by `build.py`
- `extension/stylesheet.css`: appearance
- `extension/accent.css`: the accent color of GNOME 47 and newer
- `extension/icons/`: optional icons for terminal programs (empty by default)
- `install.sh`, `uninstall.sh`: install and uninstall
- `package.py`: makes the two zip files for a release in `dist/`
- `media/`: images and videos on this page

</details>

## License

Live Apps is free software: you can redistribute it and modify it under the terms of the GNU General Public License as
published by the Free Software Foundation, either version 2 of the License or (at your option) any later version. It comes
with no warranty. See [LICENSE](LICENSE) for the full text.
