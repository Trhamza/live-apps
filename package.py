#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Makes the two zip files for a release, in dist/:

  live-apps-<version>-gnome45-51.zip    GNOME 45 and newer
  live-apps-<version>-gnome3.36-44.zip  GNOME 3.36 to 44

Each can be installed with: gnome-extensions install --force <file>.zip
Run ./build.py first if tray.js or compat.js changed since the last build.
"""
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
SOURCE = ROOT / 'extension'
DIST = ROOT / 'dist'


def is_new(version):
    """GNOME 45 and newer load extensions as modules."""
    return int(version.split('.')[0]) >= 45


def package(metadata, versions, code, label):
    name = f"live-apps-{metadata['version-name']}-gnome{label}.zip"
    files = {target: SOURCE / source for target, source in code.items()}
    files['stylesheet.css'] = SOURCE / 'stylesheet.css'
    for icon in sorted((SOURCE / 'icons').glob('*.svg')):
        files[f'icons/{icon.name}'] = icon
    with zipfile.ZipFile(DIST / name, 'w', zipfile.ZIP_DEFLATED) as archive:
        # Each file lists only the GNOME versions it works on.
        archive.writestr('metadata.json', json.dumps({**metadata, 'shell-version': versions}, indent=2) + '\n')
        for target, path in files.items():
            archive.write(path, target)
    print(f'dist/{name}')


metadata = json.loads((SOURCE / 'metadata.json').read_text())
new = [v for v in metadata['shell-version'] if is_new(v)]
old = [v for v in metadata['shell-version'] if not is_new(v)]
DIST.mkdir(exist_ok=True)
package(metadata, new, {
    'extension.js': 'extension.js',
    'tray.js': 'tray.js',
    'compat.js': 'compat.js',
    'accent.css': 'accent.css',
}, f'{new[0]}-{new[-1]}')
package(metadata, old, {
    'extension.js': 'legacy/extension.js',
    'tray.js': 'legacy/tray.js',
}, f'{old[0]}-{old[-1]}')
