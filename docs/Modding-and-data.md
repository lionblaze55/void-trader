# Modding and data

Everything is plain JavaScript loaded by `index.html`, so you can change the game with a text
editor and a browser refresh.

## Where things live

| File | What's in it |
| --- | --- |
| `data/game.js` | The world: commodities and their price ranges, ships, outfits, planets, wild worlds and the systems with their grids. Built from Endless Sky and Naev data. |
| `data/content.js` | Hand-written content: skills, captain paths, starter ships, factions and how they feel about each other, ship parts, bar characters and dialogue, crew roles, gear, chemicals, crafting, faction tiers and rewards, faction ships and weapons, agent jobs. |
| `data/sfx.js` | Sound effects as embedded MP3 clips. |
| `data/music.js` | Optional music tracks (empty by default). |
| `img/` | Ship thumbnails (`ship/`), planet and star sprites (`sp/`) and planet landscapes (`land/`), as WebP. |
| `game.js` | The game itself. The tuning constants are at the top in section 1. |

## Common changes

- **Balance:** section 1 of `game.js` holds the tuning knobs, each with a comment saying what
  raising or lowering it does (fuel per jump, price spread, encounter rates and so on).
- **New ship parts or gear:** add entries to `PARTS` or the gear tables in `data/content.js`,
  following the documented shape at the top of each table.
- **Factions:** `FACTIONS` and `REL_PAIRS` in `data/content.js`.
- **Music:** list your files in `data/music.js`, for example
  `window.MUSIC_TRACKS = [{ file: 'music/cruise.ogg', title: 'Cruise', mood: 'space' }];`.
  Moods are menu, space, port and battle; a track without a mood plays anywhere.

Saves store the full state, so changes to data tables are safest for new careers. When a save is
loaded, `sanitizeSave()` in `game.js` checks every field, so a save that refers to something you
renamed or removed is repaired or refused rather than breaking the game.

After changing anything, rebuild the single file (see [Building and releasing](Building-and-releasing.md))
if you want it in the APK or the release download.
