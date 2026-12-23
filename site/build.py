#!/usr/bin/env python3
"""
Builds the Void Trader website into _site/.

    pip install markdown
    python site/build.py            # writes _site/
    python -m http.server -d _site  # preview at http://localhost:8000

Pages:
  index.html        landing page (site/pages/index.html)
  download.html     latest release + every release, from the GitHub API
  changelog.html    CHANGELOG.md
  privacy.html      site/pages/privacy.md
  wiki/*.html       every file in docs/ (Home.md becomes wiki/index.html)
  play/index.html   the game itself, as the single-file build (tools/build_single.py)

The hero's galaxy chart reads assets/chart.json, made by tools/make_chart.js from the game data.

Release data comes from the GitHub API at build time. Set GITHUB_TOKEN to avoid the
anonymous rate limit (the workflow does this). If the API can't be reached, the pages still
build and just link to the GitHub releases page.
"""
import html
import json
import os
import re
import shutil
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
OUT = ROOT / "_site"
REPO = os.environ.get("GITHUB_REPOSITORY", "lionblaze55/void-trader")
REPO_URL = f"https://github.com/{REPO}"

# Wiki pages in sidebar order: file name (in docs/) and the title shown in the sidebar.
WIKI = [
    ("Home", "Overview"),
    ("Getting-started", "Getting started"),
    ("How-to-play", "How to play"),
    ("Saves-and-updates", "Saves and updates"),
    ("Modding-and-data", "Modding and data"),
    ("Architecture", "Architecture"),
    ("Building-and-releasing", "Building and releasing"),
]


# ---------------------------------------------------------------------------------------------
# Releases

def fetch_releases():
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases?per_page=50",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "void-trader-site"})
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.load(r)
    except Exception as e:  # offline, rate limited, no releases yet
        print(f"note: couldn't load releases ({e}); building without them", file=sys.stderr)
        return []
    out = []
    for rel in data:
        if rel.get("draft"):
            continue
        apk = next((a for a in rel.get("assets", []) if a["name"].endswith(".apk")), None)
        page_file = next((a for a in rel.get("assets", []) if a["name"].endswith(".html")), None)
        out.append({
            "tag": rel["tag_name"],
            "version": rel["tag_name"].lstrip("v"),
            "name": rel.get("name") or rel["tag_name"],
            "date": datetime.strptime(rel["published_at"], "%Y-%m-%dT%H:%M:%SZ"),
            "body": rel.get("body") or "",
            "url": rel["html_url"],
            "prerelease": rel.get("prerelease", False),
            "apk": apk["browser_download_url"] if apk else None,
            "apk_name": apk["name"] if apk else None,
            "size": apk["size"] if apk else 0,
            "html": page_file["browser_download_url"] if page_file else None,
            "html_size": page_file["size"] if page_file else 0,
        })
    return out


def mb(n):
    return f"{n / 1_048_576:.1f} MB"


def nice_date(d):
    return f"{d:%B} {d.day}, {d.year}"


# ---------------------------------------------------------------------------------------------
# Markdown

MD_EXT = ["tables", "fenced_code", "toc", "sane_lists", "attr_list"]


def md(text):
    return markdown.markdown(text, extensions=MD_EXT, extension_configs={"toc": {"permalink": "#"}})


def fix_links(page_html, in_wiki):
    """Points .md links at the generated pages, and source paths at the GitHub repo."""
    names = {name for name, _ in WIKI}

    def repl(m):
        href = m.group(1)
        if re.match(r"^[a-z]+:|^#", href):
            return m.group(0)
        path, _, anchor = href.partition("#")
        anchor = f"#{anchor}" if anchor else ""
        stem = Path(path).stem
        if path.endswith(".md") and stem in names:
            target = ("" if in_wiki else "wiki/") + ("index" if stem == "Home" else stem) + ".html"
            return f'href="{target}{anchor}"'
        if path.endswith("CHANGELOG.md"):
            return f'href="{"../" if in_wiki else ""}changelog.html{anchor}"'
        # Anything else is a file in the repo. Wiki links are relative to docs/.
        import posixpath
        clean = posixpath.normpath(posixpath.join("docs", path)) if in_wiki else posixpath.normpath(path)
        kind = "tree" if clean.endswith("/") or "." not in posixpath.basename(clean) else "blob"
        return f'href="{REPO_URL}/{kind}/main/{clean}{anchor}"'

    page_html = re.sub(r'href="([^"]+)"', repl, page_html)
    # Images in docs/ point at ../site/assets/ (so they show on GitHub too); on the site that's assets/.
    return page_html.replace('src="../site/assets/', f'src="{"../" if in_wiki else ""}assets/')


def first_heading(text, fallback):
    m = re.search(r"^#\s+(.+)$", text, re.M)
    return m.group(1).strip() if m else fallback


def strip_first_heading(text):
    return re.sub(r"^#\s+.+\n", "", text, count=1)


# ---------------------------------------------------------------------------------------------
# Template

TEMPLATE = (SITE / "template.html").read_text()


def page(out_rel, title, body, active="", description="", extra_head=""):
    depth = out_rel.count("/")
    base = "../" * depth
    doc = (TEMPLATE
           .replace("{{body}}", body)
           .replace("{{title}}", html.escape(title))
           .replace("{{description}}", html.escape(description or "A free, open-source space trading game in the spirit of Elite, built from Endless Sky. Play in your browser or on Android."))
           .replace("{{base}}", base)
           .replace("{{repo}}", REPO_URL)
           .replace("{{extra_head}}", extra_head)
           .replace("{{year}}", str(datetime.now().year)))
    for key in ["home", "play", "wiki", "download", "changelog"]:
        doc = doc.replace("{{active_" + key + "}}", ' aria-current="page"' if key == active else "")
    target = OUT / out_rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(doc)


# ---------------------------------------------------------------------------------------------
# Pages

def build_index(releases):
    latest = next((r for r in releases if not r["prerelease"]), None)
    body = (SITE / "pages" / "index.html").read_text()
    apk = latest["apk"] if latest and latest["apk"] else f"{REPO_URL}/releases/latest"
    single = latest["html"] if latest and latest["html"] else f"{REPO_URL}/releases/latest"
    version = latest["version"] if latest else ""
    meta = (f'Version <span data-latest-version>{html.escape(version)}</span>, released {nice_date(latest["date"])}. '
            if latest else "")
    body = (body.replace("{{apk}}", apk).replace("{{single}}", single)
            .replace("{{release_meta}}", meta).replace("{{repo}}", REPO_URL))
    page("index.html", "Void Trader, a space trading game", body, "home")


def build_download(releases):
    latest = next((r for r in releases if not r["prerelease"]), None)
    parts = ['<section class="wrap narrow prose-page">', "<h1>Download</h1>"]
    if latest:
        parts.append(f'''
<div class="release-card latest">
  <div class="release-head">
    <div>
      <p class="eyebrow">Latest version</p>
      <h2>Void Trader {html.escape(latest["version"])}</h2>
      <p class="muted">Released {nice_date(latest["date"])}</p>
    </div>
    <div class="cta">
      {f'<a class="btn primary" href="{latest["apk"]}">Android APK, {mb(latest["size"])}</a>' if latest["apk"] else ""}
      {f'<a class="btn" href="{latest["html"]}">Single HTML file, {mb(latest["html_size"])}</a>' if latest["html"] else ""}
    </div>
  </div>
  <div class="prose">{md(latest["body"])}</div>
</div>''')
    else:
        parts.append(f'<p>Releases are published on <a href="{REPO_URL}/releases">GitHub</a>.</p>')

    parts.append('''
<h2>Installing</h2>
<p><strong>Android:</strong> download the APK on your phone and open it. Android asks once whether
your browser may install apps. After that, the game updates itself from Settings, keeping your save.
Needs Android 5.0 or newer.</p>
<p><strong>Any computer:</strong> download the HTML file and open it in a browser. It works offline.
Or skip the download and <a href="play/">play in your browser</a>.</p>
<p class="muted">Coming from 1.11.4 on Android? Export your save first, uninstall, then install this
and import the save. Details in <a href="wiki/Saves-and-updates.html">Saves and updates</a>.</p>''')

    older = [r for r in releases if r is not latest]
    if older:
        parts.append("<h2>Earlier versions</h2>")
        for r in older:
            parts.append(f'''
<details class="release-card">
  <summary><span><strong>{html.escape(r["version"])}</strong>{" · pre-release" if r["prerelease"] else ""}</span>
    <span class="muted">{nice_date(r["date"])}</span></summary>
  <div class="prose">{md(r["body"])}</div>
  {f'<p><a href="{r["apk"]}">{html.escape(r["apk_name"])}</a> ({mb(r["size"])})</p>' if r["apk"] else ""}
</details>''')
    parts.append(f'<p class="muted small">Every release and its checksum is on <a href="{REPO_URL}/releases">GitHub</a>.</p>')
    parts.append("</section>")
    page("download.html", "Download Void Trader", "\n".join(parts), "download")


def build_changelog():
    text = (ROOT / "CHANGELOG.md").read_text()
    body = f'<section class="wrap narrow prose-page"><div class="prose">{fix_links(md(text), False)}</div></section>'
    page("changelog.html", "Void Trader changelog", body, "changelog")


def build_privacy():
    text = (SITE / "pages" / "privacy.md").read_text()
    body = f'<section class="wrap narrow prose-page"><div class="prose">{md(text)}</div></section>'
    page("privacy.html", "Void Trader privacy", body)


def build_wiki():
    nav = []
    for name, label in WIKI:
        href = "index.html" if name == "Home" else f"{name}.html"
        nav.append((name, f'<a href="{href}"{{cur_{name}}}>{html.escape(label)}</a>'))
    for name, label in WIKI:
        src = ROOT / "docs" / f"{name}.md"
        if not src.exists():
            continue
        text = src.read_text()
        title = first_heading(text, label)
        content = fix_links(md(text), True)
        side = "\n".join(link.replace("{cur_" + n + "}", ' aria-current="page"' if n == name else "") for n, link in nav)
        edit = f'{REPO_URL}/edit/main/docs/{name}.md'
        body = f'''
<div class="wrap wiki">
  <nav class="wiki-nav" aria-label="Wiki pages">
    <p class="eyebrow">Wiki</p>
    {side}
  </nav>
  <article class="prose">
    {content}
    <p class="edit"><a href="{edit}">Edit this page on GitHub</a></p>
  </article>
</div>'''
        out = "wiki/index.html" if name == "Home" else f"wiki/{name}.html"
        page(out, f"{title}, Void Trader wiki", body, "wiki")


def build_play():
    """The game itself at play/, built with tools/build_single.py (it saves in the visitor's browser)."""
    sys.path.insert(0, str(ROOT / "tools"))
    import build_single
    build_single.build(str(ROOT), str(OUT / "play" / "index.html"))


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    shutil.copytree(SITE / "assets", OUT / "assets")
    (OUT / ".nojekyll").write_text("")
    releases = fetch_releases()
    build_index(releases)
    build_download(releases)
    build_changelog()
    build_privacy()
    build_wiki()
    build_play()
    print(f"built {sum(1 for _ in OUT.rglob('*.html'))} pages into {OUT}")


if __name__ == "__main__":
    main()
