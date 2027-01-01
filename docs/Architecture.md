# Architecture

Void Trader is plain HTML, CSS and JavaScript with no framework, no dependencies and no build
step. Open `index.html` from disk and it runs.

## Files

```
index.html        page skeleton; game.js fills the empty containers by id
style.css         all styling; the phone layout is switched on with body.mob
game.js           the game: one async function, about 12,000 lines in 18 numbered sections
audio.js          sound effects and the generated music (window.VTAudio)
data/content.js   hand-written content tables (window.CONTENT, called C in game.js)
data/game.js      world data from Endless Sky and Naev (window.GAME_DATA)
data/sfx.js       embedded sound clips (window.SFX_DATA)
data/music.js     optional music files (window.MUSIC_TRACKS)
img/              ship, sprite and landscape images (WebP)
android/          the Android app: a WebView wrapper written in smali
tools/            build_single.py, release scripts
site/             the website builder; docs/ is the wiki it publishes
```

The scripts load in that order from the bottom of `index.html`, each setting one global.

## How the game runs

- **State.** Everything that persists lives in one object, `S` (section 4). It is saved to
  localStorage after each action. `newState()` gives the defaults and `sanitizeSave()` checks
  every field of a loaded or imported save, so a new field needs both.
- **Turns.** Moving on the grid calls `tick()`, which advances time, moves NPC ships, and rolls for
  encounters, customs checks and deliveries. `advance()` and `passTime()` cover longer waits.
- **Views.** `renderAll()` redraws from `S`: the stats bar, the side panel (`renderPanel()` picks the
  tab), the action bar, the galaxy map and the system grid (both canvas). Panels are built as HTML
  strings by functions named `somethingHTML()`.
- **Input.** Buttons carry `data-act="name"` plus `data-*` arguments. One delegated click handler
  (section 17) switches on `data-act`. To add a button, emit it with `abtn()` and add a `case`.
- **Encounters.** Fights, hails, customs, heists, boardings and brawls set the global `enc` and are
  drawn by `renderModal()` until `endEncounter()`.
- **Animation.** The Animation subsection of section 16 draws motion on top of the same state:
  `drawGrid()` asks `vpos()` where to draw each ship this frame (gliding between cells), and
  `animFrame()` keeps redrawing while something moves, plus a 30 fps ambient loop on full motion.
  Ion trails, hyperspace and ping effects (`animFx()`), patrol bolts and the galaxy-map jump glide
  live there too, as do the small UI touches (`slideBars()`, `countCredits()`, `panelIn()`,
  `battleFx()`). None of it changes game state. The level (full, reduced, off) is stored per device
  under `voidtrader.anim` and set on `body` as `anim-full` and so on, which the Motion section at
  the end of `style.css` keys off.
- **Tutorial.** The "Tutorial and tips" subsection of section 15 holds the steps (`TUT`) and the
  first-time lessons (`LESSONS`). Each step names a target to spotlight and a `done()` check on game
  state; `coachTick()` runs every 200 ms, advances finished steps and draws the card. Progress is in
  `S.tut`. `tutCalm()` keeps pirates and ambushes away until the tutorial's cargo is sold. To add a
  lesson, give it a `when()` and its steps; it shows once per career.
- **Tests.** `window.__vtDebug()` exposes internals for browser tests (Playwright).

Every top-level function and table in `game.js` has a doc comment, and the sections are listed in
the header comment at the top of the file. Search for `// 9. ` to jump to section 9, or
`// ---------- ` for subsections.

## The Android app

`android/` holds the source of the Android wrapper, small enough to write directly in smali (the
assembly language of Android's Dalvik bytecode), which keeps the build free of the Android SDK and
Gradle. apktool assembles it.

| Class | Job |
| --- | --- |
| `MainActivity` | The full-screen WebView that loads `assets/index.html` (the single-file build). Saves on pause, routes Back to the page. |
| `VTBridge` | `window.VTAndroid` in the page: `share` (save export), `openUrl`, and the updater's `download`, `progress` and `install`. |
| `VTChrome` | The system file picker for Import save. |
| `VTClient` | Opens web links in the phone's browser. |
| `VTBack` | Decides whether Back closed a dialog or should send the app to the background. |
| `VTFiles` | A private content provider that hands a downloaded update to the package installer. |

The page talks to the app only through `window.VTAndroid`, and every call is guarded, so the same
`game.js` runs unchanged in a browser.

## The updater

The Updates box in Settings (section 15, "Updates") asks the GitHub API for the latest release,
compares its tag with `VT_VERSION` and shows the release notes. In the app, `VTBridge.download`
queues the release APK with Android's DownloadManager into the app's own Download folder,
`updPoll()` follows its progress, and `VTBridge.install` opens the package installer on a
`content://` URI served by `VTFiles`.
