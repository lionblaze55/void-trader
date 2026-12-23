# Building and releasing

## Playing from the source

Open `index.html` in a browser. There is nothing to build.

## The single-file build

```
python3 tools/build_single.py . build/void-trader.html
```

This inlines the stylesheet, every script and every image into one HTML file (about 5.5 MB). It
needs only Python 3. The website, the Android app and the release download all use this file.

## The Android APK

You need Java 11 or newer, [apktool](https://github.com/iBotPeaches/Apktool/releases) 2.10+ and
[uber-apk-signer](https://github.com/patrickfav/uber-apk-signer/releases) 1.3+. No Android SDK.

```
APKTOOL=apktool.jar SIGNER=uber-apk-signer.jar \
KEYSTORE=void-trader-release.keystore KS_PASS=... \
./android/build.sh
```

The output goes to `build/`: `void-trader-<version>.apk` and `void-trader-<version>.html`.
Without `KEYSTORE` the APK is signed with a debug key, which is fine for testing but can't update
the released app.

The release key isn't in the repository. Keep it safe: Android only installs an update over the
app if both are signed with the same key.

## Making a release

1. Bump the version in two places: `VT_VERSION` near the top of `game.js`, and `versionName` (and
   `versionCode`) in `android/apktool.yml`. `build.sh` refuses to build if they differ.
2. Add a `## <version>` section to the top of `CHANGELOG.md`. It becomes the release notes and is
   what players see in the in-game updater.
3. Commit and push to `main`.
4. Run `tools/drop-release.sh` with the build variables above. It builds the signed APK and the
   HTML and force-pushes them to the `apk-drop` branch.
5. The **Publish APK** workflow on that branch tags `v<version>`, creates the GitHub release with
   both files and the changelog section, then rebuilds the website.

A version that already has a release is skipped, so running it twice does no harm.

## The website

`site/build.py` builds the site into `_site/`: the landing page, download page, changelog,
privacy page, the wiki from `docs/`, and the playable game at `play/`. The **Website** workflow
runs it on every push to `main` that touches the site, the docs, the game or the changelog, and
publishes `_site/` to the `gh-pages` branch, which GitHub Pages serves at
https://lionblaze55.github.io/void-trader/.

To preview locally:

```
pip install markdown
python3 site/build.py
python3 -m http.server -d _site
```
