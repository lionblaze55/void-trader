# Void Trader

Void Trader is a free, open-source space trading game in the spirit of Elite. Buy low, jump, sell
high, take contracts, dodge pirates or become one, and grow a small hauler into a fleet. It plays
turn by turn on a grid, across more than three hundred systems taken from
[Endless Sky](https://github.com/endless-sky/endless-sky).

It runs in any browser from a single HTML file, and as an Android app.

**[Play in your browser](https://lionblaze55.github.io/void-trader/play/)** ·
**[Download](https://github.com/lionblaze55/void-trader/releases/latest)** ·
**[Website](https://lionblaze55.github.io/void-trader/)** ·
**[Wiki](https://lionblaze55.github.io/void-trader/wiki/)** ·
[Changelog](CHANGELOG.md)

## Screenshots

<p>
  <img src="site/assets/shots/desk-system.webp" width="720" alt="The local system view around Sol">
</p>
<p>
  <img src="site/assets/shots/phone-system.webp" width="200" alt="Flying in Sol on a phone">
  <img src="site/assets/shots/phone-bar.webp" width="200" alt="Contracts at the bar">
  <img src="site/assets/shots/phone-battle.webp" width="200" alt="A battle against a pirate">
</p>

## Features

- **Trading:** ten commodities whose prices move with supply, your own trades and your standing.
  The galaxy map remembers what things cost where.
- **Contracts:** cargo runs, passengers, surveys and bounties from the patrons at each bar, with
  an honest estimate of whether you can make the deadline.
- **Tactical battles:** range bands, aimed shots at hull, weapons, engines or crew, ion weapons,
  ramming, boarding, paying off pirates or talking them down.
- **Ship and crew:** a deck plan to man, power and repair; crew with wages, morale and the odd
  mutiny.
- **Standing:** fourteen factions with friends and enemies, and rewards for rising through their
  ranks: money, faction ships, unique weapons.
- **The underworld:** smuggling runs and heists for fixers at black markets, if customs doesn't
  catch you.
- **Exploration:** derelicts to board room by room, survey sites, anomalies, and stashes to bury.
- **Learn by doing:** a hands-on tutorial plays through your first trade run with you, and short
  tips explain pirates, contracts and customs the first time you meet them.
- **Plays anywhere:** one HTML file, no server, works offline. The Android app updates itself
  from GitHub.

## Install

- **Browser:** open [the web version](https://lionblaze55.github.io/void-trader/play/). It's always
  the newest release.
- **Android:** download `void-trader-<version>.apk` from the
  [latest release](https://github.com/lionblaze55/void-trader/releases/latest) on your phone and
  open it. Android 5.0 or newer. Updates install from Settings › Updates and keep your save.
- **Offline:** download `void-trader-<version>.html` from the same release and open it in any
  browser, or clone this repository and open `index.html`.

Careers move between them with Export save and Import save in Settings.

Upgrading the Android app from 1.11.4: that version was signed with a different key, so export
your save, uninstall it, install the new APK and import the save. Later updates install normally.

## Documentation

The [wiki](https://lionblaze55.github.io/void-trader/wiki/) (the files in [docs/](docs/)) covers
playing, saves and updates, modding the data, how the code is put together, and building and
releasing. Every function and table in the code has a doc comment, and `game.js` starts with a map
of its sections.

## Building

There's nothing to build to play: open `index.html`. To make the single-file version:

```
python3 tools/build_single.py . build/void-trader.html
```

The Android APK is built with apktool and uber-apk-signer, no Android SDK needed. See
[Building and releasing](docs/Building-and-releasing.md).

## Support

Void Trader is free. If you enjoy it, you can support it on
[Ko-fi](https://ko-fi.com/lionblaze55). Bugs and ideas go in
[issues](https://github.com/lionblaze55/void-trader/issues).

## Credits and license

The code is [GPL-3.0-or-later](LICENSE). The galaxy, ships, outfits, art and sound effects come from
[Endless Sky](https://github.com/endless-sky/endless-sky) and the commodity descriptions from
[Naev](https://github.com/naev/naev). Most of the art is CC-BY-SA 4.0 and the planet photos carry a
mix of free licenses; [CREDITS.md](CREDITS.md) explains, and [ASSET-CREDITS.csv](ASSET-CREDITS.csv)
lists every image with its source, author and license.

Void Trader isn't affiliated with Elite, Frontier Developments, Endless Sky or Naev.
