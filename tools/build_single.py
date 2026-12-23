#!/usr/bin/env python3
"""Build the single-file version of Void Trader.

Inlines style.css, every <script src> listed in index.html and every image that data/game.js refers to
(as base64 data URIs), producing one self-contained HTML file. That file is what the Android app ships
as assets/index.html and what the GitHub release offers for offline play.

Usage:
    python3 tools/build_single.py [APP_DIR] [OUT_FILE]

APP_DIR defaults to the repository root and OUT_FILE to build/void-trader.html. Only the standard library
is needed. Prints the number of images embedded and the output size.
"""
import base64
import json
import os
import re
import sys

MIME = {'.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'}

# Walks GAME_DATA after load and swaps every image path for its data URI from VT_IMG.
SWAP = ('(function(){var T=window.VT_IMG;function w(o){for(var k in o){var v=o[k];'
        'if(typeof v==="string"){if(T[v])o[k]=T[v];}else if(v&&typeof v==="object")w(v);}}'
        'w(window.GAME_DATA);})();\n')


def read(path):
    """Return a text file's contents (UTF-8)."""
    with open(path, encoding='utf-8') as f:
        return f.read()


def embed_images(app, js):
    """Append window.VT_IMG (path -> data URI) for every img/... path in the data script, plus SWAP."""
    paths = sorted(set(re.findall(r'"(img/[^"]+\.(?:webp|png|jpe?g))"', js)))
    table = {}
    for p in paths:
        full = os.path.join(app, p)
        if not os.path.exists(full):
            print('missing image:', p, file=sys.stderr)
            continue
        with open(full, 'rb') as f:
            b64 = base64.b64encode(f.read()).decode('ascii')
        table[p] = 'data:%s;base64,%s' % (MIME[os.path.splitext(p)[1].lower()], b64)
    return js.rstrip() + '\n\nwindow.VT_IMG=' + json.dumps(table, separators=(',', ':')) + ';\n' + SWAP, len(table)


def build(app, out):
    """Write the single-file build of the game in APP to OUT."""
    html = read(os.path.join(app, 'index.html'))
    css = read(os.path.join(app, 'style.css'))
    html = html.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + css + '</style>', 1)
    count = 0

    def script(m):
        nonlocal count
        js = read(os.path.join(app, m.group(1)))
        if m.group(1) == 'data/game.js':
            js, count = embed_images(app, js)
        return '<script>\n' + js.replace('</script', '<\\/script') + '\n</script>'

    html = re.sub(r'<script src="([^"]+)"></script>', script, html)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        f.write(html)
    print('images', count, 'size MB', round(os.path.getsize(out) / 1e6, 2))


if __name__ == '__main__':
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..'))
    build(root, sys.argv[2] if len(sys.argv) > 2 else os.path.join(root, 'build', 'void-trader.html'))
