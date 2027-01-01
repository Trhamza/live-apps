// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// The real code is in tray.js. GNOME caches modules; adding the file's date to the address
// loads new code when the extension is turned off and on, without logging out.
export default class LiveAppsExtension extends Extension {
    enable() {
        const token = this._token = {};
        const file = this.dir.get_child('tray.js');
        const modified = file.query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null)
            .get_attribute_uint64('time::modified');
        import(`${file.get_uri()}?v=${modified}`).then(({Tray}) => {
            if (this._token === token)
                this._tray = new Tray(this.dir);
        }).catch(e => console.error('live-apps:', e));
    }

    disable() {
        this._token = null;
        this._tray?.destroy();
        this._tray = null;
    }
}
