/* Void Trader hand-written game content (data/content.js).
 *
 * Purpose: every table of designer-authored content in one place: captain skills and backgrounds, starter ships,
 * factions and their relations, ship parts, bar characters and dialogue, crew roles, personal gear, drugs,
 * crafting materials and recipes, faction ship variants and faction rewards.
 *
 * How it fits in: this script runs first (see the <script> order in index.html) and publishes one global,
 * `window.CONTENT`. game.js reads it as `const C = window.CONTENT` and indexes most tables by `id`. The
 * generated world data (systems, planets, ships, outfits, commodities) lives separately in data/game.js; this file
 * holds only what is written by hand. Nothing here runs at load time except the merging of craft-only, extra shop and
 * faction weapon parts into PARTS (see sections 5 and 6).
 *
 * Who edits it: designers and balancers. To add content, add an entry to the right table and keep the field layout
 * documented above that table; game.js picks it up without code changes in most cases. Ids are stored in save
 * files, so do not rename an existing id.
 *
 * Contents
 *   1. Captain and factions: SKILLS, PATHS, STARTERS, START_CREDITS, FACTIONS, REL_PAIRS, factionOfGov
 *   2. Ship parts: PARTS (plus CRAFT_PARTS, SHOP_PARTS and faction weapons, merged into PARTS)
 *   3. Bar and people: FIRST, LAST, ROLES, FACTION_CHAT, CREW_NAMES, BOUNTY_TITLES, BOUNTY_NAMES
 *   4. Crew and ship deck: CREW_ROLES, TRAITS, ROOM_TYPES
 *   5. Gear, drugs, materials and crafting: MATS, CONVERT, GEAR, ITEMS, DRUGS, RECIPES, INCIDENTS
 *   6. Faction hulls, standings and paint: VARIANTS, FAC_TIERS, FAC_WEAPONS, LIVERY, PAINT_COLORS, FAC_JOBS
 *   7. Exports
 *
 * Part names reuse Endless Sky outfit names where they exist (GPL-3+); everything else is original.
 * Code: GPL-3.0-or-later. */
window.CONTENT = (function () {
  'use strict';

  // ======================================================================
  // 1. CAPTAIN AND FACTIONS
  // Captain skills and backgrounds, starter ships, the faction roster and how factions feel about each other.
  // ======================================================================

  // ---------- Skills ----------
  /**
   * The seven captain skills, in display order.
   * Entry: { id, name, blurb }
   *   id    key used in saves and in PATHS[].skills (levels run 0 to 10)
   *   name  label shown on the captain sheet and in character creation
   *   blurb one-line description of what the skill does
   * Read by game.js to build SKILL (by id), the creation screen and the level-up panel. The numeric effect of each
   * skill is implemented in game.js, not here.
   */
  const SKILLS = [
    { id: 'piloting', name: 'Piloting', blurb: 'Faster manoeuvres: closing, opening and breaking away in battle, harder to hit, fuel-thrifty jumps.' },
    { id: 'gunnery', name: 'Gunnery', blurb: 'More damage per shot and better accuracy when aiming at weapons, engines and crew.' },
    { id: 'tactics', name: 'Tactics', blurb: 'Boarding parties hit harder, rams hurt them more than you, and you read the enemy’s next move.' },
    { id: 'diplomacy', name: 'Diplomacy', blurb: 'Gain standing faster and lose it slower. Cheaper fines and bribes, better contracts.' },
    { id: 'trading', name: 'Trading', blurb: 'Better buy and sell prices and larger mission payouts.' },
    { id: 'engineering', name: 'Engineering', blurb: 'Cheaper repairs, tougher subsystems, a little extra internal room.' },
    { id: 'luck', name: 'Luck', blurb: 'Critical hits, better salvage and signals, fewer ambushes, easier escapes.' }
  ];

  // ---------- Captain paths ----------
  /**
   * Captain backgrounds chosen at character creation.
   * Entry: { id, name, blurb, skills, perk, rep }
   *   skills { skillId: starting levels }, added on top of the points the player spends freely
   *   perk   one-line text of the background's passive bonus; the bonus itself is coded in game.js by path id
   *   rep    { factionId: starting standing } on the -100..100 scale; {} means no change
   * Read by game.js (PATH lookup, creation screen, baseSkills).
   */
  const PATHS = [
    { id: 'merchant', name: 'Merchant', blurb: 'You grew up on ledgers and loading docks. Margins are a language you speak.',
      skills: { trading: 3, diplomacy: 2, luck: 1 }, perk: 'Broker: sell prices +3%.', rep: {} },
    { id: 'mercenary', name: 'Mercenary', blurb: 'Contract work, hard landings and a clean weapon. You get paid to be dangerous.',
      skills: { gunnery: 3, tactics: 2, engineering: 1 }, perk: 'Bounty hand: combat loot and bounties +10%.', rep: {} },
    { id: 'pilot', name: 'Ace Pilot', blurb: 'Years in a cockpit taught you that the best fight is the one you choose.',
      skills: { piloting: 3, gunnery: 1, luck: 2 }, perk: 'Efficient burn: jumps use 10% less fuel.', rep: {} },
    { id: 'envoy', name: 'Envoy', blurb: 'You carried messages between governments and learned who owes whom.',
      skills: { diplomacy: 3, trading: 1, tactics: 1, luck: 1 }, perk: 'Silver tongue: fines and bribes cost 20% less.',
      rep: { republic: 10, coalition: 10, hai: 10 } },
    { id: 'salvager', name: 'Salvager', blurb: 'You strip hulks for a living. If it floats, it can be sold.',
      skills: { engineering: 3, luck: 2, tactics: 1 }, perk: 'Scavenger: derelicts and wrecks yield 25% more.', rep: {} },
    { id: 'outlaw', name: 'Outlaw', blurb: 'The Republic has your picture and the Marauders have your number.',
      skills: { luck: 2, piloting: 2, tactics: 1, gunnery: 1 }, perk: 'Shady: pirates rarely open fire on you.',
      rep: { pirate: 25, republic: -12, syndicate: -8 } }
  ];

  // ---------- Starter ships ----------
  /**
   * The three ships offered at the start, bought at Earth with START_CREDITS.
   * Entry: { ship, role, blurb }
   *   ship  ship name; must exist in the ships table of data/game.js
   *   role  short label for the choice card
   *   blurb one-line pitch
   */
  const STARTERS = [
    { ship: 'Star Barge', role: 'Cargo hauler', blurb: 'Fifty tons of hold and a tough hull. Slow to fight, easy to profit in.' },
    { ship: 'Shuttle', role: 'All-rounder', blurb: 'Fuel to go far, a little of everything. Nothing to brag about, nothing missing.' },
    { ship: 'Sparrow', role: 'Combat interceptor', blurb: 'Fast, shielded and armed. The hold is a closet, so pick your fights.' }
  ];
  /** Starting money in credits. The chosen starter ship's price is deducted from it. */
  const START_CREDITS = 260000;

  // ---------- Factions ----------
  /**
   * The faction roster. Every inhabited system maps to one of these through factionOfGov().
   * Entry: { id, name, color, law, gov, desc }
   *   id    key for standing, relations, jobs and dialogue tables
   *   name  display name
   *   color hex colour used on the galaxy map and in lists
   *   law   true if its space is lawful (customs scans, fines for banned goods and drugs); false for lawless factions
   *   gov   short government label shown on the faction page
   *   desc  one-line description
   * Array order is the default display order.
   */
  const FACTIONS = [
    { id: 'republic', name: 'Terran Republic', color: '#5aa9ff', law: true,
      gov: 'Parliamentary republic',
      desc: 'The human core. Elected councils, a large navy and a long list of regulations. Order is their product.' },
    { id: 'syndicate', name: 'Syndicate', color: '#ffd25a', law: true,
      gov: 'Corporate cartel',
      desc: 'A web of shipping and banking houses that treats every border as a tariff. Rich, litigious, well armed.' },
    { id: 'coalition', name: 'Coalition of Species', color: '#7be08a', law: true,
      gov: 'Three-species council',
      desc: 'Arach, Saryd and Kimek share a government and quietly distrust each other. Meticulous about paperwork.' },
    { id: 'hai', name: 'Hai Merchant Clans', color: '#c08bff', law: true,
      gov: 'Clan assembly',
      desc: 'Trading clans with a long memory for favours. Friendly to anyone who pays on time.' },
    { id: 'wanderer', name: 'Wanderers', color: '#ff9a4d', law: true,
      gov: 'Nomad fleets',
      desc: 'Spacefaring nomads who prefer quiet trades and old courtesies. They guard what they have left.' },
    { id: 'successor', name: 'Successor Fleets', color: '#ff7ac8', law: true,
      gov: 'Fleet commands',
      desc: 'Disciplined fleet states carved from an older power. Proud, wary and quick to take offence.' },
    { id: 'bunrodea', name: 'Bunrodea', color: '#4ee0d0', law: true,
      gov: 'Guardian houses',
      desc: 'Reclusive houses behind guarded gates. They pay well for outsiders who respect the guards.' },
    { id: 'avgi', name: 'Avgi', color: '#e0e07a', law: true,
      gov: 'Rival choirs',
      desc: 'Competing communities that settle arguments in song first and weapons second.' },
    { id: 'korath', name: 'Korath', color: '#ff6b4d', law: false,
      gov: 'Raider warbands',
      desc: 'Armoured clans who raid for what they cannot make. Officially nobody trades with them.' },
    { id: 'gegno', name: 'Gegno', color: '#9aa0ff', law: false,
      gov: 'Hive swarms',
      desc: 'Machine-minded swarms whose motives are not well understood. They take what they find.' },
    { id: 'remnant', name: 'Remnant', color: '#6fd6ff', law: true,
      gov: 'Enclave council',
      desc: 'A small, technically gifted people who keep to themselves and keep long accounts.' },
    { id: 'quarg', name: 'Quarg', color: '#cfd8ff', law: true,
      gov: 'Ringworld stewards',
      desc: 'Ancient, patient and unreadable. They disapprove of weapons and approve of very little else.' },
    { id: 'independent', name: 'Independent Worlds', color: '#b0b8c8', law: true,
      gov: 'Local governments',
      desc: 'Free ports, small houses and holdouts who answer to nobody in particular.' },
    { id: 'pirate', name: 'Marauders', color: '#ff5d5d', law: false,
      gov: 'Pirate confederacy',
      desc: 'Raiders, smugglers and deserters who run the dark corners. Friendly only to those who have earned it.' }
  ];

  // ---------- Faction relations ----------
  /**
   * Pairwise attitude between factions.
   * Entry: [factionIdA, factionIdB, value]
   *   value -2 (enemies) to +2 (allied). The pair is symmetric (game.js stores both directions) and any pair not
   *   listed is neutral (0).
   * Read by game.js to build REL; it is used to spread standing changes to a faction's friends and enemies.
   */
  const REL_PAIRS = [
    ['republic', 'syndicate', 1], ['republic', 'hai', 1], ['republic', 'coalition', 0], ['republic', 'pirate', -2],
    ['republic', 'korath', -2], ['republic', 'gegno', -2], ['republic', 'successor', -1], ['republic', 'independent', 0],
    ['syndicate', 'pirate', -2], ['syndicate', 'korath', -2], ['syndicate', 'hai', 0], ['syndicate', 'coalition', 0],
    ['coalition', 'pirate', -1], ['coalition', 'korath', -1], ['coalition', 'hai', 0],
    ['hai', 'pirate', -2], ['hai', 'korath', -1], ['hai', 'wanderer', 1],
    ['wanderer', 'korath', -1], ['wanderer', 'remnant', 1], ['wanderer', 'pirate', -1],
    ['bunrodea', 'korath', -2], ['bunrodea', 'pirate', -1], ['avgi', 'gegno', -1],
    ['remnant', 'korath', -1], ['remnant', 'gegno', -1], ['quarg', 'pirate', -1], ['quarg', 'korath', -1],
    ['successor', 'pirate', -1], ['independent', 'pirate', 0]
  ];

  // ---------- Government to faction mapping ----------
  /**
   * Maps a government name from the generated world data (Endless Sky government strings) to a faction id.
   * A trailing parenthetical, such as "Republic (Spaceport)", is ignored. Empty or unknown governments return
   * 'independent'.
   * @param {string} gov Government string of a system, as stored in data/game.js.
   * @returns {string} A faction id from FACTIONS.
   */
  function factionOfGov(gov) {
    if (!gov) return 'independent';
    const base = gov.replace(/\s*\(.*\)\s*$/, '').trim();
    // government base name -> faction id
    const map = {
      Republic: 'republic', Syndicate: 'syndicate', Coalition: 'coalition', Heliarch: 'coalition', Hai: 'hai',
      Wanderer: 'wanderer', Successor: 'successor', Bunrodea: 'bunrodea', Avgi: 'avgi', Korath: 'korath',
      'Kor Efret': 'korath', 'Kor Sestor': 'korath', 'Kor Mereti': 'korath', Gegno: 'gegno', 'Gegno Scin': 'gegno',
      'Gegno Vi': 'gegno', Remnant: 'remnant', Quarg: 'quarg', Pirate: 'pirate', Pug: 'independent',
      Hicemus: 'independent', 'New Houses': 'independent', 'Old Houses': 'independent', "People's Houses": 'independent'
    };
    return map[base] || 'independent';
  }

  // ======================================================================
  // 2. SHIP PARTS
  // Outfits that can be installed in a ship's slots. Shop stock, craft-only parts and faction rewards all end up in PARTS.
  // ======================================================================

  // ---------- Shop parts ----------
  /**
   * Ship parts sold in shops (the base list). CRAFT_PARTS, SHOP_PARTS and one weapon per faction are appended to
   * this same array further down, so game.js sees a single PARTS list.
   * Entry: { id, name, slot, tier, cost, desc, ...effects }
   *   id     key stored in ship slots in saves
   *   slot   weapon | shield | engine | plating | utility | system
   *   tier   1 to 3 for shop parts (higher is rarer and may need standing); 4 for craft-only and faction parts
   *   cost   price in credits
   *   craft  true if the part is never sold in shops (crafted or faction reward)
   *   fac    faction id, on faction reward weapons only
   * Effect fields are optional and are summed over installed parts by game.js (partSum):
   *   dmg      damage per shot (weapons)
   *   ion      ion (disabling) damage factor for weapons that disable rather than destroy
   *   acc      accuracy bonus as a fraction
   *   shield   shield generator strength
   *   speed    speed bonus as a fraction
   *   evade    chance-to-be-hit reduction as a fraction
   *   hull     extra hull as a fraction of the base hull
   *   dr       damage reduction as a fraction
   *   cargo    extra hold space in tons
   *   fuel     extra fuel capacity in units
   *   ramscoop fuel scooping strength near stars
   *   crew     extra crew berths
   *   board    boarding strength bonus as a fraction
   *   guard    resistance to being boarded as a fraction
   *   mine     extra tons per mining pass
   *   sense    sensor reach in grid cells
   *   fuelEff  fraction of jump fuel saved
   *   repair   fraction of hull mended per day in flight
   *   stealth  fraction by which customs find less contraband
   *   arm      racks for this many extra sidearms (each arms two crew)
   *   bonus    { skillId: levels } counted as extra captain skill; { power: n } adds reactor capacity
   * Parts are sold per planet by tier: tier 1 always, tier 2 and 3 on a seeded subset (see game.js shop code).
   */
  const PARTS = [
    // weapons
    { id: 'energy-blaster', name: 'Energy Blaster', slot: 'weapon', tier: 1, cost: 25000, dmg: 10, desc: 'A light energy cannon. Cheap, reliable and a little weak.' },
    { id: 'blaster-turret', name: 'Blaster Turret', slot: 'weapon', tier: 1, cost: 55000, dmg: 18, desc: 'A gimballed blaster that holds its aim through turns.' },
    { id: 'ion-pulser', name: 'Ion Pulser', slot: 'weapon', tier: 1, cost: 40000, dmg: 6, ion: 1, desc: 'Fires charged bolts that scramble electronics instead of tearing hulls. Disables, never destroys.' },
    { id: 'ion-cannon', name: 'Ion Cannon', slot: 'weapon', tier: 2, cost: 160000, dmg: 10, ion: 2.2, desc: 'A heavy ion projector. Knocks out engines and guns in a few good hits.' },
    { id: 'disruptor', name: 'Disruptor Array', slot: 'weapon', tier: 3, cost: 480000, dmg: 14, ion: 4, desc: 'Military-grade disabling fire. Pair it with boarders and a big hold.' },
    { id: 'stasis-lance', name: 'Stasis Lance', slot: 'weapon', tier: 3, cost: 850000, dmg: 12, ion: 7, acc: 0.04, desc: 'Freezes a ship’s drive and weapons solid. The pirate hunter’s favorite.' },
    { id: 'beam-laser', name: 'Beam Laser', slot: 'weapon', tier: 2, cost: 120000, dmg: 30, desc: 'A continuous-beam laser. Stable output, good against shields.' },
    { id: 'meteor-pod', name: 'Meteor Missile Pod', slot: 'weapon', tier: 2, cost: 175000, dmg: 40, desc: 'A pod of short-range missiles. Heavy punch, no finesse.' },
    { id: 'heavy-laser', name: 'Heavy Laser', slot: 'weapon', tier: 3, cost: 420000, dmg: 62, desc: 'A military laser with a hungry capacitor bank.' },
    { id: 'plasma-cannon', name: 'Plasma Cannon', slot: 'weapon', tier: 3, cost: 900000, dmg: 88, desc: 'Superheated plasma in a magnetic bottle. It ends arguments.' },
    // shield generators (Endless Sky names)
    { id: 'd14', name: 'D14-RN Shield Generator', slot: 'shield', tier: 1, cost: 20000, shield: 0.2, desc: 'The standard shield generator for fighters and interceptors.' },
    { id: 'd23', name: 'D23-QP Shield Generator', slot: 'shield', tier: 1, cost: 35000, shield: 0.32, desc: 'A step up: broader field, higher draw.' },
    { id: 'd41', name: 'D41-HY Shield Generator', slot: 'shield', tier: 2, cost: 65000, shield: 0.51, desc: 'A mid-range generator favoured by freighter captains.' },
    { id: 'd67', name: 'D67-TM Shield Generator', slot: 'shield', tier: 2, cost: 120000, shield: 0.82, desc: 'A heavy generator for light warships.' },
    { id: 'd94', name: 'D94-YV Shield Generator', slot: 'shield', tier: 3, cost: 200000, shield: 1.31, desc: 'A warship-grade generator with a huge field.' },
    { id: 's970', name: 'S-970 Regenerator', slot: 'shield', tier: 3, cost: 800000, shield: 2.3, desc: 'A regenerating shield matrix. Rare and expensive.' },
    // engines
    { id: 'x1700', name: 'X1700 Ion Thruster', slot: 'engine', tier: 1, cost: 22000, speed: 0.08, desc: 'A small ion thruster. Gentle push, gentle price.' },
    { id: 'x2700', name: 'X2700 Ion Thruster', slot: 'engine', tier: 1, cost: 55000, speed: 0.16, desc: 'A mid-range thruster for freighters and shuttles.' },
    { id: 'x3700', name: 'X3700 Ion Thruster', slot: 'engine', tier: 2, cost: 120000, speed: 0.26, evade: 0.02, desc: 'A strong thruster with a responsive throttle.' },
    { id: 'volcano', name: 'Volcano Afterburner', slot: 'engine', tier: 3, cost: 260000, speed: 0.38, evade: 0.04, desc: 'A burning afterburner for pilots who like to be somewhere else.' },
    { id: 'scram', name: 'Scram Drive', slot: 'engine', tier: 2, cost: 90000, speed: 0.1, fuelEff: 0.15, desc: 'A hyperdrive tuned for range: jumps use 15% less fuel.' },
    { id: 'jumpdrive', name: 'Jump Drive', slot: 'engine', tier: 3, cost: 1000000, speed: 0.12, fuelEff: 0.3, desc: 'A long-range jump drive. Jumps use 30% less fuel.' },
    // plating
    { id: 'steel', name: 'Steel Plating', slot: 'plating', tier: 1, cost: 40000, hull: 0.1, desc: 'Bolt-on steel plates. Heavy and honest.' },
    { id: 'titanium', name: 'Titanium Plating', slot: 'plating', tier: 2, cost: 120000, hull: 0.2, dr: 0.05, desc: 'Lighter and tougher than steel.' },
    { id: 'palladium', name: 'Palladium Plating', slot: 'plating', tier: 3, cost: 300000, hull: 0.35, dr: 0.1, desc: 'Dense armour that shrugs off glancing hits.' },
    { id: 'reactive', name: 'Reactive Plating', slot: 'plating', tier: 3, cost: 450000, hull: 0.15, dr: 0.18, desc: 'Plates that blow outward to blunt incoming fire.' },
    // utility
    { id: 'cargo-exp', name: 'Cargo Expansion', slot: 'utility', tier: 1, cost: 30000, cargo: 15, desc: 'If being able to carry more cargo is more important than having advanced weapons, this significantly increases your hold.' },
    { id: 'fuel-pod', name: 'Fuel Pod', slot: 'utility', tier: 1, cost: 20000, fuel: 100, desc: 'Increases your fuel capacity by one jump.' },
    { id: 'ramscoop', name: 'Ramscoop', slot: 'utility', tier: 1, cost: 60000, ramscoop: 1, desc: 'Skims fuel from a star when you fly close.' },
    { id: 'cat-ramscoop', name: 'Catalytic Ramscoop', slot: 'utility', tier: 3, cost: 320000, ramscoop: 7, desc: 'A far more efficient scoop that fills the tank fast near any star.' },
    { id: 'bunk-s', name: 'Small Bunk Room', slot: 'utility', tier: 1, cost: 20000, crew: 2, desc: 'Berths for two more marines. A bigger boarding party.' },
    { id: 'bunk-l', name: 'Bunk Room', slot: 'utility', tier: 2, cost: 40000, crew: 4, desc: 'Berths for four more crew.' },
    { id: 'grenades', name: 'Fragmentation Grenades', slot: 'utility', tier: 1, cost: 17000, board: 0.4, desc: 'Not subtle, but they clear a corridor.' },
    { id: 'security', name: 'Security Station', slot: 'utility', tier: 2, cost: 42000, guard: 0.3, desc: 'A hardened guard post that makes your own ship hard to board.' },
    { id: 'jammer-s', name: 'Small Radar Jammer', slot: 'utility', tier: 1, cost: 24000, evade: 0.03, desc: 'Makes you a slightly less certain target.' },
    { id: 'jammer-l', name: 'Large Radar Jammer', slot: 'utility', tier: 2, cost: 138000, evade: 0.08, desc: 'A real electronic-warfare suite.' },
    { id: 'ast-scan', name: 'Asteroid Scanner', slot: 'utility', tier: 2, cost: 61000, mine: 2, desc: 'Finds richer veins: +2 tons per mining pass.' },
    { id: 'cargo-scan', name: 'Cargo Scanner', slot: 'utility', tier: 1, cost: 8000, sense: 2, desc: 'A basic scanner that extends your sensor reach by 2 cells.' },
    { id: 'tac-scan', name: 'Tactical Scanner', slot: 'utility', tier: 3, cost: 144000, sense: 4, desc: 'A military scanner with a long, wide view.' },
    // system modules
    { id: 'target-1', name: 'Targeting Computer Mk1', slot: 'system', tier: 1, cost: 50000, acc: 0.04, desc: 'Better lead calculation on all weapons.' },
    { id: 'target-2', name: 'Targeting Computer Mk2', slot: 'system', tier: 2, cost: 160000, acc: 0.08, desc: 'Fast fire-control with subsystem tracking.' },
    { id: 'nav', name: 'Navigation Computer', slot: 'system', tier: 1, cost: 40000, fuelEff: 0.1, desc: 'Plots efficient jump vectors: jumps use 10% less fuel.' },
    { id: 'comms-1', name: 'Comm Array', slot: 'system', tier: 1, cost: 60000, bonus: { diplomacy: 1 }, desc: 'A clean, broad comm channel. Counts as +1 Diplomacy.' },
    { id: 'comms-2', name: 'Diplomatic Suite', slot: 'system', tier: 2, cost: 180000, bonus: { diplomacy: 2 }, desc: 'Translators, protocol databases and a good microphone. +2 Diplomacy.' },
    { id: 'ledger-1', name: 'Trade Ledger', slot: 'system', tier: 1, cost: 70000, bonus: { trading: 1 }, desc: 'Price histories and arbitrage hints. +1 Trading.' },
    { id: 'ledger-2', name: 'Market Oracle', slot: 'system', tier: 2, cost: 200000, bonus: { trading: 2 }, desc: 'A pricing engine that sees around corners. +2 Trading.' },
    { id: 'repair-1', name: 'Repair Bots', slot: 'system', tier: 2, cost: 90000, repair: 0.03, desc: 'Mends 3% of hull each day in flight.' },
    { id: 'repair-2', name: 'Nanite Repair Swarm', slot: 'system', tier: 3, cost: 300000, repair: 0.08, desc: 'Mends 8% of hull each day in flight.' },
    { id: 'lucky', name: 'Lucky Charm', slot: 'system', tier: 1, cost: 15000, bonus: { luck: 1 }, desc: 'A battered keepsake bolted to the console. It may be doing something.' }
  ];

  // ======================================================================
  // 3. BAR AND PEOPLE
  // Names, character archetypes and dialogue lines for bar contacts, plus pools for generated NPCs.
  // ======================================================================

  // ---------- Name pools ----------
  /**
   * Given names. A random FIRST plus a random LAST names contacts, survivors, rescued crew and guards.
   * Plain array of strings. Read by game.js (pick(C.FIRST), seededPick).
   */
  const FIRST = ['Ari', 'Bex', 'Cato', 'Dana', 'Eli', 'Fen', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kell', 'Lio', 'Mara', 'Nils', 'Odo', 'Pia',
    'Quin', 'Rhea', 'Sol', 'Tavi', 'Uma', 'Vik', 'Wren', 'Xan', 'Yara', 'Zed', 'Brin', 'Corra', 'Dax', 'Esme'];
  /** Family names, paired with FIRST. Plain array of strings. */
  const LAST = ['Okafor', 'Vance', 'Lindqvist', 'Marsh', 'Tanaka', 'Reyes', 'Volkov', 'Haddad', 'Ng', 'Castellan', 'Brandt', 'Ibarra',
    'Sato', 'Quill', 'Moreau', 'Halvorsen', 'Adeyemi', 'Kovacs', 'Rao', 'Nakamura'];

  // ---------- Bar roles ----------
  /**
   * Archetypes for people met in a port bar.
   * Entry, keyed by role id: { label, kind, greet, small }
   *   label shown under the contact's name
   *   kind  the kind of offer this role makes: factionjob | cargo | ferry | explore | bounty | rumor.
   *         game.js (offerFor) builds the offer from this; 'agent' is only generated for a faction you have
   *         earned standing with (see FAC_JOBS)
   *   greet opening lines, one chosen at random, with curly quotes included
   *   small small-talk lines; the contact's faction lines from FACTION_CHAT are added to this pool
   * Read by game.js (C.ROLES) when generating and displaying bar contacts.
   */
  const ROLES = {
    agent: { label: 'Faction agent', kind: 'factionjob',
      greet: ['“Your name keeps coming up in the right rooms, Captain. I have something special.”', '“This one isn’t on the public board.”'],
      small: ['“We look after our friends.”', '“Loyalty is remembered.”'] },
    broker: { label: 'Freight broker', kind: 'cargo',
      greet: ['“Got a pallet that needs a pilot. You look like a pilot.”', '“Quiet week, good rates. Sit, sit.”', '“If you have hold space, I have something to fill it.”'],
      small: ['“Margins are thinning every cycle. Keep your receipts.”', '“Everyone wants it tomorrow and nobody wants to pay for tomorrow.”'] },
    captain: { label: 'Freighter captain', kind: 'ferry',
      greet: ['“I have passengers and no berths. You have berths?”', '“I can’t make this run myself. Can you?”', '“Looking for a reliable hand. Reliable, not cheap.”'],
      small: ['“Passengers are mostly fine. Mostly.”', '“The lanes get longer when you carry people.”'] },
    scout: { label: 'Survey scout', kind: 'explore',
      greet: ['“I’ve got a survey that wants doing and a ship that won’t do it.”', '“There’s an unlisted world out there. Interested?”', '“Charts are only as good as the last person who flew them.”'],
      small: ['“Half the galaxy isn’t on the map. The other half is wrong.”', '“Go quiet near anything old. Old things listen.”'] },
    officer: { label: 'Bounty clerk', kind: 'bounty',
      greet: ['“There’s a name on the board that nobody wants to chase.”', '“Licensed? Good. I have a warrant.”', '“Someone’s been shooting up the lanes. Care to fix that?”'],
      small: ['“The paperwork is the hard part. The shooting is quick.”', '“We pay on proof. Wrecks count as proof.”'] },
    smuggler: { label: 'Back-room dealer', kind: 'cargo',
      greet: ['“Keep your voice down. I need something moved.”', '“You never saw me, but I can pay.”', '“Ask nothing, deliver quickly.”'],
      small: ['“Sealed crates are the best crates.”', '“I like a pilot who is bad at remembering.”'] },
    drifter: { label: 'Drifter', kind: 'rumor',
      greet: ['“Buy me a drink and I’ll tell you what I heard.”', '“You’re new. New people hear things.”', '“Sit. The bartender hates when I stand.”'],
      small: ['“I’ve been everywhere. It’s the same everywhere.”', '“Prices go where the people are not.”'] },
    dockhand: { label: 'Dockhand', kind: 'ferry',
      greet: ['“I’ve got a family who needs a lift. Pay’s fair.”', '“If you’re headed out, so is this fellow.”', '“Any room aboard? Not much, just a bunk.”'],
      small: ['“Docks never close. Neither do the rent rolls.”', '“I hear the ships talk at night.”'] }
  };

  /**
   * Extra small-talk lines by faction id, added to a contact's role lines when they belong to that faction.
   * Entry: factionId -> array of quoted lines. Read by game.js when a contact is asked for small talk.
   */
  const FACTION_CHAT = {
    republic: ['“The Navy keeps the lanes clear. You can thank them or avoid them.”', '“If you’re clean, the patrols are polite.”'],
    syndicate: ['“Everything here is for sale. That includes opinions.”', '“The Syndicate remembers a good customer.”'],
    coalition: ['“Three species and one queue. You get used to it.”', '“Rules here are boring. That’s the point.”'],
    hai: ['“A favour is a coin that grows in the dark.”', '“We trade well with those who pay on time.”'],
    wanderer: ['“We move slow because the sky is big.”', '“Respect the old courtesies and you’ll be fine.”'],
    successor: ['“Fleet orders change by the hour. So do the prices.”', '“Don’t wander into a closed lane.”'],
    bunrodea: ['“The guards are polite until they’re not.”', '“Gates exist for a reason.”'],
    avgi: ['“Everyone here has an opinion about the chorus.”', '“Sing quietly near strangers.”'],
    korath: ['“Don’t ask who made the armour.”', '“Speak plainly. They like that.”'],
    gegno: ['“If you hear clicking, leave.”', '“Don’t wave at them.”'],
    remnant: ['“We’re few. Break nothing.”', '“Everything we have we built twice.”'],
    quarg: ['“Their ringworlds are lovely. Their opinions are heavier.”', '“Don’t draw a weapon near them.”'],
    independent: ['“Nobody’s in charge here, which is how we like it.”', '“A free port is a port that doesn’t ask.”'],
    pirate: ['“No names. Names get you killed or paid, usually both.”', '“Nobody asks where it came from.”']
  };

  /** Pool of ship-style nicknames for crew. Plain array of strings. (game.js does not currently read it.) */
  const CREW_NAMES = ['Dust Wren', 'Iron Sparrow', 'Black Lantern', 'Pale Heron', 'Cinder Mouse', 'Gilded Mantis', 'Ashen Fox', 'Rust Pelican'];
  /** Epithets for bounty targets. Plain array of strings. (game.js does not currently read it.) */
  const BOUNTY_TITLES = ['Raider', 'Scourge', 'Hunter', 'Reaver', 'Blade', 'Phantom'];
  /** Names of bounty targets, picked with a seeded random by game.js when it builds a bounty offer. */
  const BOUNTY_NAMES = ['Vex', 'Marrow', 'Silas Crane', 'Odd Pell', 'Kessa Rook', 'Dagger Joe', 'Maro Quill', 'Ilya Thorn'];

  // ======================================================================
  // 4. CREW AND SHIP DECK
  // Crew roles and traits, and the room types that make up a ship deck.
  // ======================================================================

  // ---------- Crew roles ----------
  /**
   * Crew specialities.
   * Entry, keyed by role id: { label, fav, blurb }
   *   label display name
   *   fav   room type ids (keys of ROOM_TYPES) the role is suited to; posted there they work at full strength,
   *         in any other room only at a reduced one
   *   blurb one-line description
   * Read by game.js (CROLE) for crew generation, the deck screen and repair/fire-fighting work.
   */
  const CREW_ROLES = {
    gunner:   { label: 'Gunner',   fav: ['weapon'],                 blurb: 'Keeps the guns hot and on target.' },
    engineer: { label: 'Engineer', fav: ['reactor', 'engine', 'shield', 'sys', 'util'], blurb: 'Patches breaches and repairs systems on their own.' },
    pilot:    { label: 'Pilot',    fav: ['bridge', 'engine'],       blurb: 'Better evasion and closing speed.' },
    medic:    { label: 'Medic',    fav: ['medbay', 'quarters'],     blurb: 'Heals injured crew.' },
    marine:   { label: 'Marine',   fav: ['quarters', 'armor', 'cargo'], blurb: 'Boarding parties and brawls.' }
  };
  // ---------- Crew traits ----------
  /**
   * Personality traits of crew members.
   * Entry, keyed by trait id: { label, wage, note }
   *   label display name
   *   wage  multiplier applied to the member's base wage (below 1 is cheaper)
   *   note  one-line description; the gameplay effect is implemented in game.js by trait id
   */
  const TRAITS = {
    steady:  { label: 'Steady',  wage: 1,    note: 'No quirks.' },
    loyal:   { label: 'Loyal',   wage: 0.9,  note: 'Sticks with you through unpaid days.' },
    greedy:  { label: 'Greedy',  wage: 1.3,  note: 'Wants more pay, and does good work.' },
    hothead: { label: 'Hothead', wage: 1,    note: 'Fights harder in brawls, and starts them.' },
    veteran: { label: 'Veteran', wage: 1.2,  note: 'Has seen it all: a level above the asking skill.' },
    lucky:   { label: 'Lucky',   wage: 1.05, note: 'Things seem to go your way.' }
  };
  // ---------- Deck room types ----------
  /**
   * Room types on a ship deck.
   * Entry, keyed by room type id: { label, cap, power }
   *   label display name
   *   cap   how many crew the room is designed to hold
   *   power true if the room draws from the reactor and can be given more or less power on the deck screen
   * Read by game.js (RTYPE) for deck layout, power allocation and damage messages.
   */
  const ROOM_TYPES = {
    bridge:   { label: 'Bridge',        cap: 2, power: false },
    reactor:  { label: 'Reactor',       cap: 2, power: false },
    engine:   { label: 'Engine bay',    cap: 2, power: true },
    weapon:   { label: 'Gun turret',    cap: 1, power: true },
    shield:   { label: 'Shield core',   cap: 1, power: true },
    sys:      { label: 'Systems rack',  cap: 1, power: false },
    util:     { label: 'Utility bay',   cap: 1, power: false },
    armor:    { label: 'Armour plating', cap: 0, power: false },
    quarters: { label: 'Crew quarters', cap: 3, power: false },
    medbay:   { label: 'Medbay',        cap: 2, power: false },
    cargo:    { label: 'Cargo hold',    cap: 1, power: false }
  };

  // ======================================================================
  // 5. GEAR, DRUGS, MATERIALS AND CRAFTING
  // Personal equipment, consumables, narcotics, raw materials, workbench recipes and random ship incidents.
  // ======================================================================

  // ---------- Materials ----------
  /**
   * Raw crafting materials carried in the hold.
   * Entry, keyed by material id: { name, w, val, contra?, desc }
   *   name   display name
   *   w      hold weight per unit, in tons
   *   val    base value per unit in credits (buy and sell prices are derived from it by game.js)
   *   contra contraband level; present only on illegal materials (illegal to carry in lawful space)
   *   desc   one-line description
   * Read by game.js (MAT). Material ids are used as keys in RECIPES[].in and CONVERT.
   */
  const MATS = {
    metal:     { name: 'Scrap metal',          w: 0.04, val: 12,  desc: 'Cut-up plate and structural beams. The base of nearly everything.' },
    parts:     { name: 'Spare parts',          w: 0.03, val: 30,  desc: 'Bearings, valves, couplings and fasteners.' },
    circuits:  { name: 'Circuit boards',       w: 0.01, val: 55,  desc: 'Salvaged control boards and sensor chips.' },
    plastic:   { name: 'Polymers',             w: 0.02, val: 14,  desc: 'Sheets, resins and ceramic composites.' },
    forbidden: { name: 'Forbidden electronics', w: 0.01, val: 260, contra: 2, desc: 'Military-grade or banned logic cores. Illegal to carry in lawful space.' },
    relic:     { name: 'Alien relic',          w: 0.02, val: 520, desc: 'A humming fragment of something very old. Nobody agrees what it does.' }
  };
  // ---------- Cargo breakdown ----------
  /**
   * What a commodity turns into when scrapped at a workbench.
   * Entry: commodityName -> { materialId: units produced per ton scrapped }
   * Commodity names must match the commodities in data/game.js. game.js (breakDown) scales the result by the
   * number of tons and a small Engineering bonus.
   */
  const CONVERT = {
    'Metal': { metal: 6 }, 'Heavy Metals': { metal: 5, parts: 1 }, 'Plastic': { plastic: 6 },
    'Electronics': { circuits: 4, parts: 1 }, 'Industrial': { parts: 4, metal: 2 }, 'Equipment': { parts: 3, circuits: 1, metal: 1 }
  };
  // ---------- Personal gear ----------
  /**
   * Personal equipment for the captain and crew, used in brawls, boarding and ship upkeep.
   * Entry: { id, name, slot, cost, tier, desc, ...effect }
   *   slot   side (sidearm) | armor | tool
   *   cost   price in credits; 0 together with craft: true means it is only made at a workbench
   *   tier   1 to 3 for shop gear, 4 for craft-only gear
   *   craft  true if never sold in shops
   * Effect fields by slot: atk (attack, sidearms), def (defence, armour), and for tools one of board (boarding
   * strength fraction), hands (damage-control speed fraction), med (healing bonus fraction), loot (salvage bonus
   * fraction).
   */
  const GEAR = [
    { id: 'stunner',   name: 'Stun Baton',        slot: 'side',  atk: 3,  cost: 900,    tier: 1, desc: 'Non-lethal and legal everywhere. Dockside bouncers love them.' },
    { id: 'slug',      name: 'Slug Pistol',       slot: 'side',  atk: 6,  cost: 2800,   tier: 1, desc: 'Loud, reliable, ancient design.' },
    { id: 'arc',       name: 'Arc Pistol',        slot: 'side',  atk: 10, cost: 9500,   tier: 2, desc: 'Flings a chain of electric fire. Good against armour and temper.' },
    { id: 'carbine',   name: 'Pulse Carbine',     slot: 'side',  atk: 14, cost: 26000,  tier: 3, desc: 'A military carbine. Locals want to see you have a licence.' },
    { id: 'plasma',    name: 'Plasma Sidearm',    slot: 'side',  atk: 19, cost: 0,      tier: 4, craft: true, desc: 'A hand-sized plasma bottle. Built, never bought.' },
    { id: 'relicblade', name: 'Relic Blade',      slot: 'side',  atk: 24, cost: 0,      tier: 4, craft: true, desc: 'The edge hums in a note you can feel in your teeth.' },
    { id: 'flak',      name: 'Flak Vest',         slot: 'armor', def: 2,  cost: 1800,   tier: 1, desc: 'Soft armour. Stops knives and bad ideas.' },
    { id: 'composite', name: 'Composite Armour',  slot: 'armor', def: 4,  cost: 8500,   tier: 2, desc: 'Ceramic plates over a gel liner.' },
    { id: 'plate',     name: 'Hardsuit Plate',    slot: 'armor', def: 6,  cost: 24000,  tier: 3, desc: 'Powered plates; heavy, loud, hard to hurt.' },
    { id: 'aegis',     name: 'Relic Aegis',       slot: 'armor', def: 9,  cost: 0,      tier: 4, craft: true, desc: 'Plating that turns blows aside before they land.' },
    { id: 'cutter',    name: 'Breaching Rig',     slot: 'tool',  board: 0.12, cost: 6500, tier: 2, desc: 'Cutting torch and door charges: +12% boarding strength.' },
    { id: 'toolkit',   name: 'Field Repair Rig',  slot: 'tool',  hands: 0.25, cost: 5200, tier: 1, desc: 'A good kit: damage control is a quarter faster.' },
    { id: 'medrig',    name: 'Field Surgeon Rig', slot: 'tool',  med: 0.5,  cost: 7200, tier: 2, desc: 'Medkits and rest heal half again as much.' },
    { id: 'lootrig',   name: 'Salvage Rig',       slot: 'tool',  loot: 0.3,  cost: 8800, tier: 2, desc: 'Strip wrecks and derelicts for 30% more material.' }
  ];
  // ---------- Consumable items ----------
  /**
   * One-use items and gadgets, carried in the hold.
   * Entry, keyed by item id: { name, w, val, desc }
   *   w   hold weight per unit, in tons
   *   val base value per unit in credits
   * The effect of each item is implemented in game.js by id; desc states what it does.
   */
  const ITEMS = {
    repairkit: { name: 'Repair kit',       w: 0.05, val: 220, desc: 'Auto-patch and repair: restores the worst damaged station and seals a breach.' },
    medkit:    { name: 'Medkit',           w: 0.03, val: 160, desc: 'Heals every crew member by 40.' },
    fuelcell:  { name: 'Fuel cell',        w: 0.05, val: 130, desc: 'Adds 35 units of fuel.' },
    plating:   { name: 'Hull patch kit',   w: 0.2,  val: 480, desc: 'Restores 25% of your hull.' },
    grenade:   { name: 'Frag grenade',     w: 0.02, val: 90,  desc: 'Damages every enemy in a brawl; softens a boarding.' },
    emp:       { name: 'EMP charge',       w: 0.03, val: 260, desc: 'In ship battle: knocks the enemy weapons and engines out for a few rounds.' }
  };
  // ---------- Drugs ----------
  /**
   * Narcotics that can be bought, sold, crafted and taken.
   * Entry: { id, name, base, law, add, od, dur, bonus?, desc }
   *   base  base price in credits (market price varies around it by system and day)
   *   law   0 legal, 1 restricted (small fine in lawful space), 2 banned (heavier fine)
   *   add   addiction gained per use, as a fraction (0.1 is 10 points of 100)
   *   od    base overdose chance, raised when dosed again while still active
   *   dur   how long the effect lasts, in game ticks (0 for instant effects such as Numb)
   *   bonus { skillId: levels } added to the captain's skills while active
   * Read by game.js (DRUG) for the market table, the inventory and the use action.
   */
  const DRUGS = [
    { id: 'numb',   name: 'Numb',      base: 140,  law: 0, add: 0.02, od: 0.02, dur: 0,  desc: 'Medical analgesic. Heals the whole crew by 20 and takes the edge off a brawl.' },
    { id: 'calm',   name: 'Calm',      base: 260,  law: 1, add: 0.07, od: 0.04, dur: 80, bonus: { diplomacy: 3 }, desc: 'A sedative that makes you easy to talk to. +3 Diplomacy for a while.' },
    { id: 'zeal',   name: 'Zeal',      base: 380,  law: 1, add: 0.11, od: 0.06, dur: 60, bonus: { piloting: 2, gunnery: 2 }, desc: 'Stimulant. +2 Piloting and Gunnery for a while.' },
    { id: 'glimmer', name: 'Glimmer',  base: 620,  law: 2, add: 0.14, od: 0.08, dur: 80, bonus: { luck: 3, tactics: 1 }, desc: 'A hallucinogen that shows you paths that are not there yet. +3 Luck.' },
    { id: 'voiddust', name: 'Void Dust', base: 1100, law: 2, add: 0.28, od: 0.14, dur: 50, bonus: { gunnery: 3, tactics: 3, piloting: 2 }, desc: 'Brutal combat narcotic. +3 Gunnery, +3 Tactics, +2 Piloting. It takes a lot back.' }
  ];
  // ---------- Crafting recipes ----------
  /**
   * Recipes available at the workbench.
   * Entry: { id, name, cat, in, out, eng, dock? }
   *   id   unique recipe id (also the key of the per-recipe craft counter in saves)
   *   cat  category heading in the crafting list
   *   in   { materialId: units consumed }
   *   out  { kind: 'item'|'gear'|'drug'|'part'|'mat', id, n } where id is a key in ITEMS, GEAR, DRUGS, PARTS or
   *        MATS according to kind, and n is the number produced
   *   eng  Engineering skill level required
   *   dock true if it can only be crafted while docked (a proper workshop); omitted means it can be done in flight
   * Success chance, failure results and crits are computed in game.js (craft, craftChance).
   */
  const RECIPES = [
    { id: 'r-repairkit', name: 'Repair kit', cat: 'Supplies', in: { metal: 3, parts: 2 }, out: { kind: 'item', id: 'repairkit', n: 1 }, eng: 0 },
    { id: 'r-medkit',    name: 'Medkit',     cat: 'Supplies', in: { plastic: 2, circuits: 1 }, out: { kind: 'item', id: 'medkit', n: 1 }, eng: 0 },
    { id: 'r-fuelcell',  name: 'Fuel cell',  cat: 'Supplies', in: { metal: 2, circuits: 1 }, out: { kind: 'item', id: 'fuelcell', n: 2 }, eng: 1 },
    { id: 'r-plating',   name: 'Hull patch kit', cat: 'Supplies', in: { metal: 8, parts: 3, plastic: 2 }, out: { kind: 'item', id: 'plating', n: 1 }, eng: 2 },
    { id: 'r-grenade',   name: 'Frag grenades (x3)', cat: 'Weapons', in: { metal: 3, parts: 1, circuits: 1 }, out: { kind: 'item', id: 'grenade', n: 3 }, eng: 2 },
    { id: 'r-emp',       name: 'EMP charge', cat: 'Weapons', in: { circuits: 3, parts: 2 }, out: { kind: 'item', id: 'emp', n: 1 }, eng: 3 },
    { id: 'r-slug',      name: 'Slug Pistol', cat: 'Weapons', in: { metal: 5, parts: 3 }, out: { kind: 'gear', id: 'slug', n: 1 }, eng: 2 },
    { id: 'r-arc',       name: 'Arc Pistol',  cat: 'Weapons', in: { metal: 4, parts: 3, circuits: 4 }, out: { kind: 'gear', id: 'arc', n: 1 }, eng: 4, dock: true },
    { id: 'r-plasma',    name: 'Plasma Sidearm', cat: 'Weapons', in: { metal: 5, circuits: 5, forbidden: 2 }, out: { kind: 'gear', id: 'plasma', n: 1 }, eng: 7, dock: true },
    { id: 'r-flak',      name: 'Flak Vest',   cat: 'Armour', in: { plastic: 6, metal: 2 }, out: { kind: 'gear', id: 'flak', n: 1 }, eng: 0 },
    { id: 'r-composite', name: 'Composite Armour', cat: 'Armour', in: { plastic: 8, metal: 6, parts: 2 }, out: { kind: 'gear', id: 'composite', n: 1 }, eng: 4, dock: true },
    { id: 'r-aegis',     name: 'Relic Aegis', cat: 'Armour', in: { metal: 8, plastic: 6, relic: 2 }, out: { kind: 'gear', id: 'aegis', n: 1 }, eng: 7, dock: true },
    { id: 'r-blade',     name: 'Relic Blade', cat: 'Weapons', in: { metal: 6, relic: 2, circuits: 2 }, out: { kind: 'gear', id: 'relicblade', n: 1 }, eng: 7, dock: true },
    { id: 'r-numb',      name: 'Numb (x2)',   cat: 'Chemistry', in: { plastic: 2, circuits: 1 }, out: { kind: 'drug', id: 'numb', n: 2 }, eng: 1, dock: true },
    { id: 'r-zeal',      name: 'Zeal (x2)',   cat: 'Chemistry', in: { plastic: 3, circuits: 2 }, out: { kind: 'drug', id: 'zeal', n: 2 }, eng: 3, dock: true },
    { id: 'r-voiddust',  name: 'Void Dust (x2)', cat: 'Chemistry', in: { plastic: 3, relic: 1, forbidden: 1 }, out: { kind: 'drug', id: 'voiddust', n: 2 }, eng: 7, dock: true },
    { id: 'r-core',      name: 'Relic Reactor Core', cat: 'Ship parts', in: { metal: 10, circuits: 6, relic: 3 }, out: { kind: 'part', id: 'relic-core', n: 1 }, eng: 9, dock: true },
    { id: 'r-lance',     name: 'Relic Lance', cat: 'Ship parts', in: { metal: 12, circuits: 6, relic: 3, forbidden: 2 }, out: { kind: 'part', id: 'relic-lance', n: 1 }, eng: 10, dock: true },
    { id: 'r-blackbox',  name: 'Black-Box Targeter', cat: 'Ship parts', in: { circuits: 8, forbidden: 3 }, out: { kind: 'part', id: 'blackbox', n: 1 }, eng: 8, dock: true },
    { id: 'r-weave',     name: 'Composite Weave Plating', cat: 'Ship parts', in: { metal: 14, plastic: 10, parts: 4 }, out: { kind: 'part', id: 'weave', n: 1 }, eng: 6, dock: true },
    { id: 'r-bulkhead',  name: 'False Bulkhead', cat: 'Ship parts', in: { metal: 8, parts: 4 }, out: { kind: 'part', id: 'bulkhead', n: 1 }, eng: 5, dock: true }
  ];
  // ---------- Craft-only ship parts ----------
  /**
   * Ship parts that can only be made from RECIPES (every recipe with out.kind 'part'). Same entry layout as
   * PARTS (see section 2); they are merged into PARTS below with craft: true so shops skip them.
   */
  const CRAFT_PARTS = [
    { id: 'relic-core', name: 'Relic Reactor Core', slot: 'system', tier: 4, cost: 600000, craft: true, bonus: { power: 4 }, desc: 'Draws on something that should not exist. +4 reactor capacity.' },
    { id: 'relic-lance', name: 'Relic Lance', slot: 'weapon', tier: 4, cost: 1200000, craft: true, dmg: 105, acc: 0.05, desc: 'A beam weapon grown, not built. It ignores some armour arguments.' },
    { id: 'blackbox', name: 'Black-Box Targeter', slot: 'system', tier: 4, cost: 500000, craft: true, acc: 0.1, bonus: { gunnery: 2 }, desc: 'Banned fire-control logic. +10% accuracy, +2 Gunnery.' },
    { id: 'weave', name: 'Composite Weave Plating', slot: 'plating', tier: 3, cost: 380000, craft: true, hull: 0.3, dr: 0.14, desc: 'Fabricated armour with better weight than anything on a shelf.' },
    { id: 'bulkhead', name: 'False Bulkhead', slot: 'utility', tier: 2, cost: 60000, craft: true, stealth: 0.55, desc: 'A hidden compartment that cuts the odds of customs finding contraband by more than half.' }
  ];
  // ---------- Extra shop parts ----------
  /**
   * Additional shop parts (smuggling and arming equipment), kept apart from the base list. Same entry layout as
   * PARTS; merged into PARTS below.
   */
  const SHOP_PARTS = [
    { id: 'stealth-hold', name: 'Smuggler’s Hold', slot: 'utility', tier: 2, cost: 85000, stealth: 0.45, desc: 'Shielded compartments behind fake panelling. Customs scans find less.' },
    { id: 'armory', name: 'Armoury Locker', slot: 'utility', tier: 2, cost: 48000, arm: 4, desc: 'Racks for up to four extra sidearms: arms spare crew in brawls and boarding.' }
  ];
  // ---------- Ship incidents ----------
  /**
   * Random events that can strike a ship in flight.
   * Entry: { id, name, w }
   *   id   incident key handled in game.js (the crew-related ones are injury, sick and scuffle; shift needs cargo)
   *   name label shown in the log
   *   w    relative weight in the random draw (higher is more common)
   */
  const INCIDENTS = [
    { id: 'surge',   name: 'Reactor surge',       w: 3 },
    { id: 'coolant', name: 'Coolant leak',        w: 3 },
    { id: 'fire',    name: 'Fire',                w: 3 },
    { id: 'misfire', name: 'Engine misfire',      w: 3 },
    { id: 'flicker', name: 'Shield flicker',      w: 3 },
    { id: 'shift',   name: 'Cargo shift',         w: 2 },
    { id: 'air',     name: 'Life-support fault',  w: 2 },
    { id: 'injury',  name: 'Crew accident',       w: 4 },
    { id: 'sick',    name: 'Illness aboard',      w: 1.5 },
    { id: 'scuffle', name: 'Crew scuffle',        w: 1.5 }
  ];

  // Merge the craft-only and extra shop parts into the main parts list.
  PARTS.push.apply(PARTS, CRAFT_PARTS.concat(SHOP_PARTS));

  // ======================================================================
  // 6. FACTION HULLS, STANDINGS AND PAINT
  // Ship variants unlocked by faction standing, standing tiers and rewards, paint styles and faction job flavours.
  // ======================================================================

  // ---------- Faction hull variants ----------
  /**
   * Faction variants of base ships, unlocked by standing with a faction.
   * Entry (array tuple): [name, baseHull, faction, minStanding, blurb, mods, reward?]
   *   name         new ship name, added to the ships table by game.js at load time
   *   baseHull     name of the ship it is derived from (must exist in data/game.js; otherwise the entry is skipped)
   *   faction      faction id that sells it
   *   minStanding  standing needed to buy it (20, 40 or 85, matching FAC_TIERS)
   *   blurb        one-line description
   *   mods         multipliers on the base ship: h hull, s shields, c cargo, f fuel, o outfit space, w weapon
   *                slots/strength, $ price; missing keys mean 1
   *   reward       1 for the flagship given as a tier reward (not sold); omitted for ships that can be bought
   * Price is rounded to the nearest 1000 credits by game.js.
   */
  const VARIANTS = [
    ['Sentinel', 'Gunboat', 'republic', 20, 'Navy-pattern picket boat: heavier plating, steadier guns.', { h: 1.25, s: 1.15, w: 1.1, $: 1.25 }],
    ['Pathfinder', 'Scout', 'republic', 40, 'A survey cutter with a long-range tank and a quiet reactor.', { f: 1.5, o: 1.2, h: 1.2, $: 1.2 }],
    ['Admiral’s Barge', 'Cruiser', 'republic', 85, 'The Republic’s ceremonial flagship: a cruiser refit with extra armour and a command suite.', { h: 1.2, s: 1.15, w: 1.1, o: 1.1, $: 1.3 }, 1],
    ['Ledger', 'Hauler II', 'syndicate', 20, 'A bonded hauler. More hold, more paperwork, better insurance.', { c: 1.25, h: 1.1, $: 1.2 }],
    ['Magnate', 'Clipper', 'syndicate', 40, 'A fast executive freighter with a gilded cabin and a fat hold.', { c: 1.4, s: 1.2, f: 1.2, $: 1.3 }],
    ['Consortium Flagship', 'Modified Argosy', 'syndicate', 85, 'A board-room on engines, armed to the teeth by corporate lawyers.', { h: 1.3, s: 1.3, w: 1.25, c: 1.8, $: 1.4 }, 1],
    ['Envoy', 'Bactrian', 'coalition', 20, 'A Coalition liaison hull, huge and over-engineered, built for long missions.', { f: 1.2, c: 0.8, h: 1.1, $: 0.9 }],
    ['Concord', 'Frigate', 'coalition', 40, 'A three-species frigate. Shielding first, guns second.', { s: 1.3, h: 1.15, $: 1.2 }],
    ['Triune Ark', 'Carrier', 'coalition', 85, 'A grand council vessel with berths for all three species.', { h: 1.25, s: 1.2, o: 1.15, c: 1.5, $: 1.3 }, 1],
    ['Tradewind', 'Clipper', 'hai', 20, 'A clan trader tuned for fuel economy and haggling.', { f: 1.4, c: 1.2, $: 1.1 }],
    ['Moonsail', 'Sparrow', 'hai', 40, 'A tiny, quick courier that clan runners swear by.', { f: 1.6, s: 1.25, c: 1.5, $: 1.3 }],
    ['Grand Sail', 'Star Queen', 'hai', 85, 'The Elder Clans’ show yacht. Slow to anger, quick to profit.', { c: 1.6, s: 1.3, f: 1.3, o: 1.2, $: 1.3 }, 1],
    ['Nomad', 'Argosy', 'wanderer', 20, 'A fleet-family freighter with rooms for the whole clan.', { c: 1.2, f: 1.25, h: 1.1, $: 1.15 }],
    ['Caravan', 'Freighter', 'wanderer', 40, 'Slow, huge and impossible to starve.', { c: 1.5, f: 1.6, h: 1.2, $: 1.2 }],
    ['Sky Cathedral', 'Behemoth', 'wanderer', 85, 'The Wanderers’ heaviest spire-ship, a home for ten thousand and a hold for ten thousand more.', { c: 1.3, h: 1.2, s: 1.3, w: 1.1, $: 1.4 }, 1],
    ['Duelist', 'Fury', 'successor', 20, 'A Successor fighter with showy guns and a thin skin.', { w: 1.3, s: 1.2, h: 0.9, $: 1.2 }],
    ['Cutlass', 'Raven', 'successor', 40, 'A raiding-class warship built to win duels at close range.', { w: 1.25, h: 1.15, s: 1.1, $: 1.25 }],
    ['Warlord', 'Leviathan', 'successor', 85, 'The heavy flagship of a Successor claimant.', { w: 1.25, h: 1.2, s: 1.2, $: 1.35 }, 1],
    ['Drift', 'Manta', 'bunrodea', 20, 'A sleek hull grown from alloy that “remembers” its shape.', { s: 1.25, f: 1.2, $: 1.15 }],
    ['Tide', 'Wasp', 'bunrodea', 40, 'A quick escort with an oversized shield core.', { s: 1.5, w: 1.1, $: 1.25 }],
    ['Undertow', 'Quicksilver', 'bunrodea', 85, 'A Bunrodea battlecruiser that swallows damage and returns it.', { s: 1.6, h: 1.4, w: 1.3, $: 1.6 }, 1],
    ['Dawn', 'Aerie', 'avgi', 20, 'A light gunship with an open, bright layout.', { w: 1.15, f: 1.2, $: 1.15 }],
    ['Zephyr', 'Falcon', 'avgi', 40, 'A swift Avgi cruiser with gently curved armour.', { h: 1.2, f: 1.3, w: 1.1, $: 1.2 }],
    ['Halcyon', 'Valkyrie', 'avgi', 85, 'A calm, deadly flagship that was never meant to fight.', { w: 1.3, s: 1.25, h: 1.2, $: 1.4 }, 1],
    ['Raider', 'Berserker', 'korath', 20, 'A Korath scout-raider. Cheap, fast, mean.', { w: 1.2, h: 1.1, c: 1.5, $: 1.1 }],
    ['Reaver', 'Firebird', 'korath', 40, 'A boarding warship with extra crew berths and a heavy prow.', { w: 1.25, h: 1.2, o: 1.1, $: 1.25 }],
    ['Warbringer', 'Sunder', 'korath', 85, 'A Korath war-leader’s ship. It was not built to be sold.', { w: 2.2, h: 1.6, s: 1.8, o: 1.5, $: 1.6 }, 1],
    ['Echo', 'Arrow', 'remnant', 20, 'A Remnant courier with strange, silent drives.', { f: 1.4, s: 1.3, $: 1.2 }],
    ['Resonance', 'Vanguard', 'remnant', 40, 'A heavy Remnant warship; its shields hum in odd frequencies.', { s: 1.4, h: 1.1, w: 1.1, $: 1.3 }],
    ['Lattice', 'Monitor', 'remnant', 85, 'An ancient flagship that rebuilds itself in the dark.', { h: 1.5, s: 1.6, w: 1.4, $: 1.6 }, 1],
    ['Lumen', 'Saber', 'quarg', 40, 'A borrowed Quarg hull, bright as a lantern.', { s: 1.5, h: 1.2, w: 1.15, $: 1.5 }],
    ['Tessellate', 'Roost', 'quarg', 85, 'A Quarg gift to someone they have decided to trust.', { s: 1.8, h: 1.4, w: 1.4, o: 1.3, $: 1.6 }, 1],
    ['Prospector', 'Mule', 'independent', 20, 'A free miner’s workhorse with a big hold and a bigger chip on its shoulder.', { c: 1.25, h: 1.2, $: 1.1 }],
    ['Wildcat', 'Scrapper', 'independent', 40, 'A hot-rodded junker.', { w: 1.8, s: 1.8, h: 1.5, f: 1.4, $: 1.8 }],
    ['Free Trader Queen', 'Container Transport', 'independent', 85, 'Every rivet signed by a different captain.', { c: 1.3, h: 1.2, s: 1.4, w: 1.4, $: 1.4 }, 1],
    ['Cutthroat', 'Headhunter', 'pirate', 20, 'A Marauder gunship, stripped for speed.', { w: 1.25, s: 0.9, $: 1.0 }],
    ['Corsair', 'Splinter', 'pirate', 40, 'A boarding raider with a battering prow.', { w: 1.2, h: 1.25, $: 1.15 }],
    ['Black Flag', 'Nest', 'pirate', 85, 'A Marauder admiral’s flagship, patched from a dozen kills.', { w: 1.5, h: 1.3, s: 1.3, $: 1.5 }, 1]
  ];
  // ---------- Faction standing tiers ----------
  /**
   * Standing tiers that unlock rewards.
   * Entry: { at, name, cr }
   *   at   standing needed to reach the tier (standing runs -100 to 100)
   *   name tier label shown on the faction page
   *   cr   one-time credit reward when the tier is claimed
   * Array order is tier order; tier 3 ('Ally') also unlocks the faction weapon in FAC_WEAPONS and tier 4 the flagship.
   */
  const FAC_TIERS = [{ at: 20, name: 'Associate', cr: 5000 }, { at: 40, name: 'Trusted', cr: 25000 }, { at: 60, name: 'Ally', cr: 90000 }, { at: 85, name: 'Exalted', cr: 300000 }];
  // ---------- Faction weapons ----------
  /**
   * The unique weapon each faction gives as a standing reward.
   * Entry, keyed by faction id (array tuple): [partId, name, dmg, acc, ion, desc]
   *   dmg damage per shot; acc accuracy bonus as a fraction; ion ion damage factor (0 for none, as in PARTS)
   * A PARTS entry (tier 4, craft: true, 900000 credits, fac set) is generated from each tuple below.
   */
  const FAC_WEAPONS = {
    republic: ['aegis-lance', 'Aegis Lance', 62, 0.05, 0, 'The Navy’s newest beam, issued to officers they trust.'],
    syndicate: ['auditor-cannon', 'Auditor Cannon', 58, 0.04, 0, 'A Syndicate cannon that settles disputes at a very favourable rate.'],
    coalition: ['concord-beam', 'Concord Beam', 52, 0.08, 0, 'Three-species fire control: unusually accurate.'],
    hai: ['clan-spear', 'Clan Spear', 48, 0.1, 0, 'A precise Hai beam. The clans say it “always finds its debt”.'],
    wanderer: ['hearthfire', 'Hearthfire Cannon', 66, 0, 0, 'A massive, loved cannon passed down fleet-families.'],
    successor: ['rapier', 'Duellist’s Rapier', 70, 0.04, 0, 'A Successor lance made for single combat.'],
    bunrodea: ['tidal-pulser', 'Tidal Pulser', 20, 0.06, 6, 'A Bunrodea disabler that rolls over shields like surf.'],
    avgi: ['dawnshard', 'Dawnshard', 56, 0.09, 0, 'A bright, slender Avgi beam.'],
    korath: ['maw-cannon', 'Maw Cannon', 80, 0, 0, 'Korath heavy artillery: ugly and enormous.'],
    remnant: ['echo-driver', 'Echo Driver', 45, 0.06, 3, 'A Remnant driver that shocks as it hits.'],
    quarg: ['lumen-emitter', 'Lumen Emitter', 75, 0.1, 0, 'Light made weapon. The Quarg do not explain.'],
    independent: ['persuader', 'Free Trader’s Persuader', 44, 0.06, 0, 'Reliable, patched, and legally ambiguous.'],
    pirate: ['black-flag-gun', 'Black Flag Gun', 72, 0, 0, 'A raider’s bruiser, stolen from an admiral.']
  };
  // Turn each faction weapon tuple into a PARTS entry.
  Object.keys(FAC_WEAPONS).forEach((f) => { const w = FAC_WEAPONS[f]; PARTS.push({ id: w[0], name: w[1], slot: 'weapon', tier: 4, cost: 900000, craft: true, fac: f, dmg: w[2], acc: w[3] || undefined, ion: w[4] || undefined, desc: w[5] }); });
  // ---------- Paint ----------
  /**
   * Default paint style for each faction's ships. Entry: factionId -> one of tint | stripe | twotone | hazard.
   * (game.js does not currently read it.)
   */
  const LIVERY = { republic: 'stripe', syndicate: 'twotone', coalition: 'tint', hai: 'twotone', wanderer: 'stripe', successor: 'hazard', bunrodea: 'tint', avgi: 'twotone', korath: 'hazard', remnant: 'tint', quarg: 'tint', independent: 'stripe', pirate: 'hazard' };
  /** Hex colours offered for custom ship paint. Plain array of strings. (game.js does not currently read it.) */
  const PAINT_COLORS = ['#5aa9ff', '#ff6b6b', '#7be08a', '#ffd25a', '#c08bff', '#ff9a4d', '#4ee0d0', '#e8eef8', '#22262e'];
  // ---------- Faction agent jobs ----------
  /**
   * The special job each faction's agent offers once you reach the first standing tier.
   * Entry, keyed by faction id (array tuple): [kind, title, payMultiplier]
   *   kind           bounty | cargo | explore | ferry; matches ROLES[].kind
   *   title          job name shown in the offer
   *   payMultiplier  reward factor relative to a normal job of that kind
   * Read by game.js when it generates the 'agent' contact in a bar.
   */
  const FAC_JOBS = { republic: ['bounty', 'Navy contract', 2.0], syndicate: ['cargo', 'Syndicate high-value freight', 2.3], coalition: ['explore', 'Coalition survey commission', 1.9], hai: ['ferry', 'Clan VIP charter', 2.1], wanderer: ['cargo', 'Fleet resupply', 1.9], successor: ['bounty', 'Claimant’s commission', 2.1], bunrodea: ['explore', 'Deep survey', 1.9], avgi: ['ferry', 'Avgi courier charter', 2.0], korath: ['bounty', 'War-leader’s order', 2.2], remnant: ['explore', 'Remnant survey', 2.0], quarg: ['ferry', 'Quarg escort', 2.2], independent: ['cargo', 'Free-trader consignment', 1.8], pirate: ['cargo', 'Smuggling run', 2.5] };

  // ======================================================================
  // 7. EXPORTS
  // Everything game.js can read from window.CONTENT.
  // ======================================================================

  return { VARIANTS, FAC_TIERS, FAC_WEAPONS, LIVERY, PAINT_COLORS, FAC_JOBS, MATS, CONVERT, GEAR, ITEMS, DRUGS, RECIPES, INCIDENTS, CREW_ROLES, TRAITS, ROOM_TYPES, SKILLS, PATHS, STARTERS, START_CREDITS, FACTIONS, REL_PAIRS, factionOfGov, PARTS, FIRST, LAST, ROLES, FACTION_CHAT,
    CREW_NAMES, BOUNTY_TITLES, BOUNTY_NAMES };
})();
