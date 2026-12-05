#!/usr/bin/env python3
"""Writes THIRD-PARTY-NOTICES.txt at the repository root: the licences of
everything third-party that ships inside an Agentnagar package. With --web,
writes city/web/THIRD-PARTY-NOTICES.txt instead: the same for the browser
client's build (see "The web build" below).

  city/scripts/third_party_notices.py                  write the file
  city/scripts/third_party_notices.py --check          fail if it is out of date
  city/scripts/third_party_notices.py --output F       write somewhere else
  city/scripts/third_party_notices.py --web [--check]  the web build's notices

A package holds three kinds of third-party material, and each has a section:

- the Godot engine, as the export template every package is built from
  (its LICENSE.txt and COPYRIGHT.txt, pinned in city/packaging/licenses/godot/
  at the release .github/workflows/package.yml installs);
- the Rust crates linked into the city-godot extension, read from
  city/Cargo.lock with `cargo tree` and `cargo metadata` (every platform,
  normal and build dependencies), with the licence files each crate
  publishes; godot-rust (MPL-2.0) is named with where its source is, and
  the MPL-2.0 text comes from city/packaging/licenses/MPL-2.0.txt;
- the fonts the style packs bundle (city/godot/styles/*/assets/fonts/),
  with the licence file beside each (a font without one stops the script);
- the Rust standard library the extension links, and the Emscripten runtime
  of the web build, with licence files pinned in city/packaging/licenses/.

The web build (city/web, built with `npm run build`) ships other things, and
its notices say only what it ships:

- Three.js, its one run-time dependency: the version from
  city/web/package-lock.json and the licence pinned in
  city/packaging/licenses/three/ (checked against the installed package's
  when city/web/node_modules is there). Every package the lock file does not
  mark as a development dependency must be named here, or the script stops:
  Vite, Vitest, TypeScript and the rest build and test the site and are not
  in it;
- the Rust crates compiled into city_web.wasm (the city-web crate for
  wasm32-unknown-unknown, normal and build dependencies), with the Rust
  standard library it links;
- the fonts the style packs main.ts registers load for the interface (each
  style.json's ui.font_display and ui.font_body, as tools/pack_files.ts
  copies them), with the licence file beside each.

The build copies the result, with LICENSE, into dist/licenses/, where the
About screen reads both.

Needs cargo and the crates' sources (cargo fetches them if they are missing).
The output names no local path, so it is the same on every machine.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

CITY = Path(__file__).resolve().parent.parent
ROOT = CITY.parent
OUTPUT = ROOT / 'THIRD-PARTY-NOTICES.txt'
WEB = CITY / 'web'
WEB_OUTPUT = WEB / 'THIRD-PARTY-NOTICES.txt'
THREE_LICENCE = CITY / 'packaging' / 'licenses' / 'three' / 'LICENSE'
GODOT_LICENCES = CITY / 'packaging' / 'licenses' / 'godot'
RUST_LICENCES = CITY / 'packaging' / 'licenses' / 'rust'
EMSCRIPTEN_LICENCE = CITY / 'packaging' / 'licenses' / 'emscripten' / 'LICENSE'
GODOT_TAG = '4.6.3-stable'
# The emscripten Godot's web templates were built with (.github/workflows/package.yml).
EMSCRIPTEN = '4.0.20'
# The oldest Rust release the workspace builds with (city/Cargo.toml rust-version).
RUST = '1.95.0'
SOURCE = 'https://github.com/SuperJackfruitLabs/agentnagar'
HOLDER = 'Super Jackfruit Labs (OPC) Private Limited'
EXTENSION = 'city-godot'
WEB_MODULE = 'city-web'
WEB_TARGET = 'wasm32-unknown-unknown'
LICENCE_FILE = re.compile(r'^(licen[cs]e|copying|notice|unlicense|copyright)([-_.].*)?$', re.I)
RULE = '=' * 78
MIT_BODY = """Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""


def clean(text):
    """Text as it is printed: no byte-order mark, no trailing spaces, LF."""
    text = text.lstrip('﻿').replace('\r\n', '\n').replace('\r', '\n')
    return '\n'.join(line.rstrip() for line in text.split('\n')).strip('\n')


def read(path):
    return clean(path.read_text(encoding='utf-8', errors='replace'))


def heading(title):
    return [RULE, title, RULE, '']


def cargo(*args):
    return subprocess.run(['cargo', *args], cwd=CITY, check=True, capture_output=True, text=True).stdout


def shipped_crates(package=EXTENSION, target='all'):
    """(name, version) of every third-party crate in `package` (the extension,
    all platforms, unless told otherwise)."""
    tree = cargo('tree', '--locked', '-p', package, '-e', 'normal,build', '--target', target,
                 '--prefix', 'none', '-f', '{p}')
    crates = set()
    for line in tree.splitlines():
        match = re.match(r'^(\S+) v(\S+)(.*)$', line.strip())
        if match and '(/' not in match.group(3) and not re.search(r'\([A-Za-z]:', match.group(3)):
            crates.add((match.group(1), match.group(2)))
    return crates


def metadata():
    data = json.loads(cargo('metadata', '--locked', '--format-version', '1'))
    return {(p['name'], p['version']): p for p in data['packages']}


def licence_files(package):
    folder = Path(package['manifest_path']).parent
    return sorted((p for p in folder.iterdir() if p.is_file() and LICENCE_FILE.match(p.name)),
                  key=lambda p: p.name.lower())


def is_godot_rust(package):
    repo = (package.get('repository') or '').rstrip('/')
    return repo.endswith('godot-rust/gdext')


def godot_section():
    folder = GODOT_LICENCES
    lines = heading(f'1. Godot Engine {GODOT_TAG}')
    lines += [
        'Every Agentnagar package is built from the Godot Engine export template,',
        'so it contains the Godot Engine and the third-party components Godot',
        'builds into its templates. Godot is MIT-licensed; its COPYRIGHT.txt,',
        'reproduced after the licence, names each component with its licence and',
        'ends with the full text of every licence it uses (FreeType, mbed TLS,',
        'ENet, zstd, libpng, HarfBuzz, ICU and the rest).',
        '',
        f'Source: https://github.com/godotengine/godot/tree/{GODOT_TAG}',
        '',
        '-' * 78, 'Godot Engine LICENSE.txt', '-' * 78, '',
        read(folder / 'LICENSE.txt'), '',
        '-' * 78, 'Godot Engine COPYRIGHT.txt', '-' * 78, '',
        read(folder / 'COPYRIGHT.txt'), '',
    ]
    return lines


def crate_sections(crates, packages):
    godot_rust, others = [], []
    for key in sorted(crates):
        package = packages.get(key)
        if package is None:
            sys.exit(f'third_party_notices: {key[0]} {key[1]} is in the tree but not in cargo metadata')
        (godot_rust if is_godot_rust(package) else others).append(package)

    lines = heading('2. godot-rust (gdext)')
    lines += [
        'The city-godot extension is built with godot-rust, used unmodified from',
        'crates.io. These crates are licensed under the Mozilla Public License 2.0',
        '(text below). Their source code is available from crates.io, at the',
        'versions listed, and from https://github.com/godot-rust/gdext.',
        '',
    ]
    for package in godot_rust:
        lines.append(f'  {package["name"]} {package["version"]}  ({package["license"]})'
                     f'  https://crates.io/crates/{package["name"]}/{package["version"]}')
    lines += ['', '-' * 78, 'Mozilla Public License Version 2.0', '-' * 78, '', read(GODOT_LICENCES.parent / 'MPL-2.0.txt'), '']

    lines += heading('3. Rust crates in the city-godot extension')
    lines += rust_std('The extension')
    lines += [
        'The extension library (libcity_godot / city_godot) is built from these',
        'crates, unmodified from crates.io: linked into it, or run while it is',
        'compiled (macros and build scripts). Where a crate offers a choice of',
        'licences ("A OR B"), every licence file it publishes is reproduced.',
        '',
    ]
    lines += crate_licences(others, '3')
    return lines


def rust_std(what):
    """The Rust standard library's notice, for `what` links it."""
    return [
        f'{what} also statically links the Rust standard library (std,',
        'core, alloc and the crates they build on) of the Rust release it is',
        f'compiled with ({RUST} or later): Copyright The Rust Project Contributors,',
        'licensed MIT OR Apache-2.0. Its licence files follow; its COPYRIGHT file',
        f'lists the components: https://github.com/rust-lang/rust/blob/{RUST}/COPYRIGHT',
        '',
        '-' * 78, f'Rust standard library {RUST}: LICENSE-MIT', '-' * 78, '',
        read(RUST_LICENCES / 'LICENSE-MIT'), '',
        '-' * 78, f'Rust standard library {RUST}: LICENSE-APACHE', '-' * 78, '',
        read(RUST_LICENCES / 'LICENSE-APACHE'), '',
    ]


def crate_licences(others, section):
    """Each crate of `others` named, then every licence text they publish,
    numbered under `section`."""
    lines = []
    for package in others:
        authors = ', '.join(re.sub(r'\s*<[^>]*>', '', a) for a in package.get('authors') or []) or 'its authors'
        lines.append(f'  {package["name"]} {package["version"]}  ({package["license"]})')
        lines.append(f'    by {authors}')
        if package.get('repository'):
            lines.append(f'    {package["repository"]}')
    lines.append('')

    # Identical licence texts are printed once, naming every crate they cover.
    texts, order = {}, []
    for package in others:
        label = f'{package["name"]} {package["version"]}'
        files = licence_files(package)
        if files:
            found = [(f.name, read(f)) for f in files]
        elif 'MIT' in (package.get('license') or ''):
            authors = ', '.join(re.sub(r'\s*<[^>]*>', '', a) for a in package.get('authors') or []) or 'its authors'
            found = [('MIT (the crate publishes no licence file; the standard text with its authors)',
                      f'MIT License\n\nCopyright (c) {authors}\n\n{MIT_BODY}')]
        else:
            sys.exit(f'third_party_notices: {label} ({package.get("license")}) publishes no licence file')
        for name, text in found:
            digest = hashlib.sha256(text.encode()).hexdigest()
            if digest not in texts:
                texts[digest] = {'text': text, 'uses': []}
                order.append(digest)
            texts[digest]['uses'].append(f'{label} ({name})')
    for number, digest in enumerate(order, 1):
        entry = texts[digest]
        lines += ['-' * 78, f'{section}.{number}. Applies to:']
        lines += [f'  {use}' for use in entry['uses']]
        lines += ['-' * 78, '', entry['text'], '']
    return lines


def font_section():
    lines = heading('4. Fonts')
    lines += [
        'The style packs bundle these fonts. Each is used under the licence',
        'reproduced with it, which also travels beside the font inside every',
        'package. The fonts are not sold on their own.',
        '',
    ]
    fonts_dirs = sorted((CITY / 'godot' / 'styles').glob('*/assets/fonts'))
    # Every bundled font file must have its licence beside it, or it would be
    # missed here silently.
    for font in sorted(f for d in fonts_dirs for pattern in ('*.ttf', '*.otf', '*.woff', '*.woff2')
                       for f in d.glob(pattern)):
        family = font.name.split('-')[0]
        if not (font.parent / f'{family}-OFL.txt').exists():
            sys.exit(f'third_party_notices: {font.relative_to(CITY)} has no {family}-OFL.txt beside it; '
                     'add its licence (and extend this script if it is not the OFL)')
    for licence in sorted(f for d in fonts_dirs for f in d.glob('*-OFL.txt')):
        family = licence.name[:-len('-OFL.txt')]
        fonts = sorted(p.name for p in licence.parent.iterdir()
                       if p.name.startswith(f'{family}-') and p.suffix in ('.ttf', '.otf', '.woff', '.woff2'))
        lines += ofl_block(licence, fonts)
    return lines


def ofl_block(licence, fonts):
    """One font family's heading and its OFL text."""
    family = licence.name[:-len('-OFL.txt')]
    pack = licence.parent.parent.parent.name
    return ['-' * 78, f'{family}: {", ".join(fonts)} (style pack {pack})',
            'SIL Open Font License 1.1', '-' * 78, '', read(licence), '']


def platform_section():
    lines = heading('5. Platform components')
    lines += [
        'Some packages also contain parts of the platform Godot exports to:',
        '',
        '- Android: the Godot Android library (MIT, section 1) and the AndroidX',
        '  and other Android support libraries Godot depends on, under the Apache',
        '  License 2.0 (text in section 3).',
        f'- Web: the Emscripten {EMSCRIPTEN} runtime that Godot\'s web template and',
        '  the extension are built with, under the MIT licence and the University',
        '  of Illinois/NCSA Open Source License; its licence file follows.',
        '',
        '-' * 78, f'Emscripten {EMSCRIPTEN} LICENSE', '-' * 78, '',
        read(EMSCRIPTEN_LICENCE), '',
        'Material in the Agentnagar repository that no package contains (the',
        'style-study web fonts, the vendored three.js used by the documentation',
        'pages) keeps its licence file beside it in the repository; see COPYING.md.',
        '',
    ]
    return lines


def render():
    crates = shipped_crates()
    packages = metadata()
    lines = [
        'Agentnagar: third-party notices',
        '',
        'Generated by city/scripts/third_party_notices.py; do not edit by hand.',
        '',
        f'Agentnagar is Copyright {HOLDER} and contributors. It is free',
        'software: you can redistribute it and/or modify it under the terms of the',
        'GNU Affero General Public License, version 3 only (LICENSE.txt in a',
        'package, LICENSE in the source). It comes',
        'with NO WARRANTY. Its source code is at',
        f'{SOURCE}',
        '',
        'Agentnagar packages also contain the third-party software and fonts',
        'below, each under its own licence:',
        '',
        f'  1. Godot Engine {GODOT_TAG}',
        '  2. godot-rust (gdext)',
        '  3. Rust crates in the city-godot extension',
        '  4. Fonts',
        '  5. Platform components',
        '',
    ]
    lines += godot_section()
    lines += crate_sections(crates, packages)
    lines += font_section()
    lines += platform_section()
    return '\n'.join(lines).rstrip('\n') + '\n'


# ---- The web build ----

def web_packs():
    """The style packs main.ts registers, in its order: the packs the web build ships."""
    main_ts = (WEB / 'src' / 'main.ts').read_text(encoding='utf-8')
    packs = re.findall(r'registerLoader\("([a-z_]+)"', main_ts)
    if not packs:
        sys.exit('third_party_notices: main.ts registers no style pack (registerLoader); has it changed?')
    return packs


def web_fonts():
    """{licence file: [font files]} for every font the web build's style packs load."""
    styles = CITY / 'godot' / 'styles'
    found = {}
    for pack in web_packs():
        style = json.loads((styles / pack / 'style.json').read_text(encoding='utf-8'))
        for key in ('font_display', 'font_body'):
            res = (style.get('ui') or {}).get(key)
            if not isinstance(res, str) or not res.startswith('res://styles/'):
                continue
            path = styles / res[len('res://styles/'):]
            if path.suffix == '.tres':
                named = re.search(r'path="res://styles/([^"]+\.(?:ttf|otf))"', path.read_text(encoding='utf-8'))
                if named is None:
                    continue
                path = styles / named.group(1)
            if not path.exists():
                continue
            family = path.name.split('-')[0]
            licence = path.parent / f'{family}-OFL.txt'
            if not licence.exists():
                sys.exit(f'third_party_notices: {path.relative_to(CITY)} has no {family}-OFL.txt beside it; '
                         'add its licence (and extend this script if it is not the OFL)')
            found.setdefault(licence, set()).add(path.name)
    return {licence: sorted(fonts) for licence, fonts in sorted(found.items())}


def web_runtime():
    """(name, version, licence) of each package the web build ships, from its lock file."""
    lock = json.loads((WEB / 'package-lock.json').read_text(encoding='utf-8'))
    shipped = []
    for path, entry in sorted(lock.get('packages', {}).items()):
        if path == '' or entry.get('dev'):
            continue
        shipped.append((path.split('node_modules/')[-1], entry.get('version', ''), entry.get('license', '')))
    return shipped


def three_section():
    shipped = web_runtime()
    others = [name for name, _, _ in shipped if name != 'three']
    if others:
        sys.exit(f'third_party_notices: the web build ships {", ".join(others)}, which these notices do not '
                 'cover; extend the script (only three is a run-time dependency today)')
    three = [entry for entry in shipped if entry[0] == 'three']
    if not three:
        sys.exit('third_party_notices: three is not a run-time dependency in city/web/package-lock.json')
    _, version, licence = three[0]
    pinned = read(THREE_LICENCE)
    installed = WEB / 'node_modules' / 'three' / 'LICENSE'
    if installed.exists() and read(installed) != pinned:
        sys.exit(f'third_party_notices: {THREE_LICENCE.relative_to(CITY)} differs from the installed three\'s '
                 'LICENSE; copy the new one over it')
    lines = heading(f'1. Three.js {version}')
    lines += [
        'The client draws the city with Three.js, used unmodified from npm and',
        'bundled into the site\'s script files. It is the only third-party',
        'JavaScript the build carries: the tools that build and test the site',
        '(Vite, Vitest, TypeScript and their dependencies) are not in it.',
        '',
        f'  three {version}  ({licence})  https://www.npmjs.com/package/three/v/{version}',
        f'    https://github.com/mrdoob/three.js/tree/r{version.split(".")[1]}',
        '',
        '-' * 78, f'Three.js {version}: LICENSE', '-' * 78, '',
        pinned, '',
    ]
    return lines


def web_crate_section():
    crates = shipped_crates(WEB_MODULE, WEB_TARGET)
    packages = metadata()
    others = []
    for key in sorted(crates):
        package = packages.get(key)
        if package is None:
            sys.exit(f'third_party_notices: {key[0]} {key[1]} is in the tree but not in cargo metadata')
        others.append(package)
    lines = heading('2. Rust crates in the city-web module')
    lines += [
        'The city runs in the page as a WebAssembly module, city_web.wasm, built',
        f'from the city-web crate for {WEB_TARGET}. It has no JavaScript glue and',
        'imports nothing from the page.',
        '',
    ]
    lines += rust_std('The module')
    lines += [
        'The module is built from these crates, unmodified from crates.io:',
        'linked into it, or run while it is compiled (macros and build',
        'scripts). Where a crate offers a choice of licences ("A OR B"), every',
        'licence file it publishes is reproduced.',
        '',
    ]
    lines += crate_licences(others, '2')
    return lines


def web_font_section():
    lines = heading('3. Fonts')
    lines += [
        'The style packs load these fonts for the interface. Each is used under',
        'the licence reproduced with it, which the site also carries beside the',
        'font. The fonts are not sold on their own.',
        '',
    ]
    for licence, fonts in web_fonts().items():
        lines += ofl_block(licence, fonts)
    return lines


def render_web():
    three_version = next(v for name, v, _ in web_runtime() if name == 'three') if web_runtime() else ''
    lines = [
        'Agentnagar for the browser: third-party notices',
        '',
        'Generated by city/scripts/third_party_notices.py --web; do not edit by hand.',
        '',
        f'Agentnagar is Copyright {HOLDER} and contributors. It is free',
        'software: you can redistribute it and/or modify it under the terms of the',
        'GNU Affero General Public License, version 3 only (licenses/LICENSE.txt',
        'beside the page, LICENSE in the source). Its models, textures and other',
        'art are under Creative Commons Attribution-ShareAlike 4.0 (COPYING.md in',
        'the source). It comes with NO WARRANTY. Its source code is at',
        f'{SOURCE}',
        '',
        'The web build also contains the third-party software and fonts below,',
        'each under its own licence:',
        '',
        f'  1. Three.js {three_version}',
        '  2. Rust crates in the city-web module',
        '  3. Fonts',
        '',
    ]
    lines += three_section()
    lines += web_crate_section()
    lines += web_font_section()
    return '\n'.join(lines).rstrip('\n') + '\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--check', action='store_true', help='fail if the file is not what would be written')
    parser.add_argument('--output', type=Path, default=None, help='the file to write or check')
    parser.add_argument('--web', action='store_true', help="the web build's notices (city/web/THIRD-PARTY-NOTICES.txt)")
    args = parser.parse_args(argv)
    if args.output is None:
        args.output = WEB_OUTPUT if args.web else OUTPUT
    text = render_web() if args.web else render()
    if args.check:
        current = args.output.read_text(encoding='utf-8') if args.output.exists() else ''
        if current != text:
            again = 'city/scripts/third_party_notices.py' + (' --web' if args.web else '')
            print(f'third_party_notices: {args.output.name} is out of date; run {again}', file=sys.stderr)
            return 1
        print(f'third_party_notices: {args.output.name} is current')
        return 0
    args.output.write_text(text, encoding='utf-8')
    print(f'third_party_notices: wrote {args.output} ({len(text.encode()) // 1024} KiB)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
