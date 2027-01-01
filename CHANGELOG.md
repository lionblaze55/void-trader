# Changelog

## 1.14.0

- A hands-on tutorial for new captains. It walks you through a real first trade run: reading your ship's stats, buying cargo a trader tips you off about, finding the destination on the galaxy map, jumping, landing and selling, then a look at the bar's contracts. A spotlight shows what to press and each step waits until you've done it. Pirates leave you alone until you've sold the cargo. New careers offer it at the start, and Menu › Settings › Tutorial (or How to play) replays it from any spaceport.
- First-time tips explain things the moment you meet them: your first pirate fight (range, aiming, your options), your first contract, your first customs stop and running low on fuel. Each shows once per career; turn them off or show them again in Settings › Tutorial.
- On a phone, tapping something in the Scan list now closes the panel so you can watch the flight and reach the Land button.

## 1.13.0

- Ships glide from cell to cell instead of jumping, yours and everyone else's, and the camera glides with you. Autopilot flies a little slower so you can see it.
- Ion trails behind every ship in its own colour, with engine glow that flickers under thrust.
- Hyperspace arrivals rush in with star streaks and a flash, and your sensors ping out when you arrive or take off.
- Patrol shots fly as bolts and burst on impact. Mining throws sparks.
- Twinkling stars, a breathing star corona, turning jump rings, drifting asteroids and glowing anomalies.
- On the galaxy map your marker flies the lane when you jump, and the planned route flows toward its destination.
- Battles: beams between the ships, hit panes shake, damage floats up, the bars slide down and the enemy slides between range bands.
- Credits count up or down when they change, dialogs rise in, new tabs ease in, and buttons press.
- Settings › Motion: Full, Reduced (only gliding ships and sliding bars) or Off. Devices set to reduce motion start on Reduced.

## 1.12.0

- The source is on GitHub now: lionblaze55/void-trader. The repository was rebuilt from the 1.11.4 release, with art credits for every image in `ASSET-CREDITS.csv`.
- New in-game updater under Menu › Settings › Updates. It checks GitHub for a new release when the game starts (at most twice a day, and you can turn it off), shows what changed, and in the Android app downloads and installs the update for you. The web version doesn't need it.
- Links in the Android app (credits, GitHub) open in your browser instead of replacing the game.
- Website with a wiki, and the game itself is playable in the browser at https://lionblaze55.github.io/void-trader/play/.
- The Android app is signed with a new key. If you have 1.11.4 installed, export your save, uninstall it, install 1.12.0 and import the save. Future updates install over the top.
- Images are stored as WebP, which makes the download smaller.

## 1.11.4

- First Android app: the game in a full-screen WebView. Back closes dialogs, Export save opens the share sheet, Import save opens the file picker, and the game saves when you switch away.

## 1.11.3

- Contract time estimates now count the flying inside each system, not just the jumps, so "reachable" really means reachable. Deadlines are generated from the same numbers.

## 1.11.2

- The code was sorted into numbered sections by topic and documented throughout. No gameplay changes.

## 1.11.1

- Fixed a money loop: goods bought in a port now sell back there at a wide spread.
- Underworld pay trimmed, and runs to lawless ports pay less since there's no customs risk.

## 1.11.0

- Underworld: ports with a black market have a fixer offering smuggling runs, drops, heists and big runs. They raise your pirate standing, but customs can catch you, and every job adds heat.

## 1.10.x

- Standing became its own tab, with four tiers per faction (Associate, Trusted, Ally, Exalted) and rewards to claim: money, faction hulls, unique weapons and a flagship. Faction agents offer special contracts.
- 36 new faction variant ships and 13 unique faction weapons.
- Ships turn to face the way they're flying.
- The news wire was removed.

## 1.9.x

- Port services gathered into one group: Market, Outfitter, Shipyard, Dealers and Bar.
- Job offers show whether you can make the deadline.
- Jettison cargo from the Ship tab, and move cargo to and from captured ships.
- Sell-all buttons, scanner entries you can click to fly to, engineering part upgrades, and talking pirates down with Diplomacy.
- Double-click anything on the grid to go there, land, jump or hail.
