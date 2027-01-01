/* Void Trader: an Elite-style space trading RPG over Endless Sky / Naev open data.
 * Code: GPL-3.0-or-later. See CREDITS.md for data and art licenses.
 *
 * ARCHITECTURE
 *   One file, one async IIFE, no build step and no dependencies. It runs from file:// or any static server.
 *   index.html   page shell; element ids used here are listed in its comments.
 *   data/game.js generated data (systems, planets, ships, outfits, commodities) from Endless Sky and Naev.
 *   data/content.js hand-written content tables (CONTENT, aliased C below).
 *   audio.js     procedural sound effects and music (window.VTAudio).
 *   style.css    all styling; phone layout is toggled by body.mob.
 *
 * HOW THE GAME RUNS
 *   State    All persistent data lives in one object, S (section 4). It is autosaved to localStorage and is
 *            validated by sanitizeSave() on load, so every new state field needs a default in newState() and
 *            a check in sanitizeSave().
 *   Turns    The game is turn-based on a grid. Each move calls tick(), which advances time, moves NPCs and
 *            rolls encounters. A day is TICKS_PER_DAY ticks; longer waits go through passTime().
 *   Views    renderAll() redraws everything from S. HTML for panels is built as strings by *HTML() functions.
 *            Buttons carry data-act="name" plus data-* arguments.
 *   Input    One delegated click handler (perform(), section 17) switches on data-act and calls the matching
 *            game function. To add a button: emit it with abtn(), then add a case there.
 *   Dialogs  Encounters (combat, hails, customs, heists, brawls...) set the global enc and are drawn by
 *            renderModal() until endEncounter().
 *   Tests    window.__vtDebug() exposes internals for the browser tests; add new functions to it when a test
 *            needs them.
 *
 * CONVENTIONS
 *   - Sections below are numbered and sorted by topic; search for "// N. " or "// ---------- " to jump.
 *   - Top-level function declarations may be used before they appear; const/let tables must be defined
 *     before any code that runs at load time uses them (the order below satisfies this).
 *   - Every top-level function and table has a doc comment saying what it does and what it changes.
 *
 * TABLE OF CONTENTS
 *    1. CONSTANTS & TUNING
 *    2. UTILITIES
 *    3. GAME DATA
 *    4. GAME STATE AND SAVING
 *    5. DERIVED VALUES
 *    6. ECONOMY AND PORT SERVICES
 *    7. NAVIGATION, TIME AND THE LOCAL SYSTEM
 *    8. ENCOUNTERS AND COMBAT
 *    9. MISSIONS, CONTRACTS AND STANDING
 *   10. EXPLORATION AND STASHES
 *   11. WAR FRONTS
 *   12. CREW, THE DECK, MORALE AND UPKEEP
 *   13. PEOPLE AND MESSAGES
 *   14. INVENTORY: GEAR, ITEMS, DRUGS, MATERIALS, CRAFTING AND CARGO
 *   15. USER INTERFACE: PANELS AND DIALOGS
 *   16. CANVAS VIEWS: GALAXY MAP AND SYSTEM GRID
 *   17. LAYOUT AND INPUT
 *   18. BOOT
 */
'use strict';

(async function () {

  // ======================================================================
  // 1. CONSTANTS & TUNING
  // Balance knobs and fixed numbers. Change these first when tuning the game.
  // ======================================================================

  // ---------- Game constants and tuning knobs ----------

  /** This build's version. Keep it equal to the Android versionName and the GitHub release tag (without the v). */
  const VT_VERSION = '1.14.0';
  /** GitHub repository that releases are published to; the updater reads its latest release. */
  const VT_REPO = 'lionblaze55/void-trader';

  /**
   * Base fuel units burned per hyperspace jump.
   * jumpFuel() scales this down with fuel-efficiency parts, the pilot path and piloting skill (floor
   * of 40). Raising it makes travel costlier and tanks matter more.
   */
  const FUEL_PER_JUMP = 100;
  /**
   * Sell-price multiplier (0.82) when dumping goods in the system where they were bought.
   * Read by sellValue(); keeps buy-and-resell-in-place from being profitable.
   */
  const SAME_PORT_SELL = 0.82;      // sell multiplier for goods bought in this same port
  /**
   * Price slippage per ton traded (0.35%).
   * buyCost() raises the unit price by this fraction for each ton bought in one order; sellValue()
   * lowers it for each ton sold (never below 40%). Raising it punishes bulk trades.
   */
  const SLIP = 0.0035;               // price slippage per ton bought or sold
  /** Credits charged per fuel unit at the refuel service. */
  const REFUEL_PRICE = 3;            // credits per fuel unit
  /**
   * Alias for window.CONTENT, the hand-written data tables from data/content.js (parts, factions,
   * skills, paths, recipes, drugs, gear and so on).
   */
  const C = window.CONTENT;
  /** Credits a new career starts with (from CONTENT). */
  const START_CREDITS = C.START_CREDITS;
  /** Name of the ship (key into SHIPS) a new career starts in. */
  const START_SHIP = 'Shuttle';
  /** Name of the system (key into SYS) where a new career starts. */
  const START_SYSTEM = 'Sol';
  /** Name of the planet (key into PLN) where a new career starts docked. */
  const START_PLANET = 'Earth';
  /** localStorage key under which the game state S is autosaved and loaded. */
  const SAVE_KEY = 'voidtrader.v1';
  /**
   * Fraction (0.65) of a part's list price refunded when it is sold.
   * Also used by netWorth() to value installed and stored parts.
   */
  const OUTFIT_SELL = 0.65;          // fraction refunded when selling an outfit
  /** Fraction (0.6) of a ship's list price credited as trade-in value; see shipValue(). */
  const SHIP_TRADEIN = 0.6;          // fraction of list price for your old ship
  /** Number of grid moves (ticks) that make up one game day. */
  const TICKS_PER_DAY = 16;          // grid moves per game day
  /**
   * Distance in grid cells (Chebyshev) within which other ships are visible and their events are
   * reported.
   */
  const SCAN_RANGE = 10;             // cells at which ships are visible
  /** Distance in grid cells within which you can hail another ship. */
  const COMM_RANGE = 8;              // cells at which you can hail

  /**
   * Legacy map of government name to display colour. Not read anywhere; govColor() uses the faction
   * colours from CONTENT instead.
   */
  const GOV_COLORS_UNUSED = {
    Republic: '#5aa9ff', Syndicate: '#ffd25a', Pirate: '#ff5d5d', Coalition: '#7be08a',
    Hai: '#c08bff', Wanderer: '#ff9a4d', Successor: '#ff7ac8', Bunrodea: '#4ee0d0',
    'Bunrodea (Guard)': '#4ee0d0', Avgi: '#e0e07a', Korath: '#ff6b4d', Uninhabited: '#6b7488'
  };

  /**
   * Career rank ladder as [minimum net worth in credits, title] pairs in ascending order.
   * rank() returns the title of the highest threshold the player's net worth reaches.
   */
  const RANKS = [
    [0, 'Hauler'], [250e3, 'Peddler'], [600e3, 'Merchant'], [1.5e6, 'Trader'],
    [4e6, 'Magnate'], [10e6, 'Tycoon'], [25e6, 'ELITE']
  ];

  // ======================================================================
  // 2. UTILITIES
  // Pure helpers with no game knowledge: DOM, formatting, math, seeded randomness.
  // ======================================================================

  // ---------- DOM, formatting and math helpers ----------

  /**
   * Shorthand for document.querySelector; returns the first matching element or null.
   * @param s - CSS selector
   */
  const $ = (s) => document.querySelector(s);
  /**
   * Escape a value for safe insertion into HTML text or attribute values.
   * @param s - any value (converted to string)
   * @returns string with & < > " ' replaced by entities
   */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Format a number as a rounded integer with thousands separators (en-US). */
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  /** Format an amount as credits text, e.g. "12,500 cr". */
  const cr = (n) => fmt(n) + ' cr';
  /** Limit v to the range [a, b]. */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /**
   * Return a random float in [0, 1). Unseeded; wraps Math.random so it can be swapped in one place.
   */
  const rand = () => Math.random();
  /** Return a random integer between a and b, both inclusive. */
  const rint = (a, b) => a + Math.floor(rand() * (b - a + 1));
  /** Return a random element of an array (unseeded). */
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  /**
   * Play a named sound effect through window.VTAudio if it is loaded.
   * Errors and a missing audio module are ignored, since audio is optional.
   * @param n - sound name
   * @param o - optional play options such as { vol }
   */
  const sfx = (n, o) => { try { if (window.VTAudio) window.VTAudio.play(n, o); } catch (e) { /* audio is optional */ } };

  /**
   * Hash a string to a deterministic float in [0, 1].
   * FNV-style hash with a final avalanche step. Used for all repeatable randomness: stock selection,
   * price noise, procedural names.
   * @param str - the key to hash
   * @returns number in [0, 1]
   */
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967295;
  }

  /**
   * Smooth one-dimensional value noise keyed by a string.
   * Interpolates (smoothstep) between hash values at integer steps of t, so the output varies slowly
   * and repeatably over time. Used for market price drift.
   * @param key - noise stream name
   * @param t - position along the stream (may be fractional)
   * @returns number in [-1, 1]
   */
  function noise(key, t) {
    const i = Math.floor(t), f = t - i;
    const a = hash(key + '#' + i), b = hash(key + '#' + (i + 1));
    const s = f * f * (3 - 2 * f);
    return (a + (b - a) * s) * 2 - 1;
  }

  // ---------- Seeded random and picking helpers ----------

  /** Deterministic float in [0, 1] derived from a seed string and a tag. */
  const seeded = (seed, tag) => hash(seed + '|' + tag);
  /**
   * Pick an array element deterministically from a seed and tag (same inputs always give the same
   * element).
   */
  const seededPick = (arr, seed, tag) => arr[Math.floor(seeded(seed, tag) * arr.length) % arr.length];
  /** Pick an array element deterministically from a single seed string. */
  const pick2 = (arr, seed) => arr[Math.floor(hash(seed) * arr.length) % arr.length];

  /**
   * Create a seeded pseudo-random generator from a string key.
   * The generator is a mulberry32-style PRNG; each call to the returned function yields the next
   * float in [0, 1). Same key always gives the same sequence.
   * @param key - seed string
   * @returns function () => number in [0, 1)
   */
  function srng(key) {
    let a = Math.floor(hash(key) * 4294967295) >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ======================================================================
  // 3. GAME DATA
  // Load the generated Endless Sky / Naev data (data/game.js) and merge in
  // hand-written content (data/content.js).
  // ======================================================================

  // ---------- Loading and indexing the data tables ----------

  /**
   * The generated game data (systems, planets, ships, outfits, commodities).
   * Taken from window.GAME_DATA when data/game.js is loaded (works from disk); otherwise fetched
   * from data/game.json. If neither works, the page shows an error and the game does not start.
   */
  let G = window.GAME_DATA;      // data/game.js, works when opened from disk

  if (!G) {
    try {
      const r = await fetch('data/game.json');
      if (!r.ok) throw new Error(r.status);
      G = await r.json();
    } catch (e) {
      document.body.innerHTML = '<div style="padding:40px;font:16px system-ui;color:#ddd;max-width:560px">' +
        '<h2>Could not load game data</h2><p>data/game.js is missing or failed to load.</p></div>';
      return;
    }
  }

  /**
   * Shortcuts into the generated data: SYS = star systems by name, PLN = planets by name, SHIPS =
   * ship types by name, OUT = outfits, COMS = commodities by name.
   * SHIPS is mutated below to add the hand-written ship variants.
   */
  const SYS = G.systems, PLN = G.planets, SHIPS = G.ships, OUT = G.outfits, COMS = G.commodities;

  /** Ship parts from CONTENT indexed by part id. */
  const PART = {}; C.PARTS.forEach((p) => { PART[p.id] = p; });

  /** Factions from CONTENT indexed by faction id. */
  const FAC = {}; C.FACTIONS.forEach((f) => { FAC[f.id] = f; });

  /**
   * Register the hand-written ship variants in SHIPS.
   * Each CONTENT.VARIANTS row is [name, base ship, faction, minimum reputation, description, stat
   * multipliers, reward flag]. A variant copies its base ship and scales hull, shields, cargo, fuel,
   * outfit space, weapons and cost by the multipliers (keys h, s, c, f, o, w, $). Variants flagged
   * variant:true need standing with their faction to buy; reward variants are excluded from random
   * NPC spawns. Skipped if the base is missing or the name already exists.
   */
  C.VARIANTS.forEach((v) => {
    const b = SHIPS[v[1]], m = v[5]; if (!b || SHIPS[v[0]]) return;
    const mul = (x, k) => Math.max(1, Math.round(x * (m[k] || 1)));
    SHIPS[v[0]] = Object.assign({}, b, { hull: mul(b.hull, 'h'), shields: mul(b.shields, 's'), cargo: mul(b.cargo, 'c'), fuel: mul(b.fuel, 'f'), outfit: mul(b.outfit, 'o'), weapon: Math.max(b.weapon ? 1 : 0, Math.round(b.weapon * (m.w || 1))),
      cost: Math.round(b.cost * (m.$ || 1) / 1000) * 1000, desc: v[4], fac: v[2], minRep: v[3], reward: !!v[6], variant: true, baseHull: v[1] });
  });

  /** Captain skills from CONTENT indexed by skill id. */
  const SKILL = {}; C.SKILLS.forEach((k) => { SKILL[k.id] = k; });

  /** Captain career paths from CONTENT indexed by path id. */
  const PATH = {}; C.PATHS.forEach((p) => { PATH[p.id] = p; });

  /**
   * Ordered list of ship part slot categories. Also the display and sort order in the outfitter and
   * Ship tab.
   */
  const SLOT_TYPES = ['weapon', 'shield', 'engine', 'plating', 'utility', 'system'];
  /** Display name for each slot category in SLOT_TYPES. */
  const SLOT_LABEL = { weapon: 'Weapons', shield: 'Shield', engine: 'Engine', plating: 'Plating', utility: 'Utility', system: 'Systems' };
  /**
   * Symmetric faction relationship lookup built from CONTENT.REL_PAIRS, keyed "a|b".
   * Read through relOf().
   */
  const REL = {};

  C.REL_PAIRS.forEach(([a, b, v]) => { REL[a + '|' + b] = v; REL[b + '|' + a] = v; });

  /**
   * Return the relationship between two factions: 2 for the same faction, otherwise the REL value
   * (positive ally, negative enemy, 0 neutral).
   * Used by repChange() to spill standing changes onto allies and enemies.
   */
  const relOf = (a, b) => (a === b ? 2 : (REL[a + '|' + b] || 0));
  /** Return the display colour for a government name (grey for uninhabited or unknown). */
  const govColor = (g) => (g && g !== 'Uninhabited' ? FAC[C.factionOfGov(g)].color : '#6b7488');
  /**
   * Return the faction id that owns a system, or null if it is uninhabited or unknown.
   * Based on the system's current gov, which can change during play as fronts shift.
   */
  const sysFaction = (sys) => (SYS[sys] && SYS[sys].gov && SYS[sys].gov !== 'Uninhabited' ? C.factionOfGov(SYS[sys].gov) : null);
  /** List of all commodity names (keys of COMS). */
  const COM_NAMES = Object.keys(COMS);

  /**
   * Galaxy-average base price per commodity, keyed by commodity name.
   * Used to flag a local price as cheap or expensive. Computed once at load from systems that trade
   * the commodity, falling back to the midpoint of its low/high range.
   */
  const avgBase = {};

  COM_NAMES.forEach((c) => {
    let t = 0, n = 0;
    Object.values(SYS).forEach((s) => { if (s.trade[c]) { t += s.trade[c]; n++; } });
    avgBase[c] = n ? t / n : (COMS[c].low + COMS[c].high) / 2;
  });

  /**
   * Straight-line map distance between two systems by name (map units).
   * @param a - system name
   * @param b - system name
   */
  const dist = (a, b) => Math.hypot(SYS[a].x - SYS[b].x, SYS[a].y - SYS[b].y);
  /** Days a jump between two systems takes, at least 1 (map distance divided by 45, rounded). */
  const jumpDays = (a, b) => Math.max(1, Math.round(dist(a, b) / 45));

  // ======================================================================
  // 4. GAME STATE AND SAVING
  // The single persistent state object S: defaults, validation of loaded saves,
  // autosave, export and import.
  // ======================================================================

  // ---------- State object, defaults and save validation ----------

  /**
   * The persistent game state object (null until a career starts or is loaded).
   * Created by newState() or sanitizeSave(), saved to localStorage by save().
   */
  let S = null;                // persistent state
  /** Name of the system currently selected on the galaxy map. Not persisted. */
  let selected = START_SYSTEM; // map selection (not persisted)
  /**
   * Id of the currently open side-panel tab (for example 'market' or 'scanner'). Not persisted.
   */
  let tab = 'market';
  /** The active encounter (combat, boarding, hail and so on), or null. Not persisted. */
  let enc = null;              // active encounter (not persisted)
  /**
   * True while a modal must not be dismissed by the player (for example mid-encounter). Not
   * persisted.
   */
  let modalLocked = false;
  /** Timer id used to step along a plotted multi-jump route; cleared when a save is imported. */
  let routeTimer = null;

  /**
   * Build a fresh default game state for a new career.
   *
   * Also the template sanitizeSave() merges loaded saves onto, so every field a save may omit must
   * have a safe default here. Many fields are optional extras introduced after the original save
   * format.
   *
   * @returns a new state object (save version 6)
   */
  function newState() {
    return {
      // core: save version, calendar (day, ticks within day), credits, current system and planet
      v: 6, day: 1, ticks: 0, credits: START_CREDITS, system: START_SYSTEM, planet: START_PLANET,
      // underworld jobs: heat (0-10), jobs done, times caught, and job keys taken recently (key -> day)
      uw: { heat: 0, done: 0, caught: 0, taken: {} },
      tut: { step: -1, c0: 0, com: '', dest: '', planet: '', buy: 0, sell: 0, seen: [], lesson: null, tips: true },
      // world and misc: last-bought system per commodity, docked flag, grid position and heading
      // (radians), warrant level 0-3, per-system state, buried cash stashes, drug-dealing heat, craft
      // counts, recent brawl days, injury-until day, ironman flag, setbacks suffered, crew morale (0-100)
      // with its modifiers and mutiny state, pirate protection-until day, message inbox, loans
      boughtAt: {}, docked: true, pos: null, hd: 0, wanted: 0, sysState: {}, stash: {}, dheat: {}, craftN: {}, brawlLog: [], bruise: 0, iron: false, ruins: 0, mor: 70, mWin: 0, mLoss: 0, mFeast: 0, mSpice: 0, mHab: 0, mutDays: 0, mutPending: false, mBonus: -99, protect: 0, msgs: [], msgId: 0, loans: [],
      // ship: current hull type, hull points and fuel units
      ship: START_SHIP, hull: SHIPS[START_SHIP].hull, fuel: SHIPS[START_SHIP].fuel,
      // trade: tons by commodity, credits paid per commodity, player-caused price impact, last seen prices
      // per system, queued route (system names), death flag
      cargo: {}, paid: {}, market: {}, seen: {}, route: [], dead: false,
      // captain: name, career path, level, xp, unspent skill points, skill levels
      cap: { name: 'Captain', path: 'merchant', level: 1, xp: 0, points: 0, skills: baseSkills('merchant') },
      // faction standing (-100..100), fitted parts per slot type, parts in storage
      rep: {}, slots: makeSlots(START_SHIP), stock: [],
      // missions and people: active missions, completed count, next mission id, bar state, crew list and
      // next crew id, deck room state, known NPCs
      missions: [], done: 0, mid: 1, bar: {}, crew: [], cid: 0, deck: null, people: {},
      // inventory and world politics: materials, supplies, drugs and gear counts, equipped gear, active
      // drug buffs (days left), addiction, system ownership overrides, war fronts
      mat: {}, item: {}, drug: {}, gearInv: {}, gear: { side: null, armor: null, tool: null }, buff: {}, addict: {}, owner: {}, fronts: [],
      // auto-management switches and the tick of the last random incident
      auto: { on: false, power: true, crew: true, repair: true, med: true, items: true, craft: true, port: true }, lastInc: 0,
      // lifetime statistics
      stats: { jumps: 0, trades: 0, profit: 0, fights: 0, bestWorth: 0, missions: 0, boarded: 0 },
      log: []
    };
  }

  /**
   * Build a captain skill table for a career path.
   * Every skill id starts at 0, then the path's starting bonuses are applied.
   * @param pathId - key into PATH
   * @returns object mapping skill id to level
   */
  function baseSkills(pathId) {
    const o = {}; C.SKILLS.forEach((k) => { o[k.id] = 0; });
    const p = PATH[pathId];
    if (p) Object.keys(p.skills).forEach((k) => { o[k] = p.skills[k]; });
    return o;
  }

  /**
   * Return how many slots of each type a hull has.
   * Weapon and utility slots grow with the hull's weapon and outfit stats (1 to 6); shield, engine
   * and plating are always 1; big hulls (outfit 220+) get 2 system slots.
   * @param shipName - key into SHIPS
   * @returns object mapping slot type to count
   */
  function slotCounts(shipName) {
    const sh = SHIPS[shipName];
    return {
      weapon: clamp(1 + Math.floor(sh.weapon / 55), 1, 6), shield: 1, engine: 1, plating: 1,
      utility: clamp(1 + Math.floor(sh.outfit / 90), 1, 6), system: sh.outfit >= 220 ? 2 : 1
    };
  }

  /**
   * Create an empty slot layout (arrays of null) for a hull.
   * @param shipName - key into SHIPS
   * @returns object mapping slot type to an array of part ids, all null
   */
  function makeSlots(shipName) {
    const c = slotCounts(shipName), o = {};
    SLOT_TYPES.forEach((t) => { o[t] = new Array(c[t]).fill(null); });
    return o;
  }

  /**
   * Write the state S to localStorage under SAVE_KEY. Failures (storage disabled or full) are
   * ignored.
   */
  function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable */ } }

  /** True if v is a finite number. */
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  /** True if v is a non-null, non-array object. */
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

  /**
   * Validate and normalise untrusted save data into a clean state.
   *
   * Used by load() and importSaveText(). Starts from newState(), overlays the save, then re-checks
   * every field: numbers are clamped, unknown ids and malformed entries are dropped, lists are
   * truncated, and slots are rebuilt to match the current hull. Old saves are upgraded in place
   * (outfits become parts).
   *
   * @param s - parsed save data
   * @returns a clean state with v = 6
   * @throws Error with a readable reason if the data is not a save, the version is unknown, or the
   * system or ship no longer exists
   */
  function sanitizeSave(s) {
    if (!isObj(s)) throw new Error('not a save');
    if (s.v !== 1 && s.v !== 2 && s.v !== 3 && s.v !== 4 && s.v !== 5 && s.v !== 6) throw new Error('unknown save version');
    if (!SYS[s.system]) throw new Error('unknown system “' + s.system + '”');
    if (!SHIPS[s.ship]) throw new Error('unknown ship “' + s.ship + '”');
    // merge the save over the defaults, then fix up each field
    const base = newState();
    const o = Object.assign(base, s);
    if (s.v === 1) { o.docked = true; o.pos = null; }
    ['day', 'ticks', 'credits', 'hull', 'fuel', 'hd', 'wanted', 'done', 'mid'].forEach((k) => { if (!isNum(o[k])) o[k] = base[k]; });
    // core numbers: calendar, credits, warrant level (0-3) and fuel
    o.day = Math.max(1, Math.floor(o.day)); o.ticks = Math.max(0, Math.floor(o.ticks));
    o.credits = Math.max(0, o.credits);
    o.wanted = clamp(Math.round(o.wanted), 0, 3);
    o.fuel = clamp(o.fuel, 0, 1e5);
    // object-valued fields fall back to their defaults if malformed
    ['cargo', 'paid', 'market', 'seen', 'sysState', 'stats', 'rep', 'bar'].forEach((k) => { if (!isObj(o[k])) o[k] = base[k]; });
    o.craftN = {}; Object.keys(isObj(s.craftN) ? s.craftN : {}).forEach((k) => { if (C.RECIPES.some((r) => r.id === k) && isNum(s.craftN[k])) o.craftN[k] = clamp(Math.floor(s.craftN[k]), 0, 9999); });
    o.brawlLog = (Array.isArray(s.brawlLog) ? s.brawlLog : []).filter(isNum).slice(-30); o.bruise = isNum(s.bruise) ? s.bruise : 0;
    // morale and mutiny state (morale 0-100, win/loss modifiers, feast/spice/habit counters), then inbox,
    // loans, drug heat, stashes and per-system state
    o.mor = isNum(s.mor) ? clamp(s.mor, 0, 100) : 70; o.mWin = isNum(s.mWin) ? clamp(s.mWin, 0, 25) : 0; o.mLoss = isNum(s.mLoss) ? clamp(s.mLoss, 0, 30) : 0;
    o.mFeast = isNum(s.mFeast) ? clamp(Math.floor(s.mFeast), 0, 10) : 0; o.mSpice = isNum(s.mSpice) ? clamp(Math.floor(s.mSpice), 0, 15) : 0; o.mHab = isNum(s.mHab) ? clamp(s.mHab, 0, 100) : 0;
    o.mutDays = isNum(s.mutDays) ? clamp(Math.floor(s.mutDays), 0, 99) : 0; o.mutPending = !!s.mutPending; o.mBonus = isNum(s.mBonus) ? s.mBonus : -99; o.protect = isNum(s.protect) ? s.protect : 0;
    o.iron = !!s.iron; o.ruins = isNum(s.ruins) ? clamp(Math.floor(s.ruins), 0, 999) : 0;
    o.msgId = isNum(s.msgId) ? Math.floor(s.msgId) : 0; o.msgs = cleanMsgs(s.msgs);
    o.loans = (Array.isArray(s.loans) ? s.loans : []).filter((l) => isObj(l) && isNum(l.amt) && isNum(l.day) && typeof l.name === 'string').slice(0, 10).map((l) => ({ name: l.name.slice(0, 40), amt: clamp(Math.floor(l.amt), 0, 1e7), day: Math.floor(l.day), done: false }));
    { o.dheat = {};
      Object.keys(isObj(s.dheat) ? s.dheat : {}).slice(0, 80).forEach((k) => { const t = s.dheat[k]; if (isObj(t) && isNum(t.n) && isNum(t.day) && t.n > 0) o.dheat[String(k).slice(0, 90)] = { n: Math.min(5000, t.n), day: t.day }; });
    }
    { const cl = {};
      Object.keys(isObj(s.stash) ? s.stash : {}).slice(0, 12).forEach((k) => { const t = s.stash[k]; if (isObj(t) && SYS[t.sys] && typeof t.world === 'string' && isNum(t.amt) && t.amt >= 0) cl[String(k).slice(0, 80)] = { sys: t.sys, world: t.world.slice(0, 60), amt: Math.min(1e9, Math.floor(t.amt)), day: isNum(t.day) ? Math.max(0, Math.floor(t.day)) : o.day, deep: !!t.deep }; });
      o.stash = cl;
      Object.keys(o.sysState).forEach((k) => {
        const t = o.sysState[k];
        if (!isObj(t) || !SYS[k]) { delete o.sysState[k]; return; }
        ['used', 'charges', 'disc'].forEach((f) => { if (!isObj(t[f])) t[f] = {}; });
        if (!isNum(t.last)) t.last = 0;
        if (t.xp !== undefined) { if (!isObj(t.xp)) delete t.xp; else Object.keys(t.xp).forEach((xk) => { const q = t.xp[xk]; if (!isObj(q)) { delete t.xp[xk]; return; } ['looted', 'seen', 'open'].forEach((f) => { if (!isObj(q[f])) q[f] = {}; }); }); }
      }); }
    // route, log, cargo and ledger cleanup; drop commodities that no longer exist
    if (!Array.isArray(o.route)) o.route = [];
    o.route = o.route.filter((r) => typeof r === 'string' && SYS[r]);
    if (!Array.isArray(o.log)) o.log = [];
    o.log = o.log.filter((l) => isObj(l) && typeof l.text === 'string').slice(0, 80);
    Object.keys(o.cargo).forEach((c) => { if (!COM_NAMES.includes(c) || !isNum(o.cargo[c]) || o.cargo[c] <= 0) delete o.cargo[c]; });
    Object.keys(o.paid).forEach((c) => { if (!o.cargo[c] || !isNum(o.paid[c])) delete o.paid[c]; });
    o.stats = Object.assign(base.stats, o.stats);
    if (o.pos && !(isNum(o.pos.x) && isNum(o.pos.y))) o.pos = null;
    o.dead = !!o.dead; o.docked = !!o.docked;
    // captain: name, path, level (1-60), xp, points, skills (0-10 each), then faction standing (-100..100)
    // captain
    const c0 = isObj(s.cap) ? s.cap : {};
    o.cap = { name: String(c0.name || 'Captain').slice(0, 24), path: PATH[c0.path] ? c0.path : 'merchant',
      level: isNum(c0.level) ? clamp(Math.floor(c0.level), 1, 60) : 1, xp: isNum(c0.xp) ? Math.max(0, c0.xp) : 0,
      points: isNum(c0.points) ? clamp(Math.floor(c0.points), 0, 200) : 0, skills: baseSkills(PATH[c0.path] ? c0.path : 'merchant') };
    if (isObj(c0.skills)) C.SKILLS.forEach((k) => { if (isNum(c0.skills[k.id])) o.cap.skills[k.id] = clamp(Math.floor(c0.skills[k.id]), 0, 10); });
    Object.keys(o.rep).forEach((f) => { if (!FAC[f] || !isNum(o.rep[f])) delete o.rep[f]; else o.rep[f] = clamp(o.rep[f], -100, 100); });
    // rebuild slots to fit the hull, keeping only valid parts of the right slot type; then claims,
    // underworld data and enhancements
    // ship parts (older saves had outfits; turn those into parts)
    const want = slotCounts(o.ship);
    const slots = {};
    SLOT_TYPES.forEach((t) => {
      const given = isObj(s.slots) && Array.isArray(s.slots[t]) ? s.slots[t] : [];
      slots[t] = new Array(want[t]).fill(null).map((_, i) => (PART[given[i]] && PART[given[i]].slot === t ? given[i] : null));
    });
    o.slots = slots;
    o.claims = {}; if (isObj(s.claims)) Object.keys(s.claims).forEach((k) => { const [f, i] = k.split(':'); if (C.FACTIONS.some((x) => x.id === f) && +i >= 1 && +i <= 4 && s.claims[k]) o.claims[k] = 1; });
    o.msgs = (o.msgs || []).filter((m) => m.from !== 'News wire');
    o.boughtAt = {}; if (isObj(s.boughtAt)) Object.keys(s.boughtAt).slice(0, 40).forEach((k) => { if (typeof s.boughtAt[k] === 'string' && SYS[s.boughtAt[k]]) o.boughtAt[k] = s.boughtAt[k]; });
    o.uw = { heat: isNum(s.uw && s.uw.heat) ? clamp(s.uw.heat, 0, 10) : 0, done: isNum(s.uw && s.uw.done) ? Math.max(0, Math.floor(s.uw.done)) : 0, caught: isNum(s.uw && s.uw.caught) ? Math.max(0, Math.floor(s.uw.caught)) : 0, taken: {} };
    if (s.uw && isObj(s.uw.taken)) Object.keys(s.uw.taken).slice(0, 60).forEach((k) => { if (isNum(s.uw.taken[k])) o.uw.taken[String(k).slice(0, 80)] = s.uw.taken[k]; });
    // tutorial progress: an unknown destination or commodity (data changed) ends the run
    const tt = isObj(s.tut) ? s.tut : {};
    o.tut = { step: isNum(tt.step) ? Math.floor(tt.step) : -1, c0: isNum(tt.c0) ? tt.c0 : 0, com: COM_NAMES.includes(tt.com) ? tt.com : '', dest: SYS[tt.dest] ? tt.dest : '',
      planet: typeof tt.planet === 'string' ? tt.planet.slice(0, 60) : '', buy: isNum(tt.buy) ? tt.buy : 0, sell: isNum(tt.sell) ? tt.sell : 0,
      seen: Array.isArray(tt.seen) ? tt.seen.filter((k) => typeof k === 'string').slice(0, 20) : [], lesson: null, tips: tt.tips !== false };
    if (!o.tut.com || !o.tut.dest) o.tut.step = -1;
    // saves from before the tutorial existed: treat their lessons as already learned
    if (!isObj(s.tut)) o.tut.seen = ['fight', 'contract', 'customs', 'lowfuel'];
    o.enh = {};
    if (isObj(s.enh)) Object.keys(s.enh).forEach((k) => { const [t, i] = k.split(':'), e = s.enh[k]; if (slots[t] && isObj(e) && e.id === slots[t][+i] && e.id) o.enh[k] = { id: e.id, lvl: clamp(Math.floor(+e.lvl || 0), 1, 3) }; });
    o.stock = (Array.isArray(s.stock) ? s.stock : []).filter((id) => PART[id]).slice(0, 80);
    // legacy upgrade: convert old outfit counts into parts, fitting them or sending them to storage
    if (isObj(s.outfits)) {
      const legacy = { 'Cargo Expansion': 'cargo-exp', 'Fuel Pod': 'fuel-pod', 'Ramscoop': 'ramscoop', 'Catalytic Ramscoop': 'cat-ramscoop',
        'D14-RN Shield Generator': 'd14', 'D23-QP Shield Generator': 'd23', 'D41-HY Shield Generator': 'd41', 'D67-TM Shield Generator': 'd67', 'D94-YV Shield Generator': 'd94' };
      Object.keys(s.outfits).forEach((n) => {
        const id = legacy[n]; if (!id) return;
        for (let k = 0; k < (s.outfits[n] | 0); k++) {
          const arr = o.slots[PART[id].slot], at = arr.indexOf(null);
          if (at >= 0) arr[at] = id; else o.stock.push(id);
        }
      });
    }
    delete o.outfits;
    // keep at most 12 well-formed missions
    // missions
    o.missions = (Array.isArray(s.missions) ? s.missions : []).filter((m) => isObj(m) && typeof m.id === 'number' && typeof m.type === 'string' &&
      isObj(m.to) && SYS[m.to.sys]).slice(0, 12);
    o.v = 6;
    // crew (max 80), deck room state and known people, each field validated and clamped
    // crew, deck state and people you know (all optional in older saves)
    o.cid = isNum(s.cid) ? Math.max(0, Math.floor(s.cid)) : 0;
    o.crew = (Array.isArray(s.crew) ? s.crew : []).filter((c) => isObj(c) && C.CREW_ROLES[c.role] && typeof c.name === 'string').slice(0, 80).map((c, i) => ({
      id: isNum(c.id) ? c.id : o.cid + i + 1, name: String(c.name).slice(0, 30), role: c.role, lvl: clamp(Math.floor(+c.lvl || 1), 1, 5),
      trait: C.TRAITS[c.trait] ? c.trait : 'steady', hp: clamp(+c.hp || 100, 1, 100), post: typeof c.post === 'string' ? c.post.slice(0, 6) : null,
      loy: clamp(isNum(c.loy) ? c.loy : 80, 1, 100), slave: !!c.slave, wage: c.slave ? 0 : clamp(Math.round(+c.wage || 40), 5, 400) }));
    o.cid = Math.max(o.cid, ...o.crew.map((c) => c.id), 0);
    o.deck = isObj(s.deck) && typeof s.deck.ship === 'string' && isObj(s.deck.r) ? { ship: s.deck.ship, cap: typeof s.deck.cap === 'string' ? s.deck.cap.slice(0, 6) : 'br', r: {} } : null;
    if (o.deck) Object.keys(s.deck.r).slice(0, 40).forEach((k) => { const r = s.deck.r[k]; if (isObj(r)) o.deck.r[k.slice(0, 6)] = { hp: clamp(+r.hp || 0, 0, 100), pw: clamp(Math.floor(+r.pw || 0), 0, 3), br: clamp(Math.floor(+r.br || 0), 0, 3) }; });
    o.people = {};
    if (isObj(s.people)) Object.keys(s.people).slice(0, 80).forEach((k) => {
      const q = s.people[k]; if (!isObj(q) || !SYS[q.sys]) return;
      o.people[k.slice(0, 100)] = { name: String(q.name || '?').slice(0, 30), role: C.ROLES[q.role] ? q.role : 'trader', fac: FAC[q.fac] ? q.fac : 'independent', sys: q.sys, planet: String(q.planet || '').slice(0, 40), rel: clamp(+q.rel || 0, -100, 100), seed: String(q.seed || '').slice(0, 60), dead: !!q.dead, cool: isNum(q.cool) ? q.cool : 0, fav: isNum(q.fav) ? q.fav : 0 };
    });
    // gear, materials, drugs, fronts, auto-management
    const cntMap = (src, valid, max) => { const out = {}; if (isObj(src)) Object.keys(src).forEach((k) => { if (valid(k) && isNum(src[k]) && src[k] >= 1) out[k] = Math.min(max, Math.floor(src[k])); }); return out; };
    // inventories, equipped gear, buffs, addiction, system ownership, war fronts and auto-management
    // settings
    o.mat = cntMap(s.mat, (k) => !!MAT[k], 9999); o.item = cntMap(s.item, (k) => !!ITEM[k], 999);
    o.drug = cntMap(s.drug, (k) => !!DRUG[k], 999); o.gearInv = cntMap(s.gearInv, (k) => !!GEARD[k], 99);
    o.gear = { side: null, armor: null, tool: null };
    if (isObj(s.gear)) ['side', 'armor', 'tool'].forEach((sl) => { if (GEARD[s.gear[sl]] && GEARD[s.gear[sl]].slot === sl) o.gear[sl] = s.gear[sl]; });
    o.buff = {}; if (isObj(s.buff)) Object.keys(s.buff).forEach((k) => { if (DRUG[k] && isNum(s.buff[k]) && s.buff[k] > 0) o.buff[k] = Math.min(200, Math.floor(s.buff[k])); });
    o.addict = {}; if (isObj(s.addict)) Object.keys(s.addict).forEach((k) => { const a = s.addict[k]; if (DRUG[k] && isObj(a) && isNum(a.lvl) && a.lvl > 0) o.addict[k] = { lvl: clamp(a.lvl, 0, 100), last: isNum(a.last) ? Math.max(0, Math.floor(a.last)) : 0 }; });
    o.owner = {}; if (isObj(s.owner)) Object.keys(s.owner).slice(0, 400).forEach((k) => { if (SYS[k] && typeof s.owner[k] === 'string' && KNOWN_GOV.has(s.owner[k])) o.owner[k] = s.owner[k]; });
    o.fronts = (Array.isArray(s.fronts) ? s.fronts : []).filter((f) => isObj(f) && SYS[f.sys] && (f.kind === 'war' || f.kind === 'skirmish') && FAC[f.a] && FAC[f.b] && f.a !== f.b).slice(0, 20)
      .map((f) => ({ sys: f.sys, kind: f.kind, a: f.a, b: f.b, ctl: isNum(f.ctl) ? clamp(f.ctl, 1, 99) : 50 }));
    const a0 = isObj(s.auto) ? s.auto : {};
    o.auto = { on: !!a0.on, power: a0.power !== false, crew: a0.crew !== false, repair: a0.repair !== false, med: a0.med !== false, items: a0.items !== false, craft: a0.craft !== false, port: a0.port !== false };
    o.lastInc = isNum(s.lastInc) ? Math.max(0, Math.floor(s.lastInc)) : 0;
    // finally cap hull points at the maximum for the rebuilt ship
    o.hull = clamp(o.hull, 0, hullMaxFor(o));
    return o;
  }

  /**
   * Read and validate the saved game from localStorage.
   * @returns a clean state, or null if there is no save or it is invalid
   */
  function load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      return sanitizeSave(JSON.parse(raw));
    } catch (e) { return null; }
  }

  // ---------- Save files: autosave, export and import ----------

  /** Format tag written into exported save files and checked on import. */
  const SAVE_FORMAT = 'void-trader-save';

  /**
   * Download the current state as a JSON file (void-trader-day<N>-<date>.json).
   * Wraps S in a payload with a format tag, summary line and timestamp, then triggers a browser
   * download via a temporary link. Shows a toast. Does nothing if no game is loaded.
   */
  function exportSave() {
    if (!S) return;
    const payload = { format: SAVE_FORMAT, version: 3, exported: new Date().toISOString(), summary: S.ship + ' · ' + S.system + ' · day ' + S.day + ' · ' + fmt(S.credits) + ' cr', state: S };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = URL.createObjectURL(blob);
    a.download = 'void-trader-day' + S.day + '-' + stamp + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Save exported.');
  }

  /**
   * Validate imported save text and open a confirmation modal.
   * Accepts either an exported file (with the format tag) or a bare state. On success the clean
   * state is held in pendingImport and the modal's Import button (data-act importgo) calls
   * applyImport(). On failure a toast shows the reason.
   * @param text - contents of the chosen file
   */
  function importSaveText(text) {
    let st;
    try {
      const data = JSON.parse(text);
      st = sanitizeSave(data && data.format === SAVE_FORMAT ? data.state : data);
    } catch (e) {
      toast('Could not import: ' + (e && e.message ? e.message : 'invalid file') + '.');
      return;
    }
    openModal('<h2>Import this save?</h2><div class="box"><b>' + esc(st.ship) + '</b> at ' + esc(st.system) + '<br>Day ' + st.day + ' · ' + fmt(st.credits) + ' cr · ' + st.stats.jumps + ' jumps</div>' +
      '<p>This replaces your current career.</p><div class="actions"><button class="btn go" data-act="importgo">Import</button><button class="btn" data-act="closemodal">Cancel</button></div>');
    pendingImport = st;
  }

  /** Validated save awaiting the player's confirmation in the import modal, or null. */
  let pendingImport = null;

  /**
   * Replace the current career with the confirmed pendingImport.
   * Stops routes, autopilot and any encounter, swaps S, rebuilds the world, re-enters the saved
   * system at the saved position (or the planet if docked), opens the right tab, logs, saves and
   * redraws. If the imported career is dead it goes straight to the game-over screen.
   */
  function applyImport() {
    if (!pendingImport) return;
    const st = pendingImport; pendingImport = null;
    clearTimeout(routeTimer); cancelAp();
    enc = null; modalLocked = false;
    S = st; worldInit(); selected = S.system; mainView = 'system';
    $('#intro').hidden = true; intro = null;
    const g = SYS[S.system].grid;
    let start = S.pos && Math.abs(S.pos.x) < g.rc && Math.abs(S.pos.y) < g.rc ? S.pos : null;
    if (S.docked) {
      const spot = planetCell(S.system, S.planet);
      if (spot.name && PLN[spot.name]) { S.planet = spot.name; start = { x: spot.x, y: spot.y }; } else S.docked = false;
    }
    enterSystem(S.system, start || { x: g.rc - 1, y: 0 });
    tab = S.docked ? 'market' : 'scanner';
    addLog('Save imported.');
    save(); closeModal(); applyView(); centerOnShip(true);
    if (S.dead) { gameOver(); return; }
    toast('Save imported.');
  }

  /**
   * Add a line to the captain's log (newest first, capped at 80 entries), stamped with the current
   * day.
   * @param text - log message
   */
  function addLog(text) {
    S.log.unshift({ day: S.day, text });
    if (S.log.length > 80) S.log.length = 80;
  }

  // ======================================================================
  // 5. DERIVED VALUES
  // Numbers computed from the state: ship stats, captain skills and faction
  // standing.
  // ======================================================================

  // ---------- Ship values: hull, cargo, fuel, part totals ----------

  /** Return the hull type record (entry in SHIPS) of the player's current ship. */
  const ship = () => SHIPS[S.ship];
  /**
   * List the ids of all parts fitted in a state's slots, flattened across slot types.
   * @param st - state object
   */
  const installedIds = (st) => { const out = []; SLOT_TYPES.forEach((t) => (st.slots[t] || []).forEach((id) => { if (id) out.push(id); })); return out; };
  /**
   * Enhancement level (0-3) of the part in a given slot, or 0 if none or the record is stale.
   * @param st - state object
   * @param t - slot type
   * @param i - slot index
   */
  const enhLvl = (st, t, i) => { const e = st.enh && st.enh[t + ':' + i]; return e && e.id === (st.slots[t] || [])[i] ? e.lvl : 0; };
  /**
   * Sum a numeric stat over all fitted parts, with each part boosted by 12% per enhancement level.
   * @param key - part property name (e.g. 'cargo', 'fuel', 'shield', 'dmg')
   * @param st - state to inspect (defaults to S; may be a hypothetical { ship, slots, cap })
   */
  const partSum = (key, st) => { st = st || S; let tot = 0; SLOT_TYPES.forEach((t) => (st.slots[t] || []).forEach((id, i) => { if (id) { const v = PART[id][key]; if (typeof v === 'number') tot += v * (1 + 0.12 * enhLvl(st, t, i)); } })); return tot; };
  /**
   * Maximum hull points for a state: hull base scaled by plating parts and 2% per engineering skill
   * level.
   * @param st - state object
   */
  const hullMaxFor = (st) => Math.round(SHIPS[st.ship].hull * (1 + partSum('hull', st)) * (1 + 0.02 * ((st.cap && st.cap.skills.engineering) || 0)));
  /** Maximum hull points of the current ship. */
  const hullMax = () => hullMaxFor(S);
  /** Total hold capacity in tons: hull cargo plus cargo parts. */
  const cargoCap = () => ship().cargo + partSum('cargo');
  /** Fuel tank capacity in fuel units: hull fuel plus fuel parts. */
  const fuelCap = () => ship().fuel + partSum('fuel');
  /** Tons of hold space reserved by active missions. */
  const missionHold = () => (S.missions || []).reduce((t, m) => t + (m.hold || 0), 0);
  /** Tons of hold in use: commodities, mission freight and carried inventory weight. */
  const cargoUsed = () => Object.values(S.cargo).reduce((t, v) => t + v, 0) + missionHold() + invWeight();
  /** Free hold space in tons (can be negative if parts were removed). */
  const cargoFree = () => cargoCap() - cargoUsed();
  /** Total shield-generator bonus from fitted parts. */
  const shieldGen = () => partSum('shield');
  /**
   * Maximum shield points: hull base scaled by shield parts (capped at +150%) and the shield group's
   * crew efficiency (clamped 0.25 to 1.6).
   */
  const shieldMax = () => Math.round(ship().shields * (1 + Math.min(1.5, 0.5 * shieldGen())) * clamp(groupEff('shield'), 0.25, 1.6));
  /** Fuel regeneration from ramscoop parts (capped at 70). */
  const ramRegen = () => Math.min(70, partSum('ramscoop') * 12);
  /** Ship weapon strength: hull weapon rating plus damage parts. */
  const weaponPower = () => ship().weapon + partSum('dmg');
  /**
   * Boarding and hand-to-hand strength: hull crew, crew parts, crew strength and equipped gear
   * attack and defence.
   */
  const crewPower = () => (ship().crew || 1) + partSum('crew') + Math.round(crewStrength() + gAtk() * 0.4 + gDef() * 0.3);
  /**
   * Fuel units one jump costs right now.
   * FUEL_PER_JUMP reduced by fuel-efficiency parts, the pilot path (-10%) and piloting skill (-1%
   * per level), total reduction capped at 55% and cost floored at 40.
   */
  const jumpFuel = () => Math.max(40, Math.round(FUEL_PER_JUMP * (1 - Math.min(0.55, partSum('fuelEff') + (isPath('pilot') ? 0.1 : 0) + 0.01 * skill('piloting')))));
  /** Current hull as a fraction (0-1) of the maximum. */
  const hullFrac = () => S.hull / hullMax();
  /**
   * Trade-in value of a ship in credits: list price times SHIP_TRADEIN, scaled from 40% (wrecked) to
   * 100% (undamaged) by hull condition.
   * @param name - ship type
   * @param hullF - hull fraction 0-1 (omit for undamaged)
   */
  const shipValue = (name, hullF) => SHIPS[name].cost * SHIP_TRADEIN * (0.4 + 0.6 * (hullF == null ? 1 : hullF));
  /**
   * Credits needed to fully repair hull and deck rooms.
   * Hull part scales with damage and ship price; engineering skill and local standing reduce it;
   * adds deckRepairCost().
   */
  const repairCost = () => Math.ceil((hullMax() - S.hull) / hullMax() * ship().cost * 0.12 * (1 - 0.04 * skill('engineering')) * (1 - repMod() * 0.5)) + deckRepairCost();

  /**
   * Credits to repair damaged deck rooms (hp loss and breaches), discounted by engineering skill.
   * Returns 0 if there is no crew or slot data.
   */
  function deckRepairCost() {
    if (!S.crew || !S.slots) return 0;
    let pts = 0; Object.values(ensureDeck().r).forEach((st) => { pts += (100 - st.hp) / 100 + st.br * 0.8; });
    return Math.ceil(pts * ship().cost * 0.006 * (1 - 0.04 * skill('engineering')));
  }

  // ---------- Captain skills and career paths ----------

  /** True if the captain follows the given career path (false if no game is loaded). */
  const isPath = (id) => !!S && !!S.cap && S.cap.path === id;
  /** The captain's trained level of a skill, without part, drug or withdrawal modifiers. */
  const skillRaw = (id) => (S && S.cap && S.cap.skills[id]) || 0;
  /**
   * Effective level of a captain skill (0-14).
   * Trained level plus part bonuses plus drug buffs, minus the withdrawal penalty. Use this, not
   * skillRaw(), for gameplay effects.
   */
  const skill = (id) => (S && S.cap ? Math.max(0, Math.min(14, skillRaw(id) + partSum2(id) + drugBonus(id)) - withdrawPen()) : 0);

  /** Sum of skill bonuses granted by fitted parts for one skill id. */
  function partSum2(id) { return installedIds(S).reduce((t, pid) => t + ((PART[pid].bonus && PART[pid].bonus[id]) || 0), 0); }

  /** Experience required to advance from the given captain level to the next. */
  const xpNeed = (lvl) => Math.round(90 * Math.pow(lvl, 1.45));

  /**
   * Award captain experience and handle level-ups.
   * Adds to S.cap.xp; each level gained gives 2 skill points (max level 60), then logs, shows a
   * toast and plays a sound. Does not save or render.
   * @param n - xp amount (rounded; ignored if not positive)
   * @param why - source label (currently unused)
   */
  function gainXp(n, why) {
    n = Math.round(n);
    if (n <= 0 || !S || !S.cap) return;
    S.cap.xp += n;
    let up = 0;
    while (S.cap.xp >= xpNeed(S.cap.level) && S.cap.level < 60) { S.cap.xp -= xpNeed(S.cap.level); S.cap.level++; S.cap.points += 2; up++; }
    if (up) {
      addLog('Captain level ' + S.cap.level + '! ' + S.cap.points + ' skill points to spend.');
      toast('Level up! Captain level ' + S.cap.level + ' · open the Captain tab to spend skill points.');
      sfx('levelup');
    }
  }

  /**
   * Spend one skill point on a skill (max level 10), then save and re-render. Called from the
   * Captain tab.
   * @param id - skill id
   */
  function spendPoint(id) {
    if (!SKILL[id] || S.cap.points <= 0 || S.cap.skills[id] >= 10) return;
    S.cap.skills[id]++; S.cap.points--;
    save(); renderAll();
  }

  // ---------- Faction standing (reputation) ----------

  /** Standing (-100 to 100) with a faction, 0 if unknown. */
  const rep = (f) => (S && S.rep && S.rep[f]) || 0;
  /** Name of the standing tier for a reputation value, from Hostile to Allied. */
  const repTier = (r) => (r <= -60 ? 'Hostile' : r <= -30 ? 'Hated' : r <= -10 ? 'Wary' : r < 10 ? 'Neutral' : r < 30 ? 'Friendly' : r < 60 ? 'Trusted' : 'Allied');
  /** CSS colour variable for a reputation value (bad, amber, dim or good). */
  const repColor = (r) => (r <= -30 ? 'var(--bad)' : r <= -10 ? 'var(--amber)' : r < 10 ? 'var(--dim)' : 'var(--good)');
  /** Faction id of the current system's owner, or null. */
  const localFac = () => sysFaction(S.system);

  /**
   * Price modifier from standing with the local faction: from -0.08 (hated) to +0.08 (allied), 0 in
   * unowned space.
   */
  const repMod = () => { const f = localFac(); return f ? clamp(rep(f) / 100, -1, 1) * 0.08 : 0; };

  /**
   * Change standing with a faction and let its allies and enemies react.
   *
   * Gains are boosted by diplomacy skill and losses softened by it. Other factions shift by 20% of
   * the change times their relationship to the target. Shows a toast and log line unless quiet or
   * the change is under 1.
   *
   * @param f - faction id
   * @param d - raw change in standing points
   * @param why - optional reason shown in the message
   * @param quiet - true to suppress toast and log
   * @returns actual change applied to faction f after clamping
   */
  function repChange(f, d, why, quiet) {
    if (!FAC[f] || !d) return 0;
    d = d > 0 ? d * (1 + 0.08 * skill('diplomacy')) : d * Math.max(0.5, 1 - 0.04 * skill('diplomacy'));
    const apply = (id, delta) => {
      const before = rep(id);
      S.rep[id] = clamp(before + delta, -100, 100);
      return S.rep[id] - before;
    };
    // apply to the target faction, then spill over to related factions
    const got = apply(f, d);
    // allies and enemies of that faction react a little
    C.FACTIONS.forEach((g) => {
      if (g.id === f) return;
      const r = relOf(f, g.id);
      if (r) apply(g.id, d * r * 0.2);
    });
    // report the change to the player
    if (!quiet && Math.abs(got) >= 1) {
      const msg = FAC[f].name + ' ' + (got > 0 ? '+' : '') + Math.round(got) + (why ? ' (' + why + ')' : '');
      toast(msg); addLog('Standing: ' + msg);
    }
    return got;
  }

  /**
   * Multiplier on commodity purchase prices from local standing and trading skill (below 1 is
   * cheaper).
   */
  const buyMul = () => (1 - repMod()) * (1 - 0.005 * skill('trading'));
  /**
   * Multiplier on commodity sale prices from local standing, trading skill and a 3% merchant-path
   * bonus.
   */
  const sellMul = () => (1 + repMod() * 0.75) * (1 + 0.005 * skill('trading')) * (isPath('merchant') ? 1.03 : 1);
  /** Price in credits of a ship part after the local standing discount. */
  const partCost = (p) => Math.round(p.cost * (1 - repMod()));

  /**
   * Total net worth in credits: cash, ship trade-in value, cargo cost basis, parts (fitted and
   * stored) at resale value, and buried stashes.
   */
  function netWorth() {
    let w = S.credits + shipValue(S.ship, hullFrac());
    Object.entries(S.cargo).forEach(([c, t]) => { w += (S.paid[c] || 0) * (t > 0 ? 1 : 0); });
    installedIds(S).concat(S.stock).forEach((id) => { w += PART[id].cost * OUTFIT_SELL; });
    w += stashTotal();
    return w;
  }

  /** Return the player's rank title from the RANKS table based on net worth. */
  function rank() {
    const w = netWorth();
    let r = RANKS[0][1];
    RANKS.forEach(([t, n]) => { if (w >= t) r = n; });
    return r;
  }

  // ======================================================================
  // 6. ECONOMY AND PORT SERVICES
  // Commodity markets, buying ships and parts, the Outfitter and Dealers screens.
  // ======================================================================

  // ---------- Commodity markets: prices, buying and selling ----------

  /**
   * Player-caused price impact for a commodity in a system on a given day, as a fraction of base
   * price.
   * The stored impact decays by 7% per day.
   * @param sys - system name
   * @param com - commodity name
   * @param day - game day
   */
  function impactAt(sys, com, day) {
    const m = S.market[sys + '|' + com];
    if (!m) return 0;
    return m.v * Math.pow(0.93, Math.max(0, day - m.day));
  }

  /**
   * Unit price of a commodity in a system on a day, in credits (0 if not traded there, minimum 10).
   * Base price modified by slow noise (+/-22%) and the player's decayed market impact.
   * @param sys - system name
   * @param com - commodity name
   * @param day - game day
   */
  function priceAt(sys, com, day) {
    const base = SYS[sys].trade[com];
    if (!base) return 0;
    const n = noise(sys + '|' + com, day / 9);
    return Math.max(10, Math.round(base * (1 + 0.22 * n + impactAt(sys, com, day))));
  }

  /** Current unit price of a commodity in the current system today. */
  const price = (com) => priceAt(S.system, com, S.day);

  /**
   * Record player market impact: shift the local price of a commodity by a fraction of base price
   * (clamped -50% to +60%), stored in S.market with today's date.
   * @param com - commodity name
   * @param delta - change in price fraction (positive after buying, negative after selling)
   */
  function nudge(com, delta) {
    const k = S.system + '|' + com;
    const cur = impactAt(S.system, com, S.day);
    S.market[k] = { v: clamp(cur + delta, -0.5, 0.6), day: S.day };
  }

  /**
   * Total credits to buy n tons of a commodity here, including standing and skill modifiers and
   * per-ton slippage.
   * @param com - commodity name
   * @param n - tons
   */
  function buyCost(com, n) {
    const p0 = price(com); let t = 0;
    for (let i = 0; i < n; i++) t += Math.round(p0 * buyMul() * (1 + SLIP * i));
    return t;
  }

  /**
   * Total credits received for selling n tons of a commodity here.
   * Includes the SAME_PORT_SELL penalty if the goods were bought in this system, plus per-ton
   * slippage.
   * @param com - commodity name
   * @param n - tons
   */
  function sellValue(com, n) {
    const p0 = price(com); let t = 0;
    // dumping goods in the market you just bought them in: a wide spread, so buying and re-selling in place never pays
    const mul = sellMul() * (S.boughtAt && S.boughtAt[com] === S.system ? SAME_PORT_SELL : 1);
    for (let i = 0; i < n; i++) t += Math.round(p0 * mul * Math.max(0.4, 1 - SLIP * i));
    return t;
  }

  /**
   * Remember the prices of every traded commodity in the current system (and the day) in S.seen, for
   * the map and price comparisons.
   */
  function updateSeen() {
    const prices = {};
    COM_NAMES.forEach((c) => { if (SYS[S.system].trade[c]) prices[c] = price(c); });
    S.seen[S.system] = { day: S.day, prices };
  }

  /**
   * Buy commodity tons from the market (UI Market tab).
   * Pass 'max' to buy as much as hold space and credits allow. Deducts credits, adds cargo and the
   * amount paid, records the system in S.boughtAt, nudges the price up, updates stats, saves and
   * re-renders. Shows a toast and does nothing if the hold is full or funds are short.
   * @param com - commodity name
   * @param n - tons, or 'max'
   */
  function buy(com, n) {
    const room = cargoFree();
    if (n === 'max') {
      n = Math.min(room, 9999);
      while (n > 0 && buyCost(com, n) > S.credits) n--;
    }
    n = Math.min(n, room);
    if (n <= 0) return toast(room <= 0 ? 'Your hold is full.' : 'Not enough credits.');
    const total = buyCost(com, n);
    if (total > S.credits) return toast('Not enough credits.');
    S.credits -= total;
    S.cargo[com] = (S.cargo[com] || 0) + n;
    S.paid[com] = (S.paid[com] || 0) + total;
    S.boughtAt = S.boughtAt || {}; S.boughtAt[com] = S.system;
    nudge(com, 0.004 * n);
    S.stats.trades++;
    updateSeen(); save(); renderAll();
  }

  /**
   * Sell commodity tons to the market (UI Market tab).
   * Pass 'all' to sell the whole stack. Credits the proceeds, computes profit against the average
   * paid, awards trade xp, morale and a small standing gain for big profits, nudges the price down,
   * updates stats and best net worth, saves and re-renders.
   * @param com - commodity name
   * @param n - tons, or 'all'
   */
  function sell(com, n) {
    const have = S.cargo[com] || 0;
    if (n === 'all') n = have;
    n = Math.min(n, have);
    if (n <= 0) return;
    const total = sellValue(com, n);
    const avg = (S.paid[com] || 0) / have;
    S.credits += total;
    const prof = total - avg * n;
    S.stats.profit += prof;
    if (prof >= 1500) moraleWin(1.5);
    if (prof > 0) { gainXp(prof / 1500, 'trade'); if (prof >= 4000 && localFac()) repChange(localFac(), Math.min(2, prof / 25000), '', true); }
    sfx('coin');
    S.paid[com] = Math.max(0, (S.paid[com] || 0) - avg * n);
    S.cargo[com] = have - n;
    if (S.cargo[com] <= 0) { delete S.cargo[com]; delete S.paid[com]; if (S.boughtAt) delete S.boughtAt[com]; }
    nudge(com, -0.004 * n);
    S.stats.trades++;
    S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth());
    updateSeen(); save(); renderAll();
  }

  /**
   * Buy fuel up to the tank capacity at REFUEL_PRICE per unit, as many units as credits allow. Saves
   * and re-renders; toasts if the tank is full or funds are short.
   */
  function refuel() {
    const need = fuelCap() - S.fuel;
    if (need <= 0) return toast('Tank is already full.');
    const afford = Math.floor(S.credits / REFUEL_PRICE);
    const n = Math.min(need, afford);
    if (n <= 0) return toast('Not enough credits.');
    S.credits -= n * REFUEL_PRICE; S.fuel += n;
    save(); renderAll();
  }

  /**
   * Pay repairCost() to restore hull and all deck rooms to full. Logs, saves and re-renders; toasts
   * if nothing is damaged or funds are short.
   */
  function repair() {
    const c = repairCost();
    if (c <= 0) return toast('Hull is undamaged.');
    if (c > S.credits) return toast('Not enough credits for full repairs.');
    S.credits -= c; S.hull = hullMax();
    Object.values(ensureDeck().r).forEach((st) => { st.hp = 100; st.br = 0; });
    addLog('Hull and systems repaired for ' + cr(c) + '.');
    save(); renderAll();
  }

  // ---------- Buying and selling ships ----------

  /**
   * Buy a ship, trading in the current one.
   * Pays the price minus trade-in value (or gets paid the trade-in value when free is set, for
   * reward ships). Fitted and stored parts move to the new hull where slots allow; the rest go to
   * storage (max 80). Refuses if faction standing is too low for a variant, funds are short, or the
   * cargo would not fit. Resets the deck state, refills hull, caps fuel, saves and re-renders.
   * @param name - ship type to buy
   * @param free - true to give the ship at no cost (trade-in value is still credited)
   */
  function buyShip(name, free) {
    const n = SHIPS[name];
    if (!free && n.variant && n.fac && rep(n.fac) < n.minRep) return toast('The ' + FAC[n.fac].name + ' will not sell you that yet.');
    const net = free ? -shipValue(S.ship, hullFrac()) : n.cost - shipValue(S.ship, hullFrac());
    if (net > S.credits) return toast('Not enough credits.');
    // carry parts over to the new hull where they fit; the rest go to storage
    const all = installedIds(S).concat(S.stock);
    const slots = makeSlots(name), left = [];
    all.forEach((id) => {
      const arr = slots[PART[id].slot], at = arr.indexOf(null);
      if (at >= 0) arr[at] = id; else left.push(id);
    });
    const hyp = { ship: name, slots, cap: S.cap };
    if (cargoUsed() > n.cargo + partSum('cargo', hyp)) return toast('Your cargo will not fit — sell some first.');
    S.credits -= net;
    addLog('Bought a ' + name + ' (net ' + cr(net) + ' after trading in your ' + S.ship + ').' + (left.length ? ' ' + left.length + ' part(s) went to storage.' : ''));
    S.ship = name; S.slots = slots; S.stock = left.slice(0, 80); S.deck = null;
    S.hull = hullMax(); S.fuel = Math.min(S.fuel, fuelCap());
    S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth());
    sfx('good');
    save(); renderAll();
  }

  // ---------- Ship parts: fitting, storing and enhancing ----------

  /**
   * List the parts the current planet's outfitter stocks.
   * Selection is deterministic per planet (hash of planet and part id): tier 1 always, tier 2 about
   * 70%, tier 3 about 40%; craft-only parts are never sold. Returns [] without an outfitter.
   * @returns array of { part, lock } where lock is a reason string if standing is too low, or ''
   */
  function partsHere() {
    const p = PLN[S.planet];
    if (!p || !p.outfits.length) return [];
    const f = localFac(), r = f ? rep(f) : 0;
    return C.PARTS.filter((x) => !x.craft).filter((x) => x.tier === 1 || hash(S.planet + '|' + x.id) < (x.tier === 2 ? 0.7 : 0.4)).map((x) => ({
      part: x, lock: x.tier === 3 && r < 15 ? 'needs Friendly standing with ' + (f ? FAC[f].name : 'the locals') :
        x.tier === 2 && r < -10 ? 'locals will not sell to you' : ''
    }));
  }

  /**
   * Apply a change to fitted/stored parts and keep the ship consistent.
   *
   * Snapshots slots and stock, runs the change, and reverts (with a toast) if the hold would then be
   * over capacity. Otherwise rescales hull points to the new maximum, caps fuel to the new tank
   * size, optionally toasts, saves and re-renders.
   *
   * @param change - function that mutates S.slots / S.stock
   * @param okMsg - toast on success, or null for none
   * @returns true if the change was kept, false if reverted
   */
  function editParts(change, okMsg) {
    // snapshot so the change can be undone
    const snap = JSON.stringify({ s: S.slots, k: S.stock });
    const oldMax = hullMax();
    change();
    // refuse changes that leave the hold overfull
    if (cargoUsed() > cargoCap()) {
      const o = JSON.parse(snap); S.slots = o.s; S.stock = o.k;
      toast('Empty some cargo before removing that.'); return false;
    }
    // keep the hull percentage when the maximum changes, and clamp fuel
    const nm = hullMax();
    if (nm !== oldMax) S.hull = clamp(Math.round(S.hull / oldMax * nm), 1, nm);
    if (S.fuel > fuelCap()) S.fuel = fuelCap();
    if (okMsg) toast(okMsg);
    save(); renderAll();
    return true;
  }

  /**
   * Put a part id into a slot; any part already there goes to storage. Mutates S.slots and S.stock
   * only (no checks, no save). Call inside editParts().
   * @param id - part id
   * @param type - slot type
   * @param idx - slot index
   */
  function placePart(id, type, idx) {
    const old = S.slots[type][idx];
    S.slots[type][idx] = id;
    if (old) S.stock.push(old);
  }

  /**
   * Engineering skill needed to enhance a part from level 0, 1 and 2 (indexed by the current level).
   */
  const ENH_REQ = [2, 4, 6];
  /**
   * Materials needed to raise a part from enhancement level lvl to lvl+1.
   * @param lvl - current enhancement level 0-2
   * @returns object with parts, metal and circuits counts (0 means not needed)
   */
  const enhCost = (lvl) => ({ parts: 2 * (lvl + 1), metal: 3 * (lvl + 1), circuits: lvl >= 1 ? lvl * 2 : 0 });

  /**
   * Upgrade a fitted part by one enhancement level (max 3, each +12% to its stats).
   * Needs the engineering skill from ENH_REQ and the materials from enhCost(); blocked during
   * encounters. Consumes materials, records S.enh, rescales hull points, gives xp, logs, saves and
   * re-renders.
   * @param type - slot type
   * @param idx - slot index
   */
  function enhance(type, idx) {
    const id = S.slots[type] && S.slots[type][idx]; if (!id || enc) return;
    const lvl = enhLvl(S, type, idx);
    if (lvl >= 3) return toast('That part is already fully enhanced.');
    if (skill('engineering') < ENH_REQ[lvl]) return toast('Needs Engineering ' + ENH_REQ[lvl] + '.');
    const c = enhCost(lvl);
    if (!Object.keys(c).every((k) => !c[k] || invN('mat', k) >= c[k])) return toast('Not enough materials.');
    Object.keys(c).forEach((k) => { if (c[k]) addInv('mat', k, -c[k]); });
    const oldMax = hullMax();
    S.enh = S.enh || {}; S.enh[type + ':' + idx] = { id, lvl: lvl + 1 };
    const nm = hullMax(); if (nm !== oldMax) S.hull = clamp(Math.round(S.hull / oldMax * nm), 1, nm);
    gainXp(0.4 * (lvl + 1), 'engineering');
    sfx('clink'); toast(PART[id].name + ' enhanced to +' + (lvl + 1) + '.'); addLog('Enhanced ' + PART[id].name + ' to +' + (lvl + 1) + '.');
    save(); renderAll();
  }

  /**
   * Buy a part and fit it into a specific slot, replacing (and storing) whatever is there.
   * Requires docking and that the outfitter will sell the part to you. Refunds the cost if
   * editParts() reverts. Saves and re-renders via editParts().
   * @param id - part id
   * @param type - slot type
   * @param idx - slot index
   */
  function buyPart(id, type, idx) {
    const p = PART[id];
    if (!S.docked || !p || p.slot !== type || idx < 0 || idx >= S.slots[type].length) return;
    const lock = (partsHere().find((x) => x.part.id === id) || {}).lock;
    if (lock) return toast('Not sold to you: ' + lock + '.');
    const c = partCost(p);
    if (c > S.credits) { sfx('deny'); return toast('Not enough credits.'); }
    S.credits -= c;
    if (!editParts(() => placePart(id, type, idx), 'Installed ' + p.name + '.')) S.credits += c;
    else { sfx('clink'); S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth()); }
  }

  /**
   * Move a part from storage into a slot (docked only); the replaced part goes to storage.
   * @param i - index in S.stock
   * @param type - slot type
   * @param idx - slot index
   */
  function installStored(i, type, idx) {
    const id = S.stock[i];
    if (!S.docked || !id || PART[id].slot !== type) return;
    editParts(() => { S.stock.splice(i, 1); placePart(id, type, idx); }, 'Installed ' + PART[id].name + '.');
  }

  /** Move a fitted part to storage (docked only). */
  function removePart(type, idx) {
    if (!S.docked) return;
    const id = S.slots[type][idx]; if (!id) return;
    editParts(() => { S.slots[type][idx] = null; S.stock.push(id); }, PART[id].name + ' moved to storage.');
  }

  /**
   * Sell a fitted part (docked only) for OUTFIT_SELL of its list price, if removing it does not
   * overfill the hold.
   */
  function sellPartAt(type, idx) {
    if (!S.docked) return;
    const id = S.slots[type][idx]; if (!id) return;
    if (editParts(() => { S.slots[type][idx] = null; }, null)) { S.credits += Math.round(PART[id].cost * OUTFIT_SELL); sfx('clink'); toast('Sold ' + PART[id].name + '.'); save(); renderAll(); }
  }

  /**
   * Sell a stored part for OUTFIT_SELL of its list price.
   * @param i - index in S.stock
   */
  function sellStored(i) {
    const id = S.stock[i]; if (!id) return;
    S.stock.splice(i, 1); S.credits += Math.round(PART[id].cost * OUTFIT_SELL);
    sfx('clink'); toast('Sold ' + PART[id].name + '.'); save(); renderAll();
  }

  // ---------- Outfitter and Dealers screens ----------

  /**
   * Slot type currently selected in the outfitter filter chips ('all' or a SLOT_TYPES value). Not
   * persisted.
   */
  let outFilter = 'all';

  /** Return slot usage text for a slot type, like "2/3" (filled/total). */
  function slotUse(t) { const a = S.slots[t] || []; return a.filter(Boolean).length + '/' + a.length; }

  /**
   * Buy a part from the outfitter either into a free slot or into storage.
   * Requires docking and that the part is not locked. In 'fit' mode puts it in the first free slot
   * of its type (toast if none, via editParts); otherwise adds it to storage (max 80). Deducts
   * credits, saves and re-renders.
   * @param id - part id
   * @param mode - 'fit' or 'store'
   */
  function buyPartTo(id, mode) {
    const p = PART[id];
    if (!S.docked || !p) return;
    const lock = (partsHere().find((x) => x.part.id === id) || {}).lock;
    if (lock) return toast('Not sold to you: ' + lock + '.');
    const c = partCost(p);
    if (c > S.credits) { sfx('deny'); return toast('Not enough credits.'); }
    if (mode === 'fit') {
      const idx = (S.slots[p.slot] || []).indexOf(null);
      if (idx < 0) return toast('No free ' + SLOT_LABEL[p.slot].toLowerCase() + ' slot. Buy it to storage, or free a slot in the Ship tab.');
      S.credits -= c;
      if (!editParts(() => placePart(id, p.slot, idx), 'Bought and fitted ' + p.name + '.')) S.credits += c; else { sfx('clink'); S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth()); }
    } else {
      if (S.stock.length >= 80) return toast('Storage is full.');
      S.credits -= c; S.stock.push(id); toast('Bought ' + p.name + ' (in storage).'); sfx('clink'); save(); renderAll();
    }
  }

  /**
   * Build the Outfitter panel HTML.
   * Shows the port header, slot summary with filter chips (data-act outfilter), parts the planet
   * stocks sorted by slot type then price with Buy & fit and To storage buttons (data-act buypartto
   * with id and mode), and the Armoury of personal gear (data-act gbuy).
   * @returns HTML string
   */
  function outfitterHTML() {
    let h = portHeader();
    const here = partsHere();
    h += '<div class="box"><b>Ship parts</b> <span class="dim">· fitted slots: ' + SLOT_TYPES.map((t) => SLOT_LABEL[t] + ' ' + slotUse(t)).join(' · ') + '</span><div class="note">Buy here, then fit or swap parts in the Ship tab. “Buy &amp; fit” puts a part straight into a free slot.</div>' +
      '<div class="pill-row" style="margin:6px 0 0">' + ['all'].concat(SLOT_TYPES).map((t) => '<button class="pchip' + (outFilter === t ? ' on' : '') + '" data-act="outfilter" data-t="' + t + '">' + (t === 'all' ? 'All' : SLOT_LABEL[t]) + '</button>').join('') + '</div></div>';
    if (!PLN[S.planet].outfits.length) h += '<p>No outfitter on ' + esc(S.planet) + '.</p>';
    else {
      const list = here.filter((x) => outFilter === 'all' || x.part.slot === outFilter).sort((a, b) => SLOT_TYPES.indexOf(a.part.slot) - SLOT_TYPES.indexOf(b.part.slot) || a.part.cost - b.part.cost);
      if (!list.length) h += '<p class="note">Nothing of that type in stock here.</p>';
      let last = '';
      list.forEach(({ part: p, lock }) => {
        if (p.slot !== last) { last = p.slot; h += '<h3 class="sec">' + SLOT_LABEL[p.slot] + ' <span class="dim">· slots ' + slotUse(p.slot) + '</span></h3>'; }
        const c = partCost(p), free = (S.slots[p.slot] || []).includes(null);
        h += '<div class="prow"><div class="sinfo"><div class="sname">' + esc(p.name) + ' <span class="tier t' + p.tier + '">T' + p.tier + '</span></div><div class="sub">' + esc(partFx(p)) + '</div><div class="sub dim">' + esc(p.desc) + '</div>' + (lock ? '<div class="sub bad">' + esc(lock) + '</div>' : '') + '</div>' +
          '<div class="sbtn"><div class="price">' + cr(c) + '</div>' + abtn('sm go', 'buypartto', { id: p.id, mode: 'fit' }, 'Buy &amp; fit', !!lock || c > S.credits || !free) + abtn('sm', 'buypartto', { id: p.id, mode: 'store' }, 'To storage', !!lock || c > S.credits) + '</div></div>';
      });
    }
    h += '<h3 class="sec">Armoury <span class="dim">· personal gear</span></h3><div class="box">';
    const shop = C.GEAR.filter((g) => !g.craft && hash(S.planet + '|gear|' + g.id) <= (g.tier === 1 ? 1 : g.tier === 2 ? 0.75 : 0.5));
    h += shop.length ? shop.map((g) => { const lk = gearLocked(g); return '<div class="crewline"><span><b>' + esc(g.name) + '</b> <span class="dim">' + gearFx(g) + ' · ' + esc(g.desc) + (lk ? ' · <span class="bad">' + esc(lk) + '</span>' : '') + '</span></span>' + abtn('sm go', 'gbuy', { id: g.id }, cr(gearPrice(g)), !!lk || gearPrice(g) > S.credits) + '</div>'; }).join('') : '<span class="dim">The armoury is closed.</span>';
    h += '</div><div class="note">Everything you own is managed in the Ship group: Ship (fit and swap parts), Deck, and Inventory (personal gear, supplies, workshop).</div>';
    return h;
  }

  /**
   * Build the Dealers panel HTML (black-market goods).
   * Includes chemicals and prisoners (only where blackMarket() is true; buttons data-act dbuy, dsell
   * and dsellall with data-k drug) and the scrap dealer for materials (data-act mbuy, msell and
   * dsellall with data-k mat). Materials 'forbidden' and 'relic' are unavailable in lawful space.
   * @returns HTML string
   */
  function dealersHTML() {
    let h = portHeader();
    h += '<div class="box"><b>Chemicals and prisoners</b><div class="note">Buy and sell here. Use your stock from Inventory.</div>' +
      (blackMarket() && Object.keys(S.drug || {}).length ? '<div class="pill-row"><button class="btn danger" data-act="dsellall" data-k="drug">Sell all chemicals</button></div>' : '');
    {
      if (blackMarket()) {
        h += '<div class="note" style="margin-top:8px"><b>' + (isLawful(S.system) ? 'A dealer in the back room' : 'Open dealers') + '</b>' + (isLawful(S.system) ? ' — risky here: banned goods mean stings and customs.' : ' — nobody checks here.') + '</div>';
        h += slaveMarketHTML();
        h += '<table class="mk"><thead><tr><th>Drug</th><th class="num">Buy</th><th class="num">Sell</th><th>Trade</th></tr></thead><tbody>' + C.DRUGS.map((d) =>
          '<tr><td>' + esc(d.name) + ' <span class="dim">' + (d.law === 2 ? 'banned' : d.law === 1 ? 'restricted' : 'legal') + '</span></td><td class="num" data-l="Buy">' + fmt(drugBuy(d.id)) + '</td><td class="num" data-l="Sell">' + fmt(drugSell(d.id)) + '</td><td>' +
          abtn('sm', 'dbuy', { id: d.id, n: 1 }, '+1') + abtn('sm', 'dbuy', { id: d.id, n: 5 }, '+5') + abtn('sm', 'dsell', { id: d.id, n: 1 }, '−1', !invN('drug', d.id)) + abtn('sm', 'dsell', { id: d.id, n: 'all' }, 'all', !invN('drug', d.id)) + '</td></tr>').join('') + '</tbody></table>';
      } else h += '<div class="note" style="margin-top:8px">Nobody here deals in anything stronger than aspirin. Try a lawless port.</div>';
    }
    h += '</div>';
    h += '<div class="box"><b>Scrap and materials</b><div class="note">Salvage, breakdowns and wrecks give materials. The workshop in Inventory turns them into gear.</div>' +
      (Object.keys(S.mat || {}).length ? '<div class="pill-row"><button class="btn danger" data-act="dsellall" data-k="mat">Sell all materials (' + cr(Object.keys(S.mat).reduce((t, k) => t + (k === 'forbidden' && isLawful(S.system) ? 0 : matSell(k) * S.mat[k]), 0)) + ')</button></div>' : '');
    {
      h += '<div class="note" style="margin:8px 0 4px"><b>Scrap dealer</b></div><table class="mk"><thead><tr><th>Material</th><th class="num">Buy</th><th class="num">Sell</th><th>Trade</th></tr></thead><tbody>' + Object.keys(MAT).map((k) => {
        const lawfulBan = (k === 'forbidden' || k === 'relic') && isLawful(S.system);
        return '<tr><td>' + esc(MAT[k].name) + '</td><td class="num" data-l="Buy">' + (lawfulBan ? '—' : fmt(matBuy(k))) + '</td><td class="num" data-l="Sell">' + (k === 'forbidden' && isLawful(S.system) ? '—' : fmt(matSell(k))) + '</td><td>' +
          abtn('sm', 'mbuy', { k, n: 1 }, '+1', lawfulBan) + abtn('sm', 'mbuy', { k, n: 5 }, '+5', lawfulBan) + abtn('sm', 'msell', { k, n: 1 }, '−1', !invN('mat', k)) + abtn('sm', 'msell', { k, n: 'all' }, 'all', !invN('mat', k)) + '</td></tr>';
      }).join('') + '</tbody></table>';
    }
    h += '</div>';
    return h;
  }

  // ======================================================================
  // 7. NAVIGATION, TIME AND THE LOCAL SYSTEM
  // Routes between systems, the grid you fly on, NPC traffic, sector law, the
  // passage of time, movement, landing and jumping.
  // ======================================================================

  // ---------- Routing between systems ----------

  /**
   * Find the cheapest jump route between two systems (Dijkstra over the link graph).
   * Each jump costs its map distance plus 25, which favours fewer jumps.
   * @param from - start system name
   * @param to - destination system name
   * @returns array of system names to visit after 'from' ([] if same system, null if unreachable)
   */
  function plotRoute(from, to) {
    if (from === to) return [];
    const d = {}, prev = {}, done = {};
    Object.keys(SYS).forEach((k) => { d[k] = Infinity; });
    d[from] = 0;
    for (;;) {
      let u = null, best = Infinity;
      for (const k in d) if (!done[k] && d[k] < best) { best = d[k]; u = k; }
      if (u === null || u === to) break;
      done[u] = true;
      for (const v of SYS[u].links) {
        const nd = d[u] + dist(u, v) + 25; // small per-jump penalty favors fewer jumps
        if (nd < d[v]) { d[v] = nd; prev[v] = u; }
      }
    }
    if (d[to] === Infinity) return null;
    const path = [];
    for (let c = to; c !== from; c = prev[c]) path.unshift(c);
    return path;
  }

  /**
   * Breadth-first count of jumps from a system to every system within a limit.
   * @param from - start system
   * @param maxJ - maximum jumps to explore
   * @returns object mapping system name to jump count (includes the start at 0)
   */
  function jumpsFrom(from, maxJ) {
    const d = { [from]: 0 }, q = [from];
    while (q.length) {
      const u = q.shift();
      if (d[u] >= maxJ) continue;
      SYS[u].links.forEach((v) => { if (d[v] == null) { d[v] = d[u] + 1; q.push(v); } });
    }
    return d;
  }

  /**
   * Summarise the plotted route between two systems.
   * @returns { d: total map distance, j: number of jumps, days: total travel days }
   */
  function routeDistance(a, b) {
    const path = plotRoute(a, b) || [];
    let t = 0, prev = a;
    path.forEach((n) => { t += dist(prev, n); prev = n; });
    // days = hyperspace days plus the estimated flying inside each system (see transitTicks)
    const jd = path.reduce((tt, n, i) => tt + jumpDays(i ? path[i - 1] : a, n), 0);
    return { d: t, j: path.length, days: jd + (S && S.system === a ? transitDays(path) : Math.ceil(path.length * 2.5)) };
  }

  /**
   * Estimate the grid moves needed to fly a jump route, including the flying inside each system.
   *
   * Counts the straight-line (Chebyshev) cells from the current position to the first jump point,
   * from each arrival point to the next jump point, and from the last arrival point to the
   * destination planet or object, then adds 15% for detours around stars. One move is one tick and
   * TICKS_PER_DAY ticks make a day, so this is what the jump-day totals alone leave out.
   *
   * @param path - list of system names to jump through (as returned by plotRoute), may be empty
   * @param dest - optional {planet} or {obj} naming the target inside the final system
   * @returns estimated number of grid moves
   */
  function transitTicks(path, dest) {
    let pos = S.pos || { x: 0, y: 0 }, sys = S.system, t = 0;
    path.forEach((next) => {
      const j = SYS[sys].grid.jumps.find((q) => q.to === next);
      if (j) t += cheb(pos, j);
      pos = entryFor(next, sys); sys = next;
    });
    if (dest && (dest.planet || dest.obj)) {
      const g = SYS[sys].grid, nm = dest.planet || dest.obj;
      const o = (g.objs || []).concat(g.pois || []).find((x) => x.n === nm);
      if (o) t += Math.max(0, cheb(pos, o) - 1);
    }
    return Math.ceil(t * 1.15);
  }
  /** Whole game days that transitTicks() amounts to. */
  const transitDays = (path, dest) => Math.ceil(transitTicks(path, dest) / TICKS_PER_DAY);

  // ---------- Local system state and entering a system ----------

  /** Ship categories used for NPC trader and miner hulls. */
  const MERCH = ['Transport', 'Light Freighter', 'Heavy Freighter', 'Space Liner', 'Utility'];
  /** Ship categories counted as warships (used when choosing pirate and escort hulls). */
  const WAR = ['Fighter', 'Interceptor', 'Light Warship', 'Medium Warship', 'Heavy Warship'];
  /**
   * Runtime state of the system the player is in (null before entering one). Not persisted.
   * Fields: sys, B (grid half-size), objs, jumps, pois, npcs, nid (next NPC id), blocked, alert,
   * plus optional shots. Rebuilt by enterSystem().
   */
  let L = null;                // runtime state of the system you are in
  /** Current target as { kind, id }, or null. */
  let tgt = null;              // current target {kind, id}
  /** Autopilot state, or null when off (with apTimer, the timer that steps it). */
  let ap = null, apTimer = null;   // autopilot
  /** Which main view is shown ('system' for the local grid; other values show other maps). */
  let mainView = 'system';
  /** Camera offset from the player's ship, in grid cells. */
  const cam = { x: 0, y: 0 };      // camera offset from your ship, in cells
  /**
   * Chebyshev (grid) distance between two {x, y} cells, the metric used for ranges on the system
   * grid.
   */
  const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  /**
   * Get (creating if needed) the persistent per-system state S.sysState[sys]: used points of
   * interest, field charges, discoveries, last visit day and so on.
   */
  const sysSt = (sys) => (S.sysState[sys] = S.sysState[sys] || { used: {}, charges: {}, disc: {}, last: 0 });
  /** True if the grid cell is inside the current system's bounds. */
  const inB = (x, y) => Math.abs(x) <= L.B && Math.abs(y) <= L.B;
  /** True if a grid cell is blocked (for example by a star). */
  const isBlocked = (x, y) => !!L.blocked[x + ',' + y];
  /** List names of ship types in the given categories that have artwork. */
  const shipsIn = (cats) => Object.entries(SHIPS).filter(([, s]) => cats.includes(s.cat) && s.img).map(([n]) => n);
  /** Display name of a system object, falling back to its type (Star, Moon, Station, Planet). */
  const objName = (o) => o.n || (o.t === 'star' ? 'Star' : o.t === 'moon' ? 'Moon' : o.t === 'station' ? 'Station' : 'Planet');
  /**
   * True if a point of interest should be drawn: asteroid fields always, others once discovered.
   */
  const poiVisible = (p) => p.t === 'field' || !!sysSt(L.sys).disc[p.id];
  /** True if a point of interest has already been used up. */
  const poiUsed = (p) => !!sysSt(L.sys).used[p.id];

  /**
   * Display name of a point of interest (asteroid field, derelict or unknown signal, changed once
   * spent).
   */
  function poiName(p) {
    if (p.t === 'field') return 'Asteroid field';
    if (p.t === 'derelict') return poiUsed(p) ? 'Stripped derelict' : 'Derelict';
    return poiUsed(p) ? 'Spent anomaly' : 'Unknown signal';
  }

  /**
   * Remaining mining charges in an asteroid field (3 by default; fields regrow after 20 days).
   */
  const fieldLeft = (p) => { const c = sysSt(L.sys).charges[p.id]; return c === undefined ? 3 : c; };

  /**
   * Enter a system: build its local state, place the player and spawn traffic.
   *
   * Creates L from the system's grid, adds wrecks, blocks stars, regrows asteroid fields if the last
   * visit was 20 or more days ago, sets S.pos, spawns NPCs and resets target and camera. Does not
   * save or render.
   *
   * @param sys - system name
   * @param startPos - {x, y} grid cell to start at
   */
  function enterSystem(sys, startPos) {
    const g = SYS[sys].grid;
    L = { sys, B: g.rc - 1, objs: g.objs, jumps: g.jumps, pois: g.pois, npcs: [], nid: 1, blocked: {}, alert: false };
    // stars block movement; fields regrow after long absences
    addExtraWrecks(g);
    g.objs.forEach((o) => { if (o.t === 'star') L.blocked[o.x + ',' + o.y] = true; });
    const st = sysSt(sys);
    if (S.day - (st.last || 0) >= 20) st.charges = {};      // asteroid fields regrow
    st.last = S.day;
    S.pos = { x: startPos.x, y: startPos.y };
    // populate the system and reset targeting and camera
    spawnNpcs();
    tgt = null; cam.x = 0; cam.y = 0;
  }

  /**
   * Grid cell where a ship arrives in system 'to' when jumping from system 'from' (the matching jump
   * gate, or the east edge if none).
   * @returns {x, y}
   */
  function entryFor(to, from) {
    const j = SYS[to].grid.jumps.find((j) => j.to === from);
    return j ? { x: j.x, y: j.y } : { x: SYS[to].grid.rc - 1, y: 0 };
  }

  // ---------- NPC ships and traffic ----------

  /**
   * Pick a random open grid cell at least 2 cells from the centre and at least minD cells from the
   * player (if given). Falls back to the east edge after 80 tries.
   * @param minD - minimum Chebyshev distance from the player, or 0 for none
   * @returns {x, y}
   */
  function randomCell(minD) {
    for (let i = 0; i < 80; i++) {
      const x = rint(-L.B, L.B), y = rint(-L.B, L.B);
      if (isBlocked(x, y) || Math.max(Math.abs(x), Math.abs(y)) < 2) continue;
      if (S.pos && minD && cheb({ x, y }, S.pos) < minD) continue;
      return { x, y };
    }
    return { x: L.B, y: 0 };
  }

  /**
   * Choose a random warship type for a pirate or fleet, scaled to the player's net worth.
   * Cost must be between 12% and 100% of min(5M, 150k + 40% of net worth); falls back to cheap
   * warships if none fit. Reward ships are excluded.
   * @returns ship type name
   */
  function pickWarship() {
    const maxCost = Math.min(5e6, 150e3 + netWorth() * 0.4);
    let pool = Object.entries(SHIPS).filter(([, s]) => !s.reward && WAR.includes(s.cat) && s.weapon > 0 && s.img &&
      s.cost <= maxCost && s.cost >= maxCost * 0.12).map(([n]) => n);
    if (!pool.length) pool = shipsIn(WAR).filter((n) => SHIPS[n].weapon > 0 && SHIPS[n].cost <= 400e3);
    return pick(pool);
  }

  /**
   * Build the display name of an NPC from its kind and ship (e.g. "Pirate Fighter", "Republic patrol
   * Cutter").
   */
  function npcName(n) {
    const gov = SYS[L.sys].gov;
    if (n.kind === 'pirate') return 'Pirate ' + n.ship;
    if (n.kind === 'patrol') return (gov && gov !== 'Uninhabited' ? gov : 'Sector') + ' patrol ' + n.ship;
    if (n.kind === 'miner') return 'Mining ' + n.ship;
    if (n.kind === 'warship') return (FAC[n.fac] ? FAC[n.fac].name : 'Fleet') + ' warship ' + n.ship;
    if (n.kind === 'stranded') return 'Stranded ' + n.ship;
    if (n.kind === 'abandoned') return 'Abandoned ' + n.ship;
    return 'Trader ' + n.ship;
  }

  /**
   * Roll whether a new pirate leaves the player alone: 85% with Marauder standing of 20+, 50% for
   * the outlaw path. Random on each call.
   */
  function pirateFriendly() { return (rep('pirate') >= 20 && rand() < 0.85) || (isPath('outlaw') && rand() < 0.5); }

  // ---------- Sector law: patrols, lawful space, pirate density ----------

  /**
   * True if the system belongs to a faction with law enforcement (patrols, warrants, banned goods).
   */
  const isLawful = (sys) => { const f = sysFaction(sys); return !!(f && FAC[f] && FAC[f].law); };
  /**
   * Cache for sectorDepth(): system name to depth, or null when it must be recomputed (reset when
   * ownership changes).
   */
  let _depth = null;

  /**
   * How deep inside lawful space a system is, as hops from the nearest lawless system.
   * Lawless systems are 0; lawful ones are at least 1, estimated from map distance divided by the
   * average link length and then relaxed along links. Computed once and cached in _depth. Higher
   * depth means more patrols and fewer pirates.
   * @param sys - system name
   */
  function sectorDepth(sys) {
    if (!_depth) {                                   // hops (or equivalent map distance) from the nearest lawless system
      _depth = {}; const keys = Object.keys(SYS), q = [];
      let tl = 0, nl = 0;
      keys.forEach((k) => SYS[k].links.forEach((v) => { tl += Math.hypot(SYS[k].x - SYS[v].x, SYS[k].y - SYS[v].y); nl++; }));
      const hop = nl ? tl / nl : 100;
      // estimate depth of lawful systems from map distance to the nearest lawless one
      const wild = keys.filter((k) => !isLawful(k));
      keys.forEach((k) => {
        if (!isLawful(k)) { _depth[k] = 0; q.push(k); return; }
        let best = Infinity;
        wild.forEach((w) => { best = Math.min(best, Math.hypot(SYS[k].x - SYS[w].x, SYS[k].y - SYS[w].y)); });
        _depth[k] = Math.max(1, Math.round(best / hop));
      });
      // tighten depths along links (breadth-first from lawless systems)
      for (let i = 0; i < q.length; i++) SYS[q[i]].links.forEach((v) => { if (_depth[v] > _depth[q[i]] + 1) { _depth[v] = _depth[q[i]] + 1; q.push(v); } });
    }
    return _depth[sys] || 0;
  }

  /**
   * Describe the law level of a system in one sentence for the UI (lawless, or
   * frontier/interior/core of a faction's space).
   */
  function sectorNote(sys) {
    const f = sysFaction(sys);
    if (!isLawful(sys)) return 'Lawless space: pirates roam freely, patrols are rare.';
    const dp = sectorDepth(sys);
    return FAC[f].name + ' space (' + (dp <= 1 ? 'frontier' : dp <= 3 ? 'interior' : 'core') + '): patrols fire on pirates on sight' + (dp >= 2 ? ', and raiders rarely dare enter.' : '; raiders strike and run.');
  }

  /** Colour of laser bolts drawn between ships. */
  const BOLT_COL = '#5aa9ff';

  /**
   * Record a visual laser shot from one cell to another in L.shots (keeps the last 12) for the
   * renderer. Purely cosmetic.
   * @param a - {x, y} source
   * @param b - {x, y} target
   */
  function addShot(a, b) { (L.shots = L.shots || []).push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, t: S.ticks }); if (L.shots.length > 12) L.shots.shift(); }

  /**
   * Return the entry of list nearest to n within max cells (Chebyshev), or null.
   * @param n - {x, y}
   * @param list - objects with x and y
   * @param max - maximum distance
   */
  const nearestOf = (n, list, max) => { let best = null, bd = max + 1; list.forEach((q) => { const d = cheb(n, q); if (d < bd) { bd = d; best = q; } }); return best; };

  /**
   * Create an NPC ship in the current system and add it to L.npcs.
   * Pirates start hostile unless pirateFriendly() or the player has paid protection (S.protect).
   * Faction is pirate for pirates, otherwise the system owner or independent. Name comes from
   * npcName().
   * @param kind - merchant, pirate, patrol, miner, stranded, abandoned or warship
   * @param shipName - ship type
   * @param pos - {x, y}
   * @param extra - extra fields merged in (e.g. grudge, person, issue)
   * @returns the NPC object
   */
  function addNpc(kind, shipName, pos, extra) {
    const n = Object.assign({
      id: L.nid++, kind, ship: shipName, x: pos.x, y: pos.y, hd: rand() * 6.28, dest: null,
      cool: 0, hailed: false, newsDone: false, hostile: kind === 'pirate' && !pirateFriendly() && !(S.protect > S.day),
      fac: kind === 'pirate' ? 'pirate' : (sysFaction(L.sys) || 'independent')
    }, extra || {});
    n.name = npcName(n);
    L.npcs.push(n);
    return n;
  }

  /**
   * Remove an NPC from the system, clearing the target if it was selected. If why is given and the
   * NPC was within scan range, shows a toast like "<name> <why>.".
   */
  function removeNpc(n, why) {
    const i = L.npcs.indexOf(n);
    if (i >= 0) L.npcs.splice(i, 1);
    if (tgt && tgt.kind === 'npc' && tgt.id === n.id) tgt = null;
    if (why && S.pos && cheb(n, S.pos) <= SCAN_RANGE) toast(n.name + ' ' + why + '.');
  }

  /**
   * Populate a freshly entered system with NPC ships.
   *
   * Counts depend on the owning government: pirate space has many pirates and few merchants;
   * republic and syndicate space has more traders and patrols; lawful space gets more patrols and
   * fewer raiders the deeper it is. Also adds miners at asteroid fields, a possible stranded ship,
   * the system's persistent abandoned ship, grudge enemies and friends from S.people, front ships
   * and mission targets. Called by enterSystem().
   */
  function spawnNpcs() {
    const gov = SYS[L.sys].gov;
    let m, p, c;
    // choose merchant (m), pirate (p) and patrol (c) counts by government
    if (gov === 'Pirate') { m = rint(0, 1); p = rint(2, 4); c = 0; }
    else if (gov === 'Uninhabited' || !gov) { m = rint(0, 1); p = rand() < 0.35 ? 1 : 0; c = 0; }
    else if (gov === 'Republic' || gov === 'Syndicate') { m = rint(2, 4); p = rand() < 0.25 ? 1 : 0; c = rint(1, 2); }
    else { m = rint(1, 3); p = rand() < 0.35 ? 1 : 0; c = rint(0, 1); }
    // spawn the traders, pirates and patrols
    for (let i = 0; i < m; i++) addNpc('merchant', pick(shipsIn(MERCH)), randomCell(4));
    if (gov !== 'Pirate' && isLawful(L.sys)) {
      const dp = sectorDepth(L.sys);
      p = rand() < 0.35 / (1 + dp * 1.1) ? 1 : 0;           // raiders avoid the depths of lawful space
      c = Math.max(c, Math.min(3, 1 + Math.floor(dp / 2)));  // more patrols the deeper you go
    }
    for (let i = 0; i < p; i++) addNpc('pirate', pickWarship(), randomCell(10));
    for (let i = 0; i < c; i++) addNpc('patrol', pick(shipsIn(['Light Warship', 'Medium Warship', 'Heavy Warship'])), randomCell(5));
    // miners work the asteroid fields
    const fields = L.pois.filter((q) => q.t === 'field');
    if (fields.length) {
      for (let i = rint(0, 2); i > 0; i--) {
        const f = pick(fields);
        addNpc('miner', pick(shipsIn(['Utility', 'Transport', 'Light Freighter'])), { x: f.x + rint(-1, 1), y: f.y + rint(-1, 1) });
      }
    }
    // sometimes a stranded ship needs help (it may be bait)
    if (rand() < 0.3) {
      const dp = isLawful(L.sys) ? sectorDepth(L.sys) : 0;
      addNpc('stranded', pick(shipsIn(['Transport', 'Light Freighter', 'Utility'])), randomCell(6), { issue: pick(Object.keys(ISSUES)), bait: rand() < 0.28 / (1 + dp * 0.5) });
    }
    // persistent abandoned ship stored in the system state
    // an abandoned ship drifts here (it stays until looted)
    {
      const st = sysSt(L.sys);
      if (!st.ab && rand() < 0.22 && S.day - (st.abLast || -99) >= 12) {
        const c = randomCell(7);
        st.ab = { ship: pickAbandonedShip(), cond: Math.round((0.25 + 0.5 * rand()) * 100) / 100, x: c.x, y: c.y, searched: 0 };
      }
      if (st.ab && SHIPS[st.ab.ship]) {
        const n = addNpc('abandoned', st.ab.ship, { x: st.ab.x, y: st.ab.y }, { cond: st.ab.cond, searched: st.ab.searched });
        n.name = 'Abandoned ' + st.ab.ship; n.hostile = false;
      }
    }
    // known people: enemies hunt you, friends trade here
    // old friends and enemies turn up in space
    Object.keys(S.people || {}).forEach((k) => {
      const q = S.people[k];
      if (!q || q.dead || !(q.sys === L.sys || SYS[L.sys].links.includes(q.sys))) return;
      if (q.rel <= -50 && rand() < 0.4) {
        const n = addNpc('pirate', pickWarship(), randomCell(11), { grudge: k });
        n.name = q.name + '’s ' + n.ship; n.hostile = true; n.fac = 'pirate';
      } else if (q.rel >= 40 && rand() < 0.25) {
        const n = addNpc('merchant', pick(shipsIn(MERCH)), randomCell(6), { person: k });
        n.name = q.name + '’s ' + n.ship;
      }
    });
    // war-front ships and mission targets
    spawnFront();
    spawnMissionTargets();
  }

  /**
   * Move an NPC one cell toward a target, trying the diagonal then each axis; if all are blocked or
   * out of bounds, takes a random step. Updates n.x, n.y and heading.
   * @returns true if the NPC moved
   */
  function stepToward(n, tx, ty) {
    const dx = Math.sign(tx - n.x), dy = Math.sign(ty - n.y);
    const opts = [[dx, dy], [dx, 0], [0, dy]];
    for (const [ox, oy] of opts) {
      if (!ox && !oy) continue;
      const nx = n.x + ox, ny = n.y + oy;
      if (inB(nx, ny) && !isBlocked(nx, ny)) { n.x = nx; n.y = ny; n.hd = Math.atan2(oy, ox); return true; }
    }
    const o = pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
    const nx = n.x + o[0], ny = n.y + o[1];
    if (inB(nx, ny) && !isBlocked(nx, ny)) { n.x = nx; n.y = ny; n.hd = Math.atan2(o[1], o[0]); return true; }
    return false;
  }

  /**
   * Choose a new destination for an NPC: pirates wander to a random cell; others head to a jump gate
   * (40%) or a port, else a random cell. Sets n.dest ({x, y, jump?, land?}).
   */
  function pickDest(n) {
    const ports = L.objs.filter((o) => o.land === 'port');
    if (n.kind === 'pirate') { n.dest = randomCell(0); return; }
    if (rand() < 0.4 && L.jumps.length) { const j = pick(L.jumps); n.dest = { x: j.x, y: j.y, jump: true }; }
    else if (ports.length) { const o = pick(ports); n.dest = { x: o.x, y: o.y, land: true }; }
    else n.dest = randomCell(0);
  }

  /**
   * Advance all NPC ships by one tick (called from the time loop).
   *
   * Warships turn hostile when standing is low; patrols turn hostile if the player is wanted or
   * hated. In lawful space patrols hunt pirates and pirates flee patrols. Hostile pirates and
   * patrols near the player chase; miners shuttle between fields; other ships travel to a gate or
   * port and leave the system. Occasionally spawns a new trader at a jump gate.
   */
  function npcTurn() {
    const me = S.pos;
    for (const n of L.npcs.slice()) {
      if (n.cool > 0) n.cool--;
      // stationary ships do nothing; warships only update hostility
      if (n.kind === 'stranded' || n.kind === 'abandoned') continue;
      if (n.kind === 'warship') { n.hostile = !S.docked && rep(n.fac) <= -30; continue; }
      if (n.kind === 'patrol') n.hostile = (S.wanted > 0 || rep(n.fac) <= -30) && !S.docked;
      const law = isLawful(L.sys);
      // peaceful patrols shoot nearby pirates (3 hits to kill)
      if (law && n.kind === 'patrol' && !n.hostile) {      // patrols hunt pirates in owned space
        const prey = nearestOf(n, L.npcs.filter((q) => q.kind === 'pirate' && !q.bounty && !q.grudge && !(enc && enc.npc === q)), 9);
        if (prey) {
          if (cheb(n, prey) > 2) stepToward(n, prey.x, prey.y);
          else {
            addShot(n, prey);
            if (rand() < 0.6) prey.hp = (prey.hp === undefined ? 3 : prey.hp) - 1;
            if (prey.hp !== undefined && prey.hp <= 0) {
              if (cheb(prey, me) <= SCAN_RANGE) sfx('boom2', { vol: 0.5 });
              removeNpc(prey, 'is shot down by a ' + (FAC[n.fac] ? FAC[n.fac].name : 'patrol') + ' cruiser');
            }
          }
          continue;
        }
      }
      // ordinary raiders flee to a jump gate when a patrol is near
      if (law && n.kind === 'pirate' && !n.bounty && !n.grudge && !n.front) {      // raiders run from patrols
        const cop = nearestOf(n, L.npcs.filter((q) => q.kind === 'patrol'), 7);
        if (cop && !(n.hostile && n.cool <= 0 && cheb(n, me) <= 2) && L.jumps.length) {
          const j = nearestOf(n, L.jumps, 99);
          stepToward(n, j.x, j.y);
          if (n.x === j.x && n.y === j.y) removeNpc(n, 'flees the system');
          continue;
        }
      }
      // hostile ships within 10 cells chase the player
      if ((n.kind === 'pirate' || n.kind === 'patrol') && n.hostile && n.cool <= 0 && cheb(n, me) <= 10 && !(n.kind === 'pirate' && S.protect > S.day && !n.bounty && !n.grudge)) {
        stepToward(n, me.x, me.y);                    // chase
        continue;
      }
      // miners move every other tick between asteroid fields
      if (n.kind === 'miner') {
        if (S.ticks % 2) continue;
        if (!n.dest) {
          const f = pick(L.pois.filter((q) => q.t === 'field'));
          n.dest = f ? { x: f.x + rint(-1, 1), y: f.y + rint(-1, 1) } : null;
          if (!n.dest) continue;
        }
        stepToward(n, n.dest.x, n.dest.y);
        if (n.x === n.dest.x && n.y === n.dest.y) n.dest = null;
        continue;
      }
      // everyone else follows a destination; reaching a gate or port removes the ship
      if (n.kind === 'pirate' && S.ticks % 2) continue;   // idle pirates drift slowly
      if (!n.dest) pickDest(n);
      stepToward(n, n.dest.x, n.dest.y);
      if (n.x === n.dest.x && n.y === n.dest.y) {
        if (n.dest.jump) removeNpc(n, 'jumps out');
        else if (n.dest.land) removeNpc(n, 'lands');
        else n.dest = null;
      }
    }
    // now and then a new trader arrives at a jump gate
    // traffic keeps arriving
    if (SYS[L.sys].gov !== 'Pirate' && rand() < 0.03 && L.npcs.filter((n) => n.kind === 'merchant').length < 3 && L.jumps.length) {
      const j = pick(L.jumps);
      if (cheb(j, me) > 3) addNpc('merchant', pick(shipsIn(MERCH)), { x: j.x, y: j.y });
    }
  }

  // ---------- Time: the day clock and turn advance ----------

  /**
   * Report whether the ship is within one cell of a star in the current system.
   * @returns boolean; used by tick() for ram-scoop fuel regeneration.
   */
  function nearStar() { return L.objs.some((o) => o.t === 'star' && cheb(o, S.pos) <= 1); }

  /**
   * Advance the world by one grid move (one of TICKS_PER_DAY ticks in a day).
   *
   * Called by advance() after every ship move. Increments S.ticks and, on a day boundary, S.day,
   * wanted-level decay (12% chance of -1), crew wages and the daily updates for fronts, chemicals
   * and wear. Then runs NPC movement, front-war NPCs, deck and chemical ticks, auto-management,
   * incidents and the mutiny check. Also refuels slowly from ram scoops near a star, reveals hidden
   * points of interest in sensor range (sets sysSt(L.sys).disc), and raises or clears the hostile
   * alert (L.alert), which cancels the autopilot.
   *
   * Does not save or render; the caller does.
   */
  function tick() {
    S.ticks++;
    if (S.ticks % TICKS_PER_DAY === 0) {
      S.day++;
      if (S.wanted > 0 && rand() < 0.12) S.wanted--;
      payWages(1);
      frontDays(1); chemDays(1); wearDays(1);
    }
    // per-tick subsystems: NPC ships, war fronts, ship deck, chemicals, auto-manage, incidents, mutiny
    npcTurn();
    frontNpcTurn();
    deckTick();
    chemTick();
    autoManage('tick');
    incidentTick();
    checkMutiny();
    // ram scoop: trickle fuel while next to a star
    if (ramRegen() > 0 && S.fuel < fuelCap() && nearStar()) {
      S.fuel = Math.min(fuelCap(), S.fuel + Math.max(1, Math.round(ramRegen() * 0.5)));
    }
    // sensors pick up hidden points of interest
    // sensors discover hidden POIs (derelicts, signals) within 6 + sensor bonus cells
    const st = sysSt(L.sys);
    L.pois.forEach((p) => {
      if (p.t !== 'field' && !st.disc[p.id] && cheb(p, S.pos) <= 6 + partSum('sense')) {
        st.disc[p.id] = true;
        toast(p.t === 'derelict' ? 'Sensors: a derelict hull is drifting nearby.' : 'Sensors: an unknown signal is nearby.');
      }
    });
    // hostile ship within 7 cells raises the alert once and interrupts the autopilot
    // (not during the tutorial's trade run, which keeps pirates at bay)
    const near = !tutCalm() && L.npcs.some((n) => n.hostile && n.cool <= 0 && cheb(n, S.pos) <= 7);
    if (near && !L.alert) { L.alert = true; cancelAp(); toast('Hostile contact!'); sfx('alarm', { vol: 0.5 }); }
    if (!near) L.alert = false;
  }

  /**
   * Start a pirate encounter if an active hostile NPC is adjacent to the ship.
   *
   * Skipped while in an encounter or docked. NPCs with cool > 0 (recently escaped from) are ignored.
   * @returns true if an encounter was started.
   */
  function checkContacts() {
    if (enc || S.docked) return false;
    for (const n of L.npcs) {
      if (n.hostile && n.cool <= 0 && cheb(n, S.pos) <= 1 && !tutCalm()) { startEncounter(makePirateEnc({ npc: n })); return true; }
    }
    return false;
  }

  /**
   * Run n ticks, stopping early if a hostile contact or encounter begins.
   *
   * Called by manual movement, the autopilot and mining.
   * @param n - number of grid ticks to run
   * @returns false if interrupted by an encounter, true if all ticks ran.
   */
  function advance(n) {
    for (let i = 0; i < n; i++) {
      tick();
      if (checkContacts() || enc) return false;
    }
    return true;
  }

  /**
   * Advance the clock by n ticks without running NPC turns, encounters or alerts.
   *
   * Updates S.ticks, S.day, wages and daily subsystems only. Used for waiting or resting where no
   * world simulation is wanted.
   * @param n - number of ticks
   */
  function passTime(n) {
    for (let i = 0; i < n; i++) {
      S.ticks++;
      if (S.ticks % TICKS_PER_DAY === 0) { S.day++; payWages(1); frontDays(1); chemDays(1); wearDays(1); }
    }
  }

  // ---------- Movement and autopilot ----------

  /**
   * Move the ship one cell by (dx, dy) and advance time one tick.
   *
   * Refuses (with a toast) while docked, outside the system bounds or into a cell blocked by a star.
   * Sets S.pos and heading S.hd.
   * @param dx - x step, -1..1
   * @param dy - y step, -1..1
   * @returns false if the move was refused or interrupted, true otherwise.
   */
  function moveBy(dx, dy) {
    if (enc || !L) return false;
    if (S.docked) { toast('Take off first.'); return false; }
    const nx = S.pos.x + dx, ny = S.pos.y + dy;
    if (!inB(nx, ny)) { toast('Edge of the system — use a jump point to leave.'); return false; }
    if (isBlocked(nx, ny)) { toast('The star’s heat turns you back.'); return false; }
    S.pos = { x: nx, y: ny }; S.hd = Math.atan2(dy, dx);
    const ok = advance(1);
    return ok;
  }

  /**
   * Find a shortest 8-direction path across the system grid with A*.
   *
   * Cells that are out of bounds or blocked (stars) are avoided. The heuristic is Chebyshev distance
   * with a small diagonal tie-breaker so paths prefer straight lines.
   * @param from - start cell {x, y}
   * @param to - goal cell {x, y}
   * @returns array of cells excluding the start, [] if already there, or null if unreachable.
   */
  function gridPath(from, to) {
    if (from.x === to.x && from.y === to.y) return [];
    if (!inB(to.x, to.y) || isBlocked(to.x, to.y)) return null;
    const key = (x, y) => x + ',' + y;
    // A* state: open list, parent links (came), best cost so far (gs) and closed set, keyed 'x,y'
    const open = [{ x: from.x, y: from.y, g: 0, f: 0 }];
    const came = {}, gs = {}, closed = {};
    gs[key(from.x, from.y)] = 0;
    const h = (x, y) => { const dx = Math.abs(x - to.x), dy = Math.abs(y - to.y); return Math.max(dx, dy) + 0.01 * Math.min(dx, dy); };
    // pop the open node with the lowest f
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const cur = open.splice(bi, 1)[0], ck = key(cur.x, cur.y);
      if (closed[ck]) continue;
      closed[ck] = true;
      // goal reached: walk parent links back to rebuild the path
      if (cur.x === to.x && cur.y === to.y) {
        const path = [];
        for (let k = ck; k !== key(from.x, from.y); k = came[k]) { const [x, y] = k.split(',').map(Number); path.unshift({ x, y }); }
        return path;
      }
      // expand the 8 neighbours, each costing 1
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          const nx = cur.x + dx, ny = cur.y + dy, nk = key(nx, ny);
          if (!inB(nx, ny) || isBlocked(nx, ny) || closed[nk]) continue;
          const g = cur.g + 1;
          if (gs[nk] === undefined || g < gs[nk]) { gs[nk] = g; came[nk] = ck; open.push({ x: nx, y: ny, g, f: g + h(nx, ny) }); }
        }
      }
    }
    return null;
  }

  /** Cancel the pending autopilot step and clear the current autopilot plan (ap). */
  function cancelAp() { clearTimeout(apTimer); ap = null; }

  /**
   * Start the autopilot chasing an NPC ship until it is within attack range.
   *
   * Takes off first if docked (unless crew manning blocks it). Sets ap with a pursue id; apStep()
   * re-plans the path every step.
   * @param n - target NPC object from L.npcs
   */
  function pursueNpc(n) {
    if (enc) return;
    if (S.docked) { if (manningBlock()) return; takeoff(true); }
    cancelAp();
    ap = { path: [], i: 0, then: null, pursue: n.id };
    apStep();
  }

  /**
   * Stop every automated movement: autopilot, the plotted jump route and any pending route or
   * navigation timers.
   */
  function stopAll() { cancelAp(); S.route = []; clearTimeout(routeTimer); navPending = null; }

  /**
   * Handle a click on a scanner entry by flying to that object.
   *
   * Objects, points of interest and jump points are flown to directly via flyTo(). For an NPC ship
   * the autopilot is routed only as far as the first cell within COMM_RANGE, then toasts. Does
   * nothing in an encounter or when the crew block takeoff.
   * @param kind - 'obj', 'poi', 'jump' or 'npc'
   * @param id - object id (obj/npc, may be a string from the DOM), poi id, or destination system
   * name for a jump
   */
  function scanGo(kind, id) {
    if (enc || (S.docked && manningBlock())) return;
    let o = null;
    if (kind === 'obj') o = L.objs.find((q) => q.id === +id);
    else if (kind === 'poi') o = L.pois.find((q) => q.id === id);
    else if (kind === 'jump') o = L.jumps.find((q) => q.to === id);
    else if (kind === 'npc') o = L.npcs.find((q) => q.id === +id);
    if (!o) return;
    if (kind === 'npc') {
      if (cheb(o, S.pos) <= COMM_RANGE) { toast('In hail range.'); return; }
      if (S.docked) { takeoff(true); if (S.docked) return; }
      const path = gridPath(S.pos, { x: o.x, y: o.y });
      if (!path || !path.length) { toast('No clear path there.'); return; }
      let cut = path.findIndex((c) => cheb(c, o) <= COMM_RANGE);
      cut = cut < 0 ? path.length : cut + 1;
      stopAll(); cancelAp(); ap = { path: path.slice(0, cut), i: 0, then: () => toast('In hail range of ' + o.name + '.') }; apStep();
      return;
    }
    if (kind === 'obj' && S.docked && S.planet === o.n) return;
    stopAll(); flyTo(o.x, o.y);
  }

  /**
   * Autopilot the ship to a grid cell, then optionally run a callback.
   *
   * Takes off if docked. Toasts if no path exists. Sets ap and starts apStep(). If already at the
   * target the callback runs immediately.
   * @param x - target cell x
   * @param y - target cell y
   * @param then - optional function called on arrival
   */
  function flyTo(x, y, then) {
    if (enc) return;
    if (S.docked) { if (manningBlock()) return; takeoff(true); }
    const path = gridPath(S.pos, { x, y });
    if (path === null) { toast('No clear path there.'); return; }
    cancelAp();
    if (!path.length) { if (then) then(); return; }
    ap = { path, i: 0, then };
    apStep();
  }

  /**
   * Move the autopilot one cell, then schedule the next step.
   *
   * Each step moves along ap.path, advances one tick, and renders. Stops (and saves) if an encounter
   * interrupts, and runs ap.then on arrival. In pursuit mode it re-plans toward the NPC each step,
   * gives up if the target leaves scan range, and calls attackNpc() once within 3 cells. Steps
   * repeat every 65 ms via apTimer.
   */
  function apStep() {
    clearTimeout(apTimer);
    if (!ap || enc) { ap = null; renderAll(); return; }
    if (ap.pursue) {
      const n = L.npcs.find((q) => q.id === ap.pursue);
      if (!n || cheb(n, S.pos) > SCAN_RANGE + 2) { ap = null; toast('Lost the target.'); renderAll(); return; }
      if (cheb(n, S.pos) <= 3) { ap = null; renderAll(); attackNpc(n); return; }
      const np = gridPath(S.pos, { x: n.x, y: n.y });
      if (!np || !np.length) { ap = null; renderAll(); return; }
      ap.path = np; ap.i = 0;
    }
    const p = ap.path[ap.i++];
    lastApStep = performance.now();
    S.hd = Math.atan2(p.y - S.pos.y, p.x - S.pos.x);
    S.pos = { x: p.x, y: p.y };
    const ok = advance(1);
    renderAll();
    if (!ok || !ap) { ap = null; save(); return; }
    if (!ap.pursue && ap.i >= ap.path.length) {
      const th = ap.then;
      ap = null; save(); renderAll();
      if (th) th();
      return;
    }
    apTimer = setTimeout(apStep, apMs());
  }

  // ---------- Landing and taking off ----------

  /**
   * Dock at a port object adjacent to the ship.
   *
   * Refuses if farther than one cell or if the system faction's standing is -60 or worse. Sets
   * S.docked and S.planet, picks the starting tab (planet info on first visit, else market),
   * restores crew hp to at least 85, logs, saves, renders, then runs dock-time auto-management,
   * ambush and customs checks, and delivery completion.
   * @param o - landable object with land === 'port'
   */
  function land(o) {
    if (!o || o.land !== 'port') return;
    if (cheb(S.pos, o) > 1) { toast('Move closer to land.'); return; }
    const lf = sysFaction(S.system);
    if (lf && rep(lf) <= -60) { sfx('deny'); toast(FAC[lf].name + ' control refuses you landing clearance (standing: ' + repTier(rep(lf)) + ').'); return; }
    cancelAp();
    const first = !S.seen[S.system];
    S.pos = { x: o.x, y: o.y }; S.docked = true; S.planet = o.n;
    tab = first ? 'planet' : 'market';
    if (isMob()) setPanel(true);
    updateSeen();
    addLog('Landed on ' + o.n + '.');
    sfx('land');
    (S.crew || []).forEach((c) => { c.hp = Math.max(c.hp, 85); });
    save(); renderAll();
    autoManage('dock');
    if (!checkAmbush() && !customsCheck()) checkDeliveries();
  }

  /**
   * Leave the dock and return to flight.
   *
   * Blocked if crew manning requirements are unmet. Clears S.docked and S.planet and switches off
   * port-only tabs.
   * @param quiet - if true, skip the 'Took off.' log line
   */
  function takeoff(quiet) {
    if (!S.docked) return;
    if (manningBlock()) return;
    S.docked = false; S.planet = null; slotSel = null;
    if (isMob()) setPanel(false);
    sfx('takeoff');
    if (PORT_TABS.includes(tab)) tab = 'scanner';
    animFx('ping', S.pos.x, S.pos.y, 1100);
    if (!quiet) addLog('Took off.');
    save(); renderAll();
  }

  // ---------- Jumping between systems ----------

  /**
   * Jump through a lane to an adjacent system.
   *
   * Requires the ship to be on the jump point and to have enough fuel. Spends fuel and days
   * (jumpDays), runs multi-day updates for crew, fronts, chemicals and wear, gives new-system XP,
   * applies repair-part healing, then enters the new system, runs incident days, saves and renders.
   * If a route is plotted or a mission navigation is pending, schedules the next leg with a timer.
   * @param to - destination system name
   * @returns true if the jump happened.
   */
  function doJump(to) {
    const j = L.jumps.find((q) => q.to === to);
    if (!j) { toast('There is no lane to ' + to + ' from here.'); return false; }
    if (S.pos.x !== j.x || S.pos.y !== j.y) { toast('Fly to the jump point first.'); return false; }
    if (S.fuel < jumpFuel()) { S.route = []; toast('Not enough fuel — land at a port to refuel (need ' + jumpFuel() + ').'); renderAll(); return false; }
    if (manningBlock()) { S.route = []; renderAll(); return false; }
    const from = S.system, days = jumpDays(from, to);
    S.fuel -= jumpFuel();
    S.day += days; S.ticks += days * TICKS_PER_DAY;
    crewDays(days); frontDays(days); chemDays(days); wearDays(days);
    if (!S.seen[to]) gainXp(8, 'new system');
    const rb = partSum('repair'); if (rb > 0) S.hull = Math.min(hullMax(), S.hull + hullMax() * rb * days);
    sfx('jumpout');
    S.system = to;
    if (S.route[0] === to) S.route.shift();
    const gain = Math.min(ramRegen(), fuelCap() - S.fuel);
    if (gain > 0) S.fuel += gain;
    S.stats.jumps++;
    sfx('jumpin');
    addLog('Jumped ' + from + ' → ' + to + ' (' + days + ' day' + (days > 1 ? 's' : '') + ').');
    enterSystem(to, entryFor(to, from));
    if (animOn()) { animSystem(); mapJump = { from, to, t0: performance.now() }; animKick(); }
    animFx('warp', S.pos.x, S.pos.y, 900, govColor(SYS[to].gov));
    animFx('ping', S.pos.x, S.pos.y, 1300);
    incidentDays(days);
    selected = to;
    cancelAp();
    save(); renderAll(); centerOnShip(false);
    if (S.route.length && !enc) routeTimer = setTimeout(continueRoute, 600);
    else if (navPending && !enc) routeTimer = setTimeout(() => { const m = S.missions.find((q) => q.id === navPending); navPending = null; if (m && m.to.sys === S.system && !enc) autoNav(m); }, 700);
    return true;
  }

  /**
   * Advance along the plotted multi-jump route (S.route) by one leg.
   *
   * Validates the next lane and fuel (clearing the route if invalid), takes off if docked, then
   * jumps immediately if on the jump point or flies there first. Does nothing during encounters,
   * locked modals or after death.
   */
  function continueRoute() {
    clearTimeout(routeTimer);
    if (enc || modalLocked || S.dead || !S.route.length) return;
    const next = S.route[0];
    const j = L.jumps.find((q) => q.to === next);
    if (!j) { S.route = []; toast('The route is no longer valid.'); renderAll(); return; }
    if (S.fuel < jumpFuel()) { S.route = []; toast('Not enough fuel to continue — land and refuel.'); renderAll(); return; }
    if (S.docked) { if (manningBlock()) return; takeoff(true); }
    if (S.pos.x === j.x && S.pos.y === j.y) { doJump(next); return; }
    flyTo(j.x, j.y, () => doJump(next));
  }

  /**
   * Plot a route to a destination system and begin following it.
   *
   * Uses plotRoute(), requires fuel for at least one jump, switches to the system view and calls
   * continueRoute().
   * @param to - destination system name
   */
  function startRoute(to) {
    if (S.dead || enc) return;
    const path = plotRoute(S.system, to);
    if (!path || !path.length) { toast('No known route there.'); return; }
    if (S.fuel < jumpFuel()) { toast('Not enough fuel — land at a port to refuel.'); return; }
    S.route = path;
    mainView = 'system'; applyView();
    continueRoute();
  }

  // ---------- Targeting and selection ----------

  /**
   * Resolve the current target selection (tgt) into a live object.
   *
   * @returns {kind, x, y, name, plus o/n/p/j for the underlying object} or null if there is no
   * target, it has gone, is out of scan range (NPCs) or is not visible (POIs).
   */
  function getTarget() {
    if (!tgt || !L) return null;
    if (tgt.kind === 'obj') { const o = L.objs.find((q) => q.id === tgt.id); return o ? { kind: 'obj', o, x: o.x, y: o.y, name: objName(o) } : null; }
    if (tgt.kind === 'npc') { const n = L.npcs.find((q) => q.id === tgt.id); return n && cheb(n, S.pos) <= SCAN_RANGE ? { kind: 'npc', n, x: n.x, y: n.y, name: n.name } : null; }
    if (tgt.kind === 'poi') { const p = L.pois.find((q) => q.id === tgt.id); return p && poiVisible(p) ? { kind: 'poi', p, x: p.x, y: p.y, name: poiName(p) } : null; }
    if (tgt.kind === 'jump') { const j = L.jumps.find((q) => q.to === tgt.id); return j ? { kind: 'jump', j, x: j.x, y: j.y, name: 'Jump point → ' + j.to } : null; }
    return null;
  }

  /**
   * Find what is at a grid cell for click selection.
   *
   * Priority: visible NPC, object, jump point, then point of interest (fields count within one
   * cell).
   * @returns a tgt-style {kind, id} or null.
   */
  function pickAt(x, y) {
    const n = L.npcs.find((q) => q.x === x && q.y === y && cheb(q, S.pos) <= SCAN_RANGE);
    if (n) return { kind: 'npc', id: n.id };
    const o = L.objs.find((q) => q.x === x && q.y === y);
    if (o) return { kind: 'obj', id: o.id };
    const j = L.jumps.find((q) => q.x === x && q.y === y);
    if (j) return { kind: 'jump', id: j.to };
    const p = L.pois.find((q) => poiVisible(q) && cheb(q, { x, y }) <= (q.t === 'field' ? 1 : 0));
    if (p) return { kind: 'poi', id: p.id };
    return null;
  }

  /** List objects with a landing option within one cell of the ship. */
  const nearLandables = () => L.objs.filter((o) => o.land && cheb(S.pos, o) <= 1);
  /** Return the jump point the ship is sitting on, or undefined. */
  const jumpHere = () => L.jumps.find((j) => j.x === S.pos.x && j.y === S.pos.y);
  /** List visible points of interest within one cell of the ship. */
  const nearPois = () => L.pois.filter((p) => poiVisible(p) && cheb(p, S.pos) <= (p.t === 'field' ? 1 : 1));

  // ---------- Points of interest: mining and landables ----------

  /**
   * Mine one charge from an asteroid field the ship is inside.
   *
   * Requires being undocked, within one cell, a field with charges left and free hold space. Yields
   * 2-5 t (plus mining parts) of Metal, or Heavy Metals for non-common ores; 12% chance of minor
   * hull damage. Reduces sysSt charges, gives XP, then advances 8 ticks, saves and renders.
   * @param p - field point of interest
   */
  function mineField(p) {
    if (S.docked) return toast('Take off first.');
    if (cheb(S.pos, p) > 1) return toast('Move into the field first.');
    const st = sysSt(L.sys), left = fieldLeft(p);
    if (left <= 0) return toast('This field is picked clean for now.');
    if (cargoFree() <= 0) return toast('Your hold is full.');
    cancelAp();
    st.charges[p.id] = left - 1;
    const heavy = !/^(iron|copper|lead|aluminium|aluminum|silicon|nickel)$/i.test(p.k || 'iron');
    const com = heavy ? 'Heavy Metals' : 'Metal';
    const tons = Math.min(cargoFree(), rint(2, 5) + partSum('mine'));
    S.cargo[com] = (S.cargo[com] || 0) + tons;
    animFx('sparks', p.x, p.y, 750, heavy ? '#ffd27a' : '#ffb07a');
    let msg = 'Mined ' + tons + ' t of ' + com + '.';
    if (rand() < 0.12) {
      const d = Math.round(hullMax() * 0.03);
      S.hull = Math.max(1, S.hull - d);
      msg += ' A rock clips your hull (-' + d + ').';
    }
    addLog(msg); toast(msg); sfx('crunch');
    gainXp(2, 'mining');
    advance(8);
    save(); renderAll();
  }

  /**
   * Land on a port or survey a wild planet, depending on the object's land type.
   * @param o - object with land 'port' or 'wild'
   */
  function useLandable(o) {
    if (o.land === 'port') land(o);
    else if (o.land === 'wild') surveyWild(o);
  }

  // ======================================================================
  // 8. ENCOUNTERS AND COMBAT
  // Encounters, the tactical battle, hailing, captured ships, slaves, theft,
  // stranded and abandoned ships, boarding brawls and ruin.
  // ======================================================================

  // ---------- Encounter set-up and teardown ----------

  /**
   * Build a combat stat block for an enemy ship, with randomised health.
   *
   * Shields and hull are rolled between 70% and 100% of the ship's catalogue values.
   * @param shipName - key in SHIPS
   * @returns enemy object {name, cost, shields, shieldsMax, hull, hullMax, weapon, mass}.
   */
  function warEnemy(shipName) {
    const s = SHIPS[shipName];
    const sh = Math.round(s.shields * (0.7 + 0.3 * rand()));
    const hu = Math.round(s.hull * (0.7 + 0.3 * rand()));
    return { name: shipName, cost: s.cost, shields: sh, shieldsMax: sh, hull: hu, hullMax: hu, weapon: s.weapon, mass: s.mass };
  }

  /**
   * Create a ship-to-ship battle encounter (not yet started).
   *
   * Chooses title and opening message from the NPC kind and who started the fight: pirate, warship,
   * patrol, player aggressor, ambush. Builds the enemy and calls initBattle(), with starting range
   * Close for ambushes and Medium otherwise. Pass the result to startEncounter().
   * @param o - options: npc (L.npcs entry), aggressor ('player' if you attacked), ambush (boolean)
   * @returns encounter object with type 'pirate'.
   */
  function makePirateEnc(o) {
    o = o || {};
    const npc = o.npc || null;
    const shipName = npc ? npc.ship : pickWarship();
    let title = 'Pirates!', msg;
    if (npc && npc.kind === 'warship' && o.aggressor !== 'player') {
      title = 'Warship'; msg = 'A ' + (FAC[npc.fac] ? FAC[npc.fac].name : 'fleet') + ' warship breaks off the battle and turns its guns on you.';
    } else if (npc && npc.kind === 'patrol' && o.aggressor !== 'player') {
      title = 'Patrol'; msg = 'The ' + npc.name + ' hails you: you are wanted. Surrender and pay, or be destroyed.';
    } else if (o.aggressor === 'player') {
      title = 'Combat'; msg = 'You open fire on the ' + (npc ? npc.name : shipName) + '.';
    } else if (o.ambush) {
      msg = 'It was a trap! A ' + shipName + ' drops out of cloak beside the “stricken” ship.';
    } else {
      msg = 'A pirate ' + shipName + ' closes in and locks weapons on you.';
    }
    const e = { type: 'pirate', npc, enemy: warEnemy(shipName), me: { shields: shieldMax() }, msg, title, result: '', aggressor: o.aggressor || '', outcome: '' };
    initBattle(e, o.ambush ? 1 : 2);
    return e;
  }

  /**
   * Roll the raw damage of one weapon shot before shields, systems and modifiers.
   * @param weapon - weapon power rating (minimum treated as 6)
   * @returns damage, about 9x power scaled 0.6-1.4.
   */
  const dmgRoll = (weapon) => Math.max(6, weapon) * 9 * (0.6 + 0.8 * rand());

  /**
   * Begin an encounter: set it as enc, lock the modal, stop autopilot and route timers, and render.
   *
   * Battle encounters also run autoBattle() (automatic item use).
   * @param e - encounter object (type pirate, distress, abandoned, hail, derelict, etc.)
   */
  function startEncounter(e) {
    enc = e; modalLocked = true;
    cancelAp(); clearTimeout(routeTimer);
    if (e.type === 'pirate') autoBattle();
    renderModal();
  }

  /**
   * Finish the current encounter and apply its consequences.
   *
   * Logs an optional note, clears enc and unlocks the modal, then by type: removes defeated, paid or
   * fled-from NPCs (a player escape sets the NPC's cool to 12 ticks of immunity), consumes distress,
   * abandoned-ship, derelict, anomaly and wild-planet encounters, and queues a delivery check after
   * customs. Calls gameOver() if hull is 0, otherwise updates best net worth, saves, closes the
   * modal and resumes any plotted route.
   * @param note - optional log line
   */
  function endEncounter(note) {
    const e = enc;
    if (note) addLog(note);
    enc = null; modalLocked = false;
    if (e && e.type === 'customs' && S.docked) setTimeout(() => { if (!enc) checkDeliveries(true); }, 0);
    if (e) {
      if (e.type === 'pirate' && e.npc) {
        if (['killed', 'paid', 'dumped', 'enemyfled'].includes(e.outcome)) removeNpc(e.npc, '');
        else if (e.outcome === 'fled') e.npc.cool = 12;
      }
      if (e.type === 'distress' && e.npc && e.consumed) removeNpc(e.npc, '');
      if (e.type === 'abandoned' && e.npc) {
        const st = sysSt(L.sys);
        if (e.consumed) { st.ab = null; st.abLast = S.day; removeNpc(e.npc, ''); }
        else if (st.ab) st.ab.searched = e.npc.searched;
      }
      if ((e.type === 'derelict' || e.type === 'anomaly') && e.consumed) sysSt(L.sys).used[e.poi.id] = true;
      if (e.type === 'wild' && e.consumed) sysSt(L.sys).used['p' + e.obj.id] = true;
    }
    if (S.hull <= 0) return gameOver();
    S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth());
    save(); closeModal(); renderAll();
    if (S.route.length && !S.dead) routeTimer = setTimeout(continueRoute, 500);
  }

  // ---------- Tactical battle ----------

  /**
   * Display names of battle range bands, indexed by enc.bt.range (0 = Contact ... 4 = Extreme).
   */
  const RANGES = ['Contact', 'Close', 'Medium', 'Long', 'Extreme'];
  /**
   * Accuracy multiplier per range band, same index as RANGES. Raising a value makes shooting at that
   * range more reliable.
   */
  const RANGE_ACC = [0.95, 0.9, 0.75, 0.55, 0.35];

  /**
   * Target areas a shot can be aimed at, keyed by id (hull, weapons, engines, crew).
   *
   * Each has a UI label, an accuracy multiplier (harder areas are lower) and tooltip text. Used by
   * hitChance(), strike() and the battle UI.
   */
  const AREAS = {
    hull: { label: 'Hull', acc: 1, tip: 'Full damage to the hull. Kills the ship.' },
    weapons: { label: 'Weapons', acc: 0.7, tip: 'Cuts their damage output.' },
    engines: { label: 'Engines', acc: 0.8, tip: 'Slows them: easier to close in, chase or board; they cannot run.' },
    crew: { label: 'Crew', acc: 0.6, tip: 'Thins their boarding party.' }
  };

  /**
   * Attach tactical battle state to an encounter.
   *
   * Creates enemy subsystem health (weapons, engines, crew, 0-100) and enc.bt {range, target, round,
   * log, meSys}. The player's subsystem values start from deck efficiency and crew fraction.
   * @param e - encounter object
   * @param range - starting range band index (0-4)
   */
  function initBattle(e, range) {
    e.enemy.sys = { weapons: 100, engines: 100, crew: 100 };
    e.bt = { range, target: 'hull', round: 0, log: [], meSys: { weapons: 100, engines: 100, crew: 100 } };
    { const f = deckFx(), m = e.bt.meSys; m.weapons = clamp(Math.round(f.weapons * 100), 0, 100); m.engines = clamp(Math.round(f.engine * 100), 0, 100); m.crew = clamp(Math.round(crewFrac() * 100), 0, 100); }
  }

  /**
   * Build combat views of both ships with a common shape, for the current enc.
   *
   * The player view derives speed, evasion, accuracy, damage multiplier, damage reduction, boarding
   * and skill bonuses from parts, skills and deck effects, and its shields and hull are live
   * getters/setters onto enc.me.shields and S.hull. The enemy view is the encounter's enemy object
   * with neutral modifiers added.
   * @returns {me, them}
   */
  function sides() {
    const e = enc.enemy, bt = enc.bt, sh = ship(), fx = deckFx();
    const me = {
      name: S.ship, mass: sh.mass, weapon: weaponPower(), crew: crewPower(), sys: bt.meSys, me: true,
      speed: partSum('speed') + 0.06 * skill('piloting') + 0.25 * Math.max(0, fx.engine - 1), evade: partSum('evade') + 0.02 * skill('piloting') + 0.03 * (fx.bridge - 1) + 0.04 * Math.max(0, fx.engine - 1),
      acc: partSum('acc') + 0.015 * skill('gunnery'), dmgMul: (1 + 0.05 * skill('gunnery')) * Math.max(1, fx.weapons),
      reduce: Math.min(0.6, partSum('dr') * clamp(fx.armor, 0.4, 1.3) + 0.01 * skill('engineering')), luck: skill('luck'), tactics: skill('tactics'),
      board: partSum('board') + 0.08 * skill('tactics') + gTool('board'), guard: partSum('guard'), eng: skill('engineering'),
      get shields() { return enc.me.shields; }, set shields(v) { enc.me.shields = v; },
      get hull() { return S.hull; }, set hull(v) { S.hull = v; },
      get hullMax() { return hullMax(); }, get shieldsMax() { return shieldMax(); }
    };
    const them = Object.assign(e, { crew: (SHIPS[e.name] && SHIPS[e.name].crew) || 1, speed: 0, evade: 0, acc: 0, dmgMul: 1, reduce: 0, luck: 1, tactics: 0, board: 0, guard: 0, eng: 0 });
    return { me, them };
  }

  /**
   * Compute relative manoeuvring speed of a combatant.
   *
   * Lighter mass, healthy engines and speed bonuses raise it. Only the ratio between two ships
   * matters.
   * @param c - combatant view from sides()
   */
  const speedOf = (c) => 300 / (c.mass + 200) * (0.25 + 0.75 * c.sys.engines / 100) * (1 + (c.speed || 0));

  /**
   * Chance that mover succeeds at changing range against other.
   *
   * Destroyed engines give 5% (mover) or 98% (other). Otherwise based on relative speed plus 0.2 and
   * luck, clamped to 15-95%.
   * @param mover - combatant trying to move
   * @param other - opposing combatant
   * @returns probability 0-1.
   */
  function moveChance(mover, other) {
    if (mover.sys.engines <= 0) return 0.05;
    if (other.sys.engines <= 0) return 0.98;
    const rel = speedOf(mover) / (speedOf(mover) + speedOf(other));
    return clamp(rel + 0.2 + 0.01 * (mover.luck || 0), 0.15, 0.95);
  }

  /**
   * Chance for a shot at a given area to hit.
   *
   * Range accuracy times area difficulty, plus attacker accuracy bonus, minus defender evasion,
   * clamped to 5-97%. If no attacker is given, the player's accuracy is used.
   * @param area - key of AREAS
   * @param att - attacker view (optional)
   * @param def - defender view (optional)
   */
  const hitChance = (area, att, def) => clamp(RANGE_ACC[enc.bt.range] * AREAS[area].acc + (att ? att.acc || 0 : sides().me.acc) - (def ? def.evade || 0 : 0), 0.05, 0.97);

  /** Append a line to the battle log, keeping only the latest 6. */
  function logB(line) { enc.bt.log.push(line); if (enc.bt.log.length > 6) enc.bt.log.shift(); }

  /**
   * Resolve one shot from att at def's area and apply damage.
   *
   * Rolls to hit, then damage scaled by weapon subsystem health, damage multiplier and defender
   * damage reduction; 2% base crit chance (plus luck) for x1.5. Shields absorb first. Hull shots hit
   * the hull with the remainder; other areas do 30% to the hull and 70% to that subsystem (enemy
   * only). Hits on the player add a deck-damage message.
   * @param att - attacker view
   * @param def - defender view
   * @param area - key of AREAS
   * @returns battle log text.
   */
  function strike(att, def, area) {
    if (rand() > clamp(hitChance(area, att, def), 0.05, 0.97)) return att.name + ' fires and misses.';
    let dmg = dmgRoll(att.weapon) * (0.3 + 0.7 * att.sys.weapons / 100) * (att.dmgMul || 1) * (1 - (def.reduce || 0));
    const crit = rand() < 0.02 + 0.015 * (att.luck || 0);
    if (crit) dmg *= 1.5;
    const sh = Math.min(def.shields, dmg);
    def.shields -= sh;
    const rest = dmg - sh;
    if (area === 'hull') def.hull -= rest;
    else {
      def.hull -= rest * 0.3;
      if (!def.me) def.sys[area] = Math.max(0, def.sys[area] - rest * 0.7 / def.hullMax * 260 * (1 - 0.03 * (def.eng || 0)));
    }
    const what = area === 'hull' ? (rest > 0 ? 'hull' : 'shields') : (rest > 0 ? area : 'shields');
    const dk = def.me && rest > 0 ? ' ' + deckHit(rest, area) : '';
    return att.name + ' hits ' + def.name + '’s ' + what + ' for ' + fmt(dmg) + (crit ? ' (critical!)' : '') + '.' + dk;
  }

  /**
   * Resolve a ramming attempt and apply damage to both ships.
   *
   * Success is likelier at Contact range and with healthy engines. Damage scales with the rammer's
   * mass: the target takes far more than the backlash. A hit forces range to Contact.
   * @param att - ramming combatant
   * @param def - target combatant
   * @returns battle log text.
   */
  function ramStrike(att, def) {
    const p = (enc.bt.range === 0 ? 0.88 : 0.62) * (0.4 + 0.6 * att.sys.engines / 100);
    if (rand() > p) return att.name + ' tries to ram and ' + def.name + ' slips aside.';
    const hit = (target, src, k) => {
      const raw = src.mass * k * (0.7 + 0.6 * rand());
      const sh = Math.min(target.shields, raw * 0.5);
      target.shields -= sh;
      target.hull -= (raw - sh);
      return raw;
    };
    const d1 = hit(def, att, 0.9 * (1 + 0.05 * (att.tactics || 0))), d2 = hit(att, def, 0.3 * (1 - 0.04 * (att.tactics || 0)));
    enc.bt.range = 0;
    return att.name + ' rams ' + def.name + '! ' + fmt(d1) + ' to them, ' + fmt(d2) + ' backlash.';
  }

  /** Pick the area the enemy aims at: 60% hull, 15% weapons, 15% engines, 10% crew. */
  function aiTarget() {
    const r = rand();
    return r < 0.6 ? 'hull' : r < 0.75 ? 'weapons' : r < 0.9 ? 'engines' : 'crew';
  }

  /**
   * Run the enemy's action for this round.
   *
   * A disabled ship does nothing. Damaged ships may flee: pirates below 25% hull, other kinds
   * (traders, miners) below 60%, patrols and warships never. At extreme range a successful flee ends
   * the encounter with outcome 'enemyfled'. Otherwise it closes in at long range, mixes closing and
   * shooting at medium range and shoots or rams at short range.
   * @param P - player view
   * @param E - enemy view
   * @returns true if the enemy escaped (encounter done).
   */
  function enemyAct(P, E) {
    const bt = enc.bt, kind = enc.npc ? enc.npc.kind : 'pirate';
    if (isDisabled(E)) { logB('The ' + E.name + ' drifts, dead in space.'); return false; }
    const fleeAt = kind === 'patrol' || kind === 'warship' ? 0 : (kind === 'pirate' ? 0.25 : 0.6);
    if (E.hull < E.hullMax * fleeAt && E.sys.engines > 0) {
      if (bt.range >= 4) {
        if (rand() < moveChance(E, P)) { enc.done = true; enc.outcome = 'enemyfled'; enc.result = 'The ' + E.name + ' breaks off and jumps clear, damaged and running.'; addLog('A ' + E.name + ' escaped.'); return true; }
        logB(E.name + ' tries to run but you hold on.');
      } else if (rand() < moveChance(E, P)) { bt.range++; logB(E.name + ' is breaking away.'); }
      else logB(E.name + ' fails to open the range.');
      return false;
    }
    const r = rand();
    if (bt.range >= 3) {
      if (r < 0.5 || E.sys.engines <= 0) { if (E.sys.engines > 0 && rand() < moveChance(E, P)) { bt.range--; logB(E.name + ' closes in.'); } else logB(E.name + ' manoeuvres.'); }
      else logB(strike(E, P, aiTarget()));
    } else if (bt.range === 2) {
      if (r < 0.3 && E.sys.engines > 0) { if (rand() < moveChance(E, P)) { bt.range--; logB(E.name + ' closes in.'); } else logB(E.name + ' manoeuvres.'); }
      else logB(strike(E, P, aiTarget()));
    } else {
      if (r < 0.12 && E.mass > P.mass * 0.7) logB(ramStrike(E, P));
      else logB(strike(E, P, aiTarget()));
    }
    return false;
  }

  /**
   * Finish a player battle action: run the enemy's turn and check for the end of the fight.
   *
   * Runs auto item use, checks enemy death, calls enemyAct(), checks player death (defeat()) and
   * enemy death again, then runs EMP tick and advances the round counter and renders. Every player
   * battle command (fire, move, ram, board, disable) ends here.
   */
  function afterAction() {
    autoBattle();
    const { me: P, them: E } = sides();
    if (E.hull <= 0) { E.hull = 0; return victory('destroyed'); }
    if (enemyAct(P, E)) { return renderModal(); }
    if (S.hull <= 0) { S.hull = 0; return defeat(); }
    if (E.hull <= 0) { E.hull = 0; return victory('destroyed'); }
    battleEmpTick();
    sfx('ion', { vol: 0.35 });
    enc.bt.round++;
    renderModal();
  }

  /**
   * Return true if a battle is active and not yet finished (enc is an unfinished pirate encounter
   * with battle state).
   */
  function btReady() { return enc && enc.type === 'pirate' && enc.bt && !enc.done; }

  /**
   * Set which area the player aims at (UI click via perform).
   * @param area - key of AREAS
   */
  function btTarget(area) { if (btReady() && AREAS[area]) { enc.bt.target = area; renderModal(); } }

  /** Player fires at the selected target area, then the enemy responds. UI action. */
  function btFire() {
    if (!btReady()) return;
    const { me: P, them: E } = sides();
    logB(strike(P, E, enc.bt.target));
    sfx(P.weapon > 100 ? 'fireh' : 'fire');
    afterAction();
  }

  /**
   * Change range one band, or flee from extreme range. UI action.
   *
   * Success depends on moveChance(). Opening the range at Extreme (4) attempts to leave the fight;
   * success ends it with outcome 'fled'.
   * @param dir - -1 to close in, +1 to open the range
   */
  function btMove(dir) {
    if (!btReady()) return;
    const bt = enc.bt, { me: P, them: E } = sides();
    if (dir < 0 && bt.range === 0) return;
    if (dir > 0 && bt.range >= 4) {
      // try to leave the engagement
      if (rand() < moveChance(P, E)) {
        enc.done = true; enc.outcome = 'fled';
        enc.result = 'You burn clear of the ' + E.name + ' and lose them.';
        addLog('Escaped from a ' + (enc.npc ? enc.npc.name : E.name) + '.');
        return renderModal();
      }
      logB('You cannot shake the ' + E.name + '.');
      return afterAction();
    }
    if (rand() < moveChance(P, E)) { bt.range += dir; logB(dir < 0 ? 'You close the range to ' + RANGES[bt.range] + '.' : 'You open the range to ' + RANGES[bt.range] + '.'); }
    else logB(dir < 0 ? 'The ' + E.name + ' evades your approach.' : 'The ' + E.name + ' keeps pace.');
    afterAction();
  }

  /** Ram the enemy; only possible at Contact or Close range. UI action. */
  function btRam() {
    if (!btReady() || enc.bt.range > 1) return;
    const { me: P, them: E } = sides();
    logB(ramStrike(P, E));
    sfx('ram');
    afterAction();
  }

  /**
   * True if the enemy is vulnerable enough to be boarded: disabled, shields at or below 20%, engines
   * at or below 25%, or hull at or below 35%.
   */
  function boardable() {
    const E = enc.enemy;
    return isDisabled(E) || E.shields <= E.shieldsMax * 0.2 || E.sys.engines <= 25 || E.hull <= E.hullMax * 0.35;
  }

  /**
   * Attempt to board the enemy ship. UI action.
   *
   * Needs Contact range unless the enemy is disabled (which pulls it to Contact), and the target
   * must pass boardable(). Odds compare crew strength, crew subsystem health, boarding bonuses and
   * the enemy's shields. Success calls victory('boarded'); failure costs 8% of max hull and 35 crew
   * points, and may end in defeat().
   */
  function btBoard() {
    if (!btReady() || (enc.bt.range !== 0 && !isDisabled(enc.enemy))) return;
    const { me: P, them: E } = sides();
    if (!boardable()) { logB('Their shields repel the boarding pods. Knock down shields or engines first.'); return afterAction(); }
    // compare boarding strengths; disabled ships are much easier (their strength is cut to 30%)
    const mine = (P.crew + 2) * (0.4 + 0.6 * P.sys.crew / 100) * (1 + P.board);
    const theirs = (E.crew + 2) * (0.4 + 0.6 * E.sys.crew / 100) * (1 + 0.5 * E.shields / Math.max(1, E.shieldsMax));
    const dis = isDisabled(E), p = dis ? clamp(mine / (mine + theirs * 0.3), 0.5, 0.97) : clamp(mine / (mine + theirs), 0.1, 0.92);
    if (dis) enc.bt.range = 0;
    // success: win; failure: casualties below
    if (rand() < p) { logB('Your boarding party storms the ' + E.name + '!'); return victory('boarded'); }
    const d = Math.round(P.hullMax * 0.08);
    S.hull -= d;
    P.sys.crew = Math.max(0, P.sys.crew - 35);
    logB('Boarders repelled: you lose crew and ' + fmt(d) + ' hull to defenders.');
    if (S.hull <= 0) { S.hull = 0; return defeat(); }
    afterAction();
  }

  /**
   * Resolve a won battle: loot, reputation, XP and end-of-fight state.
   *
   * Called when the enemy is destroyed or boarded. Credits scale with ship cost. Destroying a ship
   * also salvages credits, cargo and sometimes an intact part; boarding instead creates enc.prize
   * for the prize screen. Updates fight stats, morale and XP, sets enc.done and outcome 'killed',
   * and applies faction consequences: killing pirates helps local standing and advances bounties and
   * grudges; killing patrols, warships or traders costs reputation; war-front kills are credited to
   * the front.
   * @param how - 'destroyed' or 'boarded'
   */
  function victory(how) {
    const e = enc.enemy, npc = enc.npc, boarded = how === 'boarded';
    let credits = Math.round(e.cost * (boarded ? 0.02 : 0.012) * (0.5 + rand()) + rint(500, 3000) + (boarded ? rint(1500, 4000) : 0));
    if (isPath('mercenary')) credits = Math.round(credits * 1.1);
    S.stats.fights++;
    if (boarded) S.stats.boarded++;
    // loot: destroyed ships give credits and cargo, boarded ones go to the prize screen
    let loot = '';
    if (!boarded) {
      S.credits += credits; loot = 'You salvage ' + cr(credits) + ' from the wreck.';
      const rich = npc && (npc.kind === 'merchant' || npc.kind === 'miner'), com = pick(COM_NAMES);
      const tons = Math.min(cargoFree(), rich ? rint(6, 16) : rint(2, 10));
      if (tons > 0 && (rich || rand() < 0.6)) { S.cargo[com] = (S.cargo[com] || 0) + tons; loot += ' Plus ' + tons + ' t of ' + com + ' from its hold.'; }
    }
    { const mt = grantMats(boarded ? 'strip' : 'wreck', boarded ? 1.3 : 1); if (mt) loot += ' Salvage: ' + mt + '.'; }
    if (boarded) enc.prize = makePrize(e, npc);
    else if (rand() < 0.22) { const lim = Math.max(30000, e.cost * 0.08), pool = C.PARTS.filter((p) => !p.craft && p.cost <= lim && p.slot !== 'hull'); if (pool.length && S.stock.length < 80) { const pt = pick(pool); S.stock.push(pt.id); loot += ' You pull an intact ' + pt.name + ' from the wreckage.'; } }
    // mark the encounter finished and build the result text
    moraleWin(boarded ? 3 : 2);
    enc.done = true; enc.outcome = 'killed';
    enc.result = boarded
      ? 'The crew of the ' + e.name + ' surrenders. ' + (loot ? loot + ' ' : '') + 'Her vault, hold, parts and people are yours to pick through. Anything left when you continue is gone.'
      : 'The ' + e.name + ' breaks apart and drifts dead. ' + loot;
    addLog((boarded ? 'Boarded a ' : 'Destroyed a ') + (npc ? npc.name : e.name) + '. ' + loot);
    gainXp(clamp(e.cost / 18000, 8, 160) * (boarded ? 1.25 : 1), 'combat');
    // consequences with the factions involved
    // faction consequences depend on who the victim was
    const lf = sysFaction(L.sys);
    if (npc && npc.kind === 'pirate') {
      if (lf && lf !== 'pirate') repChange(lf, 4, 'pirate down');
      repChange('pirate', -5, 'killed a raider', true);
      advanceBounty(npc);
      if (npc.grudge && S.people[npc.grudge]) { S.people[npc.grudge].dead = true; addLog(S.people[npc.grudge].name + ' will not trouble you again.'); gainXp(14, 'grudge settled'); }
    } else if (npc && (npc.kind === 'patrol' || npc.kind === 'warship')) {
      repChange(npc.fac || lf || 'independent', boarded ? -35 : -30, 'patrol destroyed');
      if (npc.kind === 'warship') { const fr = frontAt(L.sys); if (fr) repChange(npc.fside === 'a' ? fr.b : fr.a, 8, 'their enemy fell', true); }
    } else if (npc && (npc.kind === 'merchant' || npc.kind === 'miner')) {
      repChange(npc.fac || lf || 'independent', boarded ? -22 : -15, 'attacked traders');
    }
    // credit the kill to the local war front, if any, then play sound and render
    if (npc && L && frontAt(L.sys) && sideOf(npc)) frontKill(npc, true);
    sfx(boarded ? 'board' : 'boom2');
    renderModal();
  }

  /**
   * Resolve the player's hull reaching zero.
   *
   * If the player can survive (canSurvive()), odds are about 55% against raiders (better with luck
   * or when nearly broke) and 50% against law ships (better with diplomacy), capped at 88%. Survival
   * leaves hull at 1 and calls ruin() with 'boarded' (raiders) or 'impounded' (law) and relocation;
   * law-ship defeat sets wanted to at least 1. Otherwise enc.dead is set and the game ends when the
   * modal is dismissed.
   */
  function defeat() {
    sfx('boom3');
    enc.done = true;
    const k = enc.npc ? enc.npc.kind : 'pirate';
    const pirate = k === 'pirate' || k === 'merchant' || k === 'miner', law = k === 'patrol' || k === 'warship';
    const odds = pirate ? 0.55 + 0.02 * skill('luck') + (S.credits < 4000 ? 0.15 : 0) : law ? 0.5 + 0.02 * skill('diplomacy') : 0;
    if (canSurvive() && rand() < Math.min(0.88, odds)) {
      S.hull = 1;
      const kind = pirate ? 'boarded' : 'impounded';
      const txt = pirate ? 'Your hull fails and the ' + S.ship + ' goes dark. Raiders board and strip her, then shove you into a pod. ' : 'Your hull fails. The ' + (FAC[enc.npc.fac] ? FAC[enc.npc.fac].name : 'patrol') + ' tows you in and impounds the ' + S.ship + '. ';
      enc.outcome = 'ruined';
      enc.result = txt + ruin(kind, { relocate: true });
      if (law) S.wanted = Math.max(S.wanted, 1);
      if (S.wanted > 0 && !law) { /* raiders do not clear warrants */ }
      sfx('deny');
    } else { enc.dead = true; enc.result = 'Your hull fails. The ' + S.ship + ' breaks apart.'; }
    renderModal();
  }

  /** Multiplier on bribes and fines: 0.8 for the envoy path, minus 3% per diplomacy level. */
  const payMul = () => (isPath('envoy') ? 0.8 : 1) * (1 - 0.03 * skill('diplomacy'));
  /**
   * Credits a pirate demands to leave you alone: 10% of credits (minimum 800), scaled by payMul()
   * and any enc.bribeMul.
   */
  const bribeAmount = () => Math.max(800, Math.round(S.credits * 0.1 * payMul() * ((enc && enc.bribeMul) || 1)));
  /**
   * Probability that talking a pirate down succeeds.
   *
   * Rises with diplomacy, the envoy path and good pirate standing; falls with sector depth. Clamped
   * to 5-85%.
   */
  const talkChance = () => clamp(0.05 + 0.09 * skill('diplomacy') + (isPath('envoy') ? 0.1 : 0) - 0.03 * sectorDepth(S.system) + (rep('pirate') >= 10 ? 0.1 : 0), 0.05, 0.85);
  /**
   * Fine a patrol demands: 10% of credits per wanted level (minimum 1000), scaled by payMul() and
   * capped at current credits.
   */
  const fineAmount = () => Math.min(S.credits, Math.max(1000, Math.round(S.credits * 0.1 * Math.max(1, S.wanted) * payMul())));

  /**
   * Pay off the attacker in a battle encounter. UI action.
   *
   * Patrols take a fine (fineAmount()), clear the wanted level and improve faction standing; pirates
   * take bribeAmount() and slightly improve pirate standing. Sets enc.done with outcome 'paid'.
   */
  function payPirate() {
    const patrol = enc.npc && enc.npc.kind === 'patrol';
    const amt = patrol ? fineAmount() : Math.min(bribeAmount(), S.credits);
    S.credits -= amt;
    enc.done = true; enc.outcome = 'paid';
    if (patrol) {
      S.wanted = 0;
      repChange(enc.npc.fac || sysFaction(L.sys) || 'independent', 6, 'paid fine', true);
      enc.result = 'You pay a fine of ' + cr(amt) + '. The patrol clears your record and moves on.';
      addLog('Paid a patrol fine of ' + cr(amt) + '.');
    } else {
      repChange('pirate', 2, 'paid off', true);
      enc.result = 'You transfer ' + cr(amt) + '. The pirate salutes sarcastically and leaves.';
      addLog('Paid a pirate ' + cr(amt) + ' to be left alone.');
    }
    renderModal();
  }

  /**
   * Try once to talk the attacker out of fighting. UI action.
   *
   * Sets enc.talked. On success the encounter ends with outcome 'talked'. On failure enc.bribeMul
   * becomes 1.35, so paying costs more.
   */
  function talkPirate() {
    if (!enc || enc.talked || enc.done) return;
    enc.talked = true;
    if (rand() < talkChance()) {
      enc.done = true; enc.outcome = 'talked'; gainXp(1.5, 'diplomacy');
      enc.result = 'You keep your voice level and appeal to their sense of business: a dead merchant pays nothing. The pirate laughs, calls you a smooth talker and breaks off.';
      repChange('pirate', 1, 'talked down', true); addLog('Talked a pirate out of an attack.');
    } else {
      enc.bribeMul = 1.35; enc.result = 'The pirate is unimpressed. “Nice speech. Now it costs you more.”';
    }
    sfx(enc.done ? 'accept' : 'deny'); renderModal();
  }

  /**
   * Jettison half of every cargo stack (rounded up) as tribute to end the fight. UI action.
   *
   * Reduces S.cargo and the matching cost basis S.paid proportionally. Sets enc.done with outcome
   * 'dumped'.
   */
  function dumpCargo() {
    let lost = 0;
    Object.keys(S.cargo).forEach((c) => {
      const t = Math.ceil(S.cargo[c] / 2);
      const frac = t / S.cargo[c];
      S.paid[c] = (S.paid[c] || 0) * (1 - frac);
      S.cargo[c] -= t; lost += t;
      if (S.cargo[c] <= 0) { delete S.cargo[c]; delete S.paid[c]; }
    });
    enc.done = true; enc.outcome = 'dumped';
    enc.result = lost ? 'You jettison ' + lost + ' t of cargo. The pirate scoops it up and goes.' : 'You have no cargo to give; the pirate shrugs and goes.';
    addLog('Dumped ' + lost + ' t of cargo to a pirate.');
    renderModal();
  }

  /**
   * Build the battle items row: usable consumables (emp, repairkit, medkit, plating) plus the
   * auto-battle toggle.
   *
   * Emits data-act 'btitem' (data-id) and 'autotoggle' (data-k 'on'). The EMP button is disabled
   * while enc.bt.emp is active.
   */
  function battleItemsHTML() {
    const its = ['emp', 'repairkit', 'medkit', 'plating'].filter((id) => invN('item', id));
    let h = '<div class="actions bt2"><span class="note">Items:</span>';
    if (its.length) h += its.map((id) => abtn('sm', 'btitem', { id }, ITEM[id].name + ' ×' + invN('item', id), id === 'emp' && enc.bt.emp > 0)).join('');
    else h += '<span class="note">none</span>';
    h += abtn('sm' + (S.auto.on ? ' go' : ''), 'autotoggle', { k: 'on' }, 'Auto: ' + (S.auto.on ? 'ON' : 'OFF')) + '</div>';
    return h;
  }

  // ---------- Disabling weapons ----------

  /**
   * True if a combatant's engines and weapons are both at or below 8%, meaning it is dead in space
   * and can be boarded freely.
   */
  const isDisabled = (E) => !!(E && E.sys && E.sys.engines <= 8 && E.sys.weapons <= 8);

  /**
   * Fire non-lethal shots to knock out the enemy's engines or weapons. UI action.
   *
   * Targets the selected non-hull area, or the healthier of engines and weapons. Damage is much
   * lower than normal fire and does not reduce hull below 25%; ion parts greatly improve it and can
   * also hit the other system. Shields absorb first. When both engines and weapons are out, the ship
   * can be boarded without a fight.
   */
  function btDisable() {
    if (!btReady()) return;
    const { me: P, them: E } = sides();
    if (isDisabled(E)) { logB('The ' + E.name + ' is already dead in space. Board her.'); return renderModal(); }
    const ion = partSum('ion');
    const area = enc.bt.target === 'engines' || enc.bt.target === 'weapons' || enc.bt.target === 'crew' ? enc.bt.target : (E.sys.engines > E.sys.weapons ? 'engines' : 'weapons');
    if (rand() > clamp(hitChance(area, P, E) + (ion ? 0.08 : 0), 0.05, 0.97)) { logB('Your disabling fire misses.'); sfx('fire', { vol: 0.5 }); return afterAction(); }
    let dmg = dmgRoll(P.weapon) * (0.3 + 0.7 * P.sys.weapons / 100) * (ion ? 0.55 + 0.4 * ion : 0.32) * (P.dmgMul || 1);
    const sh = Math.min(E.shields, dmg); E.shields -= sh; const rest = dmg - sh;
    let msg = 'Your ' + (ion ? 'ion fire' : 'disabling shots') + ' hit the ' + E.name + '’s ' + (rest > 0 ? area : 'shields') + ' for ' + fmt(dmg) + '. No hull damage.';
    if (rest > 0) {
      E.sys[area] = Math.max(0, E.sys[area] - rest / E.hullMax * 260 * (ion ? 1.5 : 0.8));
      if (ion && rand() < 0.5) { const o = area === 'engines' ? 'weapons' : 'engines'; E.sys[o] = Math.max(0, E.sys[o] - rest / E.hullMax * 120 * ion * 0.3); }
      if (!ion) E.hull = Math.max(E.hullMax * 0.25, E.hull - rest * 0.2);
    }
    logB(msg); sfx('ion', { vol: 0.5 });
    if (isDisabled(E)) { logB('The ' + E.name + ' goes dark: engines and guns are dead. She can be boarded without a shot.'); sfx('good'); }
    afterAction();
  }

  // ---------- Hailing ships ----------

  /**
   * Open communications with an NPC ship in range.
   *
   * Hostile pirates start a fight; stranded and abandoned ships start distress and abandoned
   * encounters; known acquaintances (person) may give fuel, credits or a tip once; everything else
   * goes to hailNpc2(). Toasts if out of COMM_RANGE.
   * @param n - NPC object from L.npcs
   */
  function hailNpc(n) {
    if (!n || cheb(n, S.pos) > COMM_RANGE) { toast('Out of comm range.'); return; }
    if (n.kind === 'pirate' && n.hostile) { startEncounter(makePirateEnc({ npc: n })); return; }
    if (n.kind === 'stranded') { startEncounter({ type: 'distress', npc: n }); return; }
    if (n.kind === 'abandoned') { startEncounter({ type: 'abandoned', npc: n, log: [] }); return; }
    if (n.person && !n.hailed) {
      const q = S.people[n.person]; n.hailed = true;
      let msg = '“' + (q ? q.name : 'Old friend') + ' here. Good to see you, Captain!”';
      const r = rand();
      if (q && q.fav > S.day) msg += ' They are short on spare change themselves this month, but happy to chat.';
      else if (r < 0.4) { S.fuel = Math.min(fuelCap(), S.fuel + 15); msg += ' They send over 15 fuel.'; if (q) q.fav = S.day + 14; }
      else if (r < 0.7) { const c = rint(250, 1200); S.credits += c; msg += ' They wire you ' + cr(c) + ' they owed you.'; if (q) q.fav = S.day + 14; }
      else msg += ' They share what they know: “Pirates are thin around here lately.”';
      sfx('good'); addLog('Met ' + (q ? q.name : 'a friend') + ' in space.');
      startEncounter({ type: 'hail', npc: n, offer: null, result: msg }); return;
    }
    hailNpc2(n);
  }

  /**
   * Accept the trade offer in the current hail encounter. UI action.
   *
   * Scam offers are routed to acceptScam(). A 'buy' offer sells cargo to the NPC at its unit price
   * and records profit against average cost; otherwise the player buys the offered tons. Checks
   * credits and hold space, updates S.cargo, S.paid and trade stats, sets enc.result, saves and
   * renders.
   */
  function acceptOffer() {
    const o = enc.offer;
    if (!o) return;
    if (o.scam) return acceptScam();
    if (o.dir === 'buy') {
      const have = S.cargo[o.com] || 0, t = Math.min(o.tons, have);
      if (t <= 0) return toast('You no longer have that cargo.');
      const avg = (S.paid[o.com] || 0) / have;
      const total = o.unit * t;
      S.credits += total;
      S.stats.profit += total - avg * t;
      S.paid[o.com] = Math.max(0, (S.paid[o.com] || 0) - avg * t);
      S.cargo[o.com] = have - t;
      if (S.cargo[o.com] <= 0) { delete S.cargo[o.com]; delete S.paid[o.com]; }
      enc.result = 'Sold ' + t + ' t of ' + o.com + ' for ' + cr(total) + '.';
    } else {
      if (S.credits < o.total) return toast('Not enough credits.');
      if (cargoFree() < o.tons) return toast('Not enough hold space.');
      S.credits -= o.total;
      S.cargo[o.com] = (S.cargo[o.com] || 0) + o.tons;
      S.paid[o.com] = (S.paid[o.com] || 0) + o.total;
      enc.result = 'Bought ' + o.tons + ' t of ' + o.com + ' for ' + cr(o.total) + '.';
    }
    S.stats.trades++;
    addLog('Ship-to-ship trade: ' + enc.result);
    enc.npc.hailed = true; enc.offer = null;
    save(); renderStats(); renderModal();
  }

  /**
   * Ask the hailed trader for market news. UI action.
   *
   * Picks a neighbouring system and records its current prices in S.seen as a rumour. A swindler
   * inflates one commodity by 60% in the reported price. Sets enc.npc.newsDone and enc.result.
   */
  function askNews() {
    const nbrs = SYS[S.system].links;
    const target = pick(nbrs);
    const stock = Object.keys(SYS[target].trade);
    const com = pick(stock);
    const prices = {};
    stock.forEach((c) => { prices[c] = priceAt(target, c, S.day); });
    S.seen[target] = { day: S.day, prices, rumor: true };
    enc.npc.newsDone = true;
    if (enc.persona === 'swindler') { prices[com] = Math.round(prices[com] * 1.6); S.seen[target] = { day: S.day, prices, rumor: true }; }
    enc.result = enc.npc.name + ' sends you a market feed from ' + target + ': ' + com + ' is going for ' + cr(prices[com]) + '/t there.';
    addLog('Heard from a trader: ' + com + ' ' + cr(prices[com]) + '/t at ' + target + '.');
    save(); renderSel(); renderModal();
  }

  /**
   * Pay the patrol's fine from a hail screen. UI action. Clears S.wanted, gives +14 standing with
   * the patrol's faction and sets enc.result.
   */
  function hailPayFine() {
    const amt = fineAmount();
    S.credits -= amt; S.wanted = 0;
    repChange(enc.npc.fac || sysFaction(L.sys) || 'independent', 14, 'paid fine', true);
    enc.result = 'You pay ' + cr(amt) + '. Your record is clear.';
    addLog('Paid a patrol fine of ' + cr(amt) + '.');
    save(); renderStats(); renderModal();
  }

  /**
   * Open fire on an NPC ship. UI action.
   *
   * Far targets are pursued first. Attacking non-pirates outside pirate space raises S.wanted and
   * costs reputation; patrols cost more. Marks the NPC hostile and starts a battle with aggressor
   * 'player'.
   * @param n - NPC object
   */
  function attackNpc(n) {
    if (!n) return;
    if (n.kind === 'abandoned') { toast('There is nobody aboard to shoot at.'); return; }
    if (cheb(n, S.pos) > 3) { pursueNpc(n); return; }
    cancelAp();
    if (n.kind !== 'pirate' && SYS[L.sys].gov !== 'Pirate') {
      S.wanted = Math.min(3, S.wanted + (n.kind === 'patrol' ? 2 : 1));
      if (!n.hostile || n.kind !== 'patrol') repChange(n.fac || sysFaction(L.sys) || 'independent', n.kind === 'patrol' ? -12 : -6, 'attacked ' + n.kind);
    }
    n.hostile = true;
    startEncounter(makePirateEnc({ npc: n, aggressor: 'player' }));
  }

  // ---------- Hail personas, offers and barter ----------

  /**
   * Return the NPC's hail personality, choosing and storing it on first use.
   *
   * Law and pirate ships are always 'official'. Others roll swindler, thief, beggar, barter,
   * shipdealer or honest, with swindler and thief more likely in lawless systems.
   * @param n - NPC object (sets n.persona)
   */
  function persona(n) {
    if (n.persona) return n.persona;
    if (n.kind === 'patrol' || n.kind === 'pirate' || n.kind === 'warship') return (n.persona = 'official');
    const lawless = !isLawful(L.sys), r = rand(), sw = lawless ? 0.26 : 0.12, th = lawless ? 0.14 : 0.06;
    n.persona = r < sw ? 'swindler' : r < sw + th ? 'thief' : r < sw + th + 0.1 ? 'beggar' : r < sw + th + 0.22 ? 'barter' : r < sw + th + 0.3 ? 'shipdealer' : 'honest';
    return n.persona;
  }

  /**
   * Generate a cargo deal offer from an NPC trader, or null.
   *
   * Honest NPCs offer only half the time. Merchants may buy cargo you hold; otherwise the NPC sells
   * local goods (miners sell metals). Swindlers always offer and use prices that are too good (scam:
   * true).
   * @param n - NPC object
   * @param pr - persona string
   * @returns {dir, com, tons, unit, total, scam} where dir 'buy' means the NPC buys from the player,
   * or null.
   */
  function makeOffer2(n, pr) {
    const held = Object.keys(S.cargo).filter((c) => S.cargo[c] > 0 && SYS[L.sys].trade[c]);
    const swindle = pr === 'swindler';
    if (!swindle && rand() > 0.5) return null;
    if (n.kind === 'merchant' && held.length && rand() < 0.6) {
      const com = pick(held), tons = Math.min(S.cargo[com], rint(3, 12));
      const unit = Math.round(price(com) * (swindle ? 1.3 : 0.95 + 0.17 * rand()));
      return { dir: 'buy', com, tons, unit, total: unit * tons, scam: swindle };
    }
    const stock = n.kind === 'miner' ? ['Metal', 'Heavy Metals'] : Object.keys(SYS[L.sys].trade);
    const com = pick(stock.filter((c) => SYS[L.sys].trade[c]));
    if (!com) return null;
    const tons = Math.min(cargoFree(), rint(4, 12));
    if (tons <= 0) return null;
    const unit = Math.round(price(com) * (swindle ? 0.7 : 0.9 + 0.18 * rand()));
    return { dir: 'sell', com, tons, unit, total: unit * tons, scam: swindle };
  }

  /**
   * Generate a commodity swap offer using cargo the player holds.
   *
   * @returns {give, gt, get, yt, gv, yv} (give tons, receive tons, and values at local prices) or
   * null if the player has nothing suitable.
   */
  function makeBarter(n) {
    const held = Object.keys(S.cargo).filter((c) => S.cargo[c] > 2 && SYS[L.sys].trade[c]);
    const others = Object.keys(SYS[L.sys].trade);
    if (!held.length || others.length < 2) return null;
    const give = pick(held), get = pick(others.filter((c) => c !== give)); if (!get) return null;
    const gt = Math.min(S.cargo[give], rint(4, 14));
    const yt = Math.max(1, Math.round(gt * price(give) / price(get) * (0.78 + 0.4 * rand())));
    return { give, gt, get, yt, gv: gt * price(give), yv: yt * price(get) };
  }

  /**
   * Generate a ship swap proposal from a ship dealer NPC.
   *
   * Picks a ship of similar value; 35% are lemons in poor condition that falsely claim a better
   * hull. The price difference is the value gap plus 5%.
   * @returns {name, cond, lemon, claim, diff, revealed} where diff is credits the player pays
   * (negative if paid to the player), or null.
   */
  function makeShipDeal(n) {
    const mine = shipValue(S.ship, hullFrac());
    const pool = Object.keys(SHIPS).filter((k) => k !== S.ship && SHIPS[k].fuel >= FUEL_PER_JUMP && SHIPS[k].cost >= mine * 0.5 && SHIPS[k].cost <= mine * 1.7 && SHIPS[k].cost < 8e6);
    if (!pool.length) return null;
    const name = pick(pool), lemon = rand() < 0.35, cond = lemon ? 0.3 + 0.2 * rand() : 0.7 + 0.3 * rand();
    const val = shipValue(name, cond), diff = Math.round((val - mine) * 1.05);
    return { name, cond, lemon, claim: lemon ? 0.9 : Math.min(1, cond + 0.04), diff, revealed: false };
  }

  /**
   * Start a hail encounter appropriate to the NPC's persona.
   *
   * Thieves steal cargo or credits on first contact (unless a sensor roll catches them) and leave.
   * Other personas build an encounter with an offer (honest, swindler), barter, ship swap or beggar
   * plea. Already hailed ships get an empty hail screen.
   * @param n - NPC object
   */
  function hailNpc2(n) {
    const pr = persona(n);
    if (pr === 'thief' && !n.hailed) {
      n.hailed = true;
      const spot = rand() < 0.25 + 0.05 * skill('piloting') + 0.04 * skill('luck') + 0.04 * skill('tactics');
      let msg;
      if (spot) msg = 'Your sensors catch a tether drone creeping toward your hold. You cut it loose and they scatter, cursing on an open channel.';
      else {
        const held = Object.keys(S.cargo).filter((c) => S.cargo[c] > 0).sort((a, b) => (SYS[L.sys].trade[b] ? price(b) : 0) - (SYS[L.sys].trade[a] ? price(a) : 0));
        if (held.length) { const c = held[0], t = Math.min(S.cargo[c], rint(3, 9)); S.cargo[c] -= t; if (S.cargo[c] <= 0) { delete S.cargo[c]; delete S.paid[c]; } msg = 'A friendly chat, a hold hatch that should have stayed shut: ' + t + ' t of ' + c + ' is gone and so are they.'; }
        else { const c = Math.min(S.credits, Math.round(S.credits * 0.04)); S.credits -= c; msg = 'While you were chatting, ' + cr(c) + ' vanished from your accounts. They are gone.'; }
        sfx('deny');
      }
      addLog('Thieves: ' + msg);
      L.npcs = L.npcs.filter((x) => x !== n);
      startEncounter({ type: 'hail', npc: n, persona: 'thief', offer: null, result: msg, gone: true }); return;
    }
    if (n.hailed) { startEncounter({ type: 'hail', npc: n, persona: pr, offer: null, result: '' }); return; }
    const e = { type: 'hail', npc: n, persona: pr, offer: null, result: '' };
    if (pr === 'honest' || pr === 'swindler') e.offer = makeOffer2(n, pr);
    else if (pr === 'barter') { e.barter = makeBarter(n); }
    else if (pr === 'shipdealer') { e.ship = makeShipDeal(n); }
    else if (pr === 'beggar') e.beg = { fuel: 15, cr: 300 + 100 * Math.floor(sectorDepth(L.sys) || 0) };
    startEncounter(e);
  }

  /**
   * Resolve accepting a swindler's offer: the player is cheated.
   *
   * A 'sell' scam takes full payment and delivers only 12-40% of the cargo; a 'buy' scam takes the
   * goods and pays 20%. The NPC then leaves the system.
   */
  function acceptScam() {
    const o = enc.offer, n = enc.npc;
    if (o.dir === 'sell') {
      if (S.credits < o.total) return toast('Not enough credits.');
      S.credits -= o.total;
      const got = Math.max(1, Math.round(o.tons * (0.12 + 0.28 * rand())));
      if (cargoFree() >= got) { S.cargo[o.com] = (S.cargo[o.com] || 0) + got; S.paid[o.com] = (S.paid[o.com] || 0) + o.unit * got; }
      enc.result = 'You paid ' + cr(o.total) + '. The crates are mostly rubble and ballast: you get ' + got + ' t of real ' + o.com + '. The seller\'s ship is already spooling to jump.';
    } else {
      const have = S.cargo[o.com] || 0, t = Math.min(o.tons, have);
      if (t <= 0) return toast('You no longer have that cargo.');
      const avg = (S.paid[o.com] || 0) / have;
      S.cargo[o.com] = have - t; S.paid[o.com] = Math.max(0, (S.paid[o.com] || 0) - avg * t);
      if (S.cargo[o.com] <= 0) { delete S.cargo[o.com]; delete S.paid[o.com]; }
      const pay = Math.round(o.total * 0.2);
      S.credits += pay;
      enc.result = 'You transfer ' + t + ' t of ' + o.com + '. Their payment clears for only ' + cr(pay) + ': the rest was forged chits. They are gone before you can lock a weapon.';
    }
    addLog('Swindled in space: ' + enc.result); sfx('deny');
    L.npcs = L.npcs.filter((x) => x !== n); enc.offer = null; enc.gone = true;
    save(); renderStats(); renderModal();
  }

  /**
   * Scan the other ship's offer or ship for fraud. UI action.
   *
   * Usable once per hail. Success chance depends on trading, luck and diplomacy skills for cargo
   * offers (a revealed scam sets enc.known) and on engineering and luck for ship deals (reveals the
   * true hull condition).
   */
  function hailInspect() {
    const e = enc; if (!e || e.inspected) return; e.inspected = true;
    const n = e.npc;
    if (e.offer) {
      const ch = clamp(0.35 + 0.07 * skill('trading') + 0.03 * skill('luck') + 0.02 * skill('diplomacy'), 0.1, 0.95);
      if (e.offer.scam) e.result = rand() < ch ? 'Your scan does not match their manifest. The “cargo” reads as ballast and the “payment” chits are forgeries. This is a swindle.' : 'Their manifest looks in order. (Your scan found nothing wrong.)';
      else e.result = 'Their manifest checks out. It is a plain deal.';
      if (e.offer.scam && /swindle/.test(e.result)) e.known = true;
    } else if (e.ship) {
      const ch = clamp(0.35 + 0.07 * skill('engineering') + 0.03 * skill('luck'), 0.1, 0.95);
      if (rand() < ch) { e.ship.revealed = true; e.result = 'You run a deep scan: the ' + e.ship.name + ' is at ' + Math.round(e.ship.cond * 100) + '% condition.' + (e.ship.lemon ? ' They lied about the hull.' : ''); }
      else e.result = 'The scan is inconclusive: shielding on their hull blurs the readings.';
    }
    renderModal();
  }

  /**
   * Respond to a beggar's plea. UI action.
   *
   * Give fuel or credits (12% chance the beggar is a rich noble who pays back), or rob them for a
   * small sum at a reputation cost. Kindness grants XP.
   * @param how - 'fuel', 'cr' or 'rob'
   */
  function hailBeg(how) {
    const e = enc, b = e.beg; if (!b) return;
    if (how === 'fuel') { if (S.fuel < b.fuel + jumpFuel()) return toast('You cannot spare it.'); S.fuel -= b.fuel; }
    else if (how === 'cr') { if (S.credits < b.cr) return toast('Not enough credits.'); S.credits -= b.cr; }
    else if (how === 'rob') { const t = rint(60, 260); S.credits += t; repChange(sysFaction(L.sys) || 'independent', -3, 'robbing a beggar', true); e.result = 'You take ' + cr(t) + ' and a few cans of rations from the desperate. It feels as bad as it sounds.'; e.beg = null; e.npc.hailed = true; save(); renderStats(); return renderModal(); }
    if (rand() < 0.12) {
      const g = rint(2500, 7000); S.credits += g; e.result = 'The “beggar” turns out to be a disguised noble in a very small ship. They press ' + cr(g) + ' on you and promise to remember.';
    } else e.result = 'They thank you quietly and fly on. Word spreads a little.';
    gainXp(3, 'kindness'); e.beg = null; e.npc.hailed = true; sfx('good'); save(); renderStats(); renderModal();
  }

  /**
   * Accept the barter offer: swap the offered tons of one commodity for another. UI action. Checks
   * cargo and hold space and keeps cost basis consistent.
   */
  function hailBarter() {
    const e = enc, b = e.barter; if (!b) return;
    if ((S.cargo[b.give] || 0) < b.gt) return toast('You no longer have that cargo.');
    if (cargoFree() + b.gt < b.yt) return toast('Not enough hold space.');
    const have = S.cargo[b.give], avg = (S.paid[b.give] || 0) / have;
    S.cargo[b.give] = have - b.gt; S.paid[b.give] = Math.max(0, (S.paid[b.give] || 0) - avg * b.gt);
    if (S.cargo[b.give] <= 0) { delete S.cargo[b.give]; delete S.paid[b.give]; }
    S.cargo[b.get] = (S.cargo[b.get] || 0) + b.yt; S.paid[b.get] = (S.paid[b.get] || 0) + b.gv;
    e.result = 'Swapped ' + b.gt + ' t of ' + b.give + ' for ' + b.yt + ' t of ' + b.get + '.'; addLog('Bartered: ' + e.result);
    S.stats.trades++; e.barter = null; e.npc.hailed = true; sfx('coin'); save(); renderStats(); renderModal();
  }

  /**
   * Accept the ship swap offer. UI action. Pays the credit difference, moves parts via swapToShip()
   * and sets the new ship's hull to the offered condition.
   */
  function hailShipTrade() {
    const e = enc, s = e.ship; if (!s) return;
    if (s.diff > 0 && S.credits < s.diff) return toast('You cannot cover the difference.');
    const old = swapToShip(s.name, s.cond); if (!old) return;
    S.credits -= s.diff;
    e.result = 'You swap ships. The ' + s.name + ' is yours' + (s.diff > 0 ? ' (you pay ' + cr(s.diff) + ')' : s.diff < 0 ? ' (they pay you ' + cr(-s.diff) + ')' : '') + '. Hull at ' + Math.round(s.cond * 100) + '%' + (s.lemon && !s.revealed ? ', which is not what they promised' : '') + '.';
    addLog('Traded my ' + old + ' for a ' + s.name + '.'); e.ship = null; e.npc.hailed = true; sfx('good'); save(); renderAll(); renderModal();
  }

  /**
   * Build the extra boxes in the hail modal for barter, ship swap and beggar offers.
   *
   * Emits data-act 'hailbarter', 'hailshipdeal' and 'hailbeg' (data-how fuel/cr/rob).
   */
  function hailExtraHTML() {
    const e = enc, pr = e.persona; let h = '';
    if (e.barter) { const b = e.barter; h += '<div class="box"><b>Barter</b><div class="note">They offer <b>' + b.yt + ' t of ' + esc(b.get) + '</b> (~' + cr(b.yv) + ') for <b>' + b.gt + ' t of ' + esc(b.give) + '</b> (~' + cr(b.gv) + ' at local prices).</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="hailbarter">Swap</button></div></div>'; }
    if (e.ship) { const s = e.ship; h += '<div class="box"><b>Ship swap</b><div class="note">They will swap their <b>' + esc(s.name) + '</b> (claims ' + Math.round(s.claim * 100) + '% hull' + (s.revealed ? ', scanned: <b class="' + (s.lemon ? 'bad' : 'good') + '">' + Math.round(s.cond * 100) + '%</b>' : '') + ') for your ' + esc(S.ship) + '. ' + (s.diff > 0 ? 'You pay ' + cr(s.diff) + '.' : s.diff < 0 ? 'They pay you ' + cr(-s.diff) + '.' : 'Even swap.') + ' Your parts move over.</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="hailshipdeal">Swap ships</button></div></div>'; }
    if (e.beg) { h += '<div class="box"><b>A plea</b><div class="note">“Please, Captain. Fuel, or a few credits? We are stranded in everything but name.”</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="hailbeg" data-how="fuel">Give ' + e.beg.fuel + ' fuel</button><button class="btn" data-act="hailbeg" data-how="cr">Give ' + cr(e.beg.cr) + '</button><button class="btn danger" data-act="hailbeg" data-how="rob">Rob them</button></div></div>'; }
    return h;
  }

  // ---------- Ship swapping (commandeering, theft, trades) ----------

  /**
   * Switch the player to another ship, moving fitted parts and storage across.
   *
   * Parts that fit the new ship's slots are installed; others go to S.stock (max 80). Optionally
   * adds extra cargo, sets hull from condition, tops fuel up to at least 40%, resets the deck and
   * randomises station health with the condition.
   * @param name - new ship name (key in SHIPS)
   * @param cond - hull fraction, 0-1
   * @param extra - optional cargo [{com, tons, paid}] to add; skips the cargo-fit check
   * @returns the previous ship name, or null if the cargo will not fit.
   */
  function swapToShip(name, cond, extra) {
    if (!extra && !canTakeHull(name)) { toast('Your cargo will not fit.'); return null; }
    const all = installedIds(S).concat(S.stock), slots = makeSlots(name), left = [];
    all.forEach((id) => { const arr = slots[PART[id].slot], at = arr.indexOf(null); if (at >= 0) arr[at] = id; else left.push(id); });
    const old = S.ship;
    S.ship = name; S.slots = slots; S.stock = left.slice(0, 80); S.deck = null;
    (extra || []).forEach((c) => { S.cargo[c.com] = (S.cargo[c.com] || 0) + c.tons; S.paid[c.com] = (S.paid[c.com] || 0) + (c.paid || 0); });
    S.hull = Math.max(1, Math.round(hullMax() * cond)); S.fuel = Math.min(Math.max(S.fuel, Math.round(fuelCap() * 0.4)), fuelCap());
    ensureDeck();
    Object.values(S.deck.r).forEach((st) => { st.hp = clamp(Math.round(40 + 60 * cond - rint(0, 25)), 20, 100); if (cond < 0.7 && rand() < 0.25) st.br = 1; });
    return old;
  }

  // ---------- Prizes: strip, take or enslave ----------

  /**
   * Generate the loot and prisoners of a boarded ship.
   *
   * Credits, cargo, fitted parts (always at least one weapon if available), items, gear and
   * chemicals, plus surviving crew with random roles, levels and traits. Disabled ships yield more
   * and better-preserved goods. Stored as enc.prize and shown by prizeHTML().
   * @param e - enemy object
   * @param npc - NPC object or null
   * @returns prize object or null if the ship is unknown.
   */
  function makePrize(e, npc) {
    const dead = SHIPS[e.name]; if (!dead) return null;
    const dis = isDisabled(e), rich = npc && (npc.kind === 'merchant' || npc.kind === 'miner'), fac = npc && npc.fac;
    const credits = Math.round(e.cost * 0.02 * (0.5 + rand()) + rint(1500, 5500));
    // cargo hold
    const cargo = [], names = COM_NAMES.slice(), nC = rich ? rint(2, 3) : rint(1, 2);
    for (let i = 0; i < nC && names.length; i++) { const com = names.splice(Math.floor(rand() * names.length), 1)[0]; cargo.push({ com, tons: Math.round((rich ? rint(5, 16) : rint(2, 9)) * (dis ? 1.2 : 1)) }); }
    // fitted parts, weapons included
    const lim = Math.max(40000, e.cost * 0.12), pool = C.PARTS.filter((p) => !p.craft && p.cost <= lim && p.slot !== 'hull'), parts = [];
    const weaps = pool.filter((p) => p.slot === 'weapon'), nP = rint(3, 6);
    if (weaps.length) parts.push(pick(weaps).id);
    for (let i = 0; i < nP && pool.length; i++) { const p = pick(pool); if (!parts.includes(p.id)) parts.push(p.id); }
    // personal gear, consumables, chemicals
    const items = [];
    const its = Object.keys(C.ITEMS).filter((k) => k !== 'relic'); for (let i = 0; i < rint(1, 2); i++) { const k = pick(its); if (!items.some((x) => x.id === k)) items.push({ m: 'item', id: k, n: rint(1, 3) }); }
    if (rand() < 0.3) { const gs = C.GEAR.filter((g) => !g.craft && g.tier <= 2); if (gs.length) items.push({ m: 'gearInv', id: pick(gs).id, n: 1 }); }
    if (rand() < 0.28) { const d = pick(C.DRUGS); items.push({ m: 'drug', id: d.id, n: rint(2, 6) }); }
    // survivors: real people you can take
    const roles = Object.keys(CROLE), traits = Object.keys(TRAIT), lvMax = clamp(1 + Math.floor(e.cost / 250000), 2, 4);
    const crew = []; const nCr = clamp(Math.round((dead.crew || 6) * ((dis ? 0.55 : 0.3) + 0.4 * rand())), 2, 10);
    for (let i = 0; i < nCr; i++) crew.push({ name: pick(C.FIRST) + ' ' + pick(C.LAST), role: pick(roles), lvl: rint(1, lvMax), trait: pick(traits) });
    return { ship: e.name, cond: clamp(e.hull / e.hullMax, dis ? 0.5 : 0.25, dis ? 0.97 : 0.9), credits, cargo, parts, items, fuel: rand() < 0.6 ? rint(10, 45) : 0, crew, slaved: 0, fac, sys: L.sys, hot: !(npc && npc.kind === 'pirate') };
  }

  /**
   * Build the prize screen shown after boarding a ship.
   *
   * Sections: vault and tanks, cargo, parts, items, surviving crew, and your hold. Emits data-act
   * values: przall, przcredits, przfuel, przcargo, przpart, przitem, przrecruit, przenslave,
   * przransom, przrelease, przstow, jettison and przship (data-i is the index in the prize list).
   * Disables buttons that cannot fit and shows how much cargo must be moved before taking the ship.
   */
  function prizeHTML() {
    const pz = enc.prize; if (!pz) return '';
    const free = cargoFree(), any = pz.credits > 0 || pz.fuel > 0 || pz.cargo.length || pz.parts.length || pz.items.length;
    let h = '<div class="box prize"><b>Prize: the ' + esc(pz.ship) + '</b> <span class="dim">hull ' + Math.round(pz.cond * 100) + '% · your hold ' + Math.max(0, Math.round(free)) + ' t free · storage ' + S.stock.length + '/80 · bunks ' + S.crew.length + '/' + crewCap() + '</span>' +
      '<div class="note">Your boarders hold the ship. Take what you want before you cut her loose.</div>';
    if (any) h += '<div class="actions" style="margin:6px 0"><button class="btn go" data-act="przall">Take all that fits</button></div>';
    // vault credits and fuel tanks
    if (pz.credits > 0 || pz.fuel > 0) {
      h += '<h4 class="plabel">Vault and tanks</h4><div class="actions" style="margin:2px 0">';
      if (pz.credits > 0) h += '<button class="btn sm" data-act="przcredits">Take ' + cr(pz.credits) + '</button>';
      if (pz.fuel > 0) h += '<button class="btn sm" data-act="przfuel"' + (S.fuel >= fuelCap() ? ' disabled' : '') + '>Siphon ' + pz.fuel + ' fuel</button>';
      h += '</div>';
    }
    // cargo hold, parts, items and crew sections
    if (pz.cargo.length) {
      h += '<h4 class="plabel">Cargo hold</h4>';
      pz.cargo.forEach((c, i) => { h += '<div class="crewline"><span>' + esc(c.com) + ' <span class="dim">' + c.tons + ' t</span></span><button class="btn sm" data-act="przcargo" data-i="' + i + '"' + (free < 1 ? ' disabled' : '') + '>Take ' + Math.min(c.tons, Math.floor(free)) + ' t</button></div>'; });
    }
    if (pz.parts.length) {
      h += '<h4 class="plabel">Ship parts and weapons</h4>';
      pz.parts.forEach((id, i) => { const p = PART[id]; h += '<div class="crewline"><span>' + esc(p.name) + ' <span class="dim">' + SLOT_LABEL[p.slot] + ' · ' + esc(partFx(p)) + '</span></span><button class="btn sm" data-act="przpart" data-i="' + i + '"' + (S.stock.length >= 80 ? ' disabled' : '') + '>Strip</button></div>'; });
    }
    if (pz.items.length) {
      h += '<h4 class="plabel">Gear, supplies and chemicals</h4>';
      pz.items.forEach((it, i) => { const nm = it.m === 'item' ? ITEM[it.id].name : it.m === 'drug' ? DRUG[it.id].name : GEARD[it.id].name; h += '<div class="crewline"><span>' + esc(nm) + ' <span class="dim">×' + it.n + (it.m === 'drug' ? ' · chemical' : '') + '</span></span><button class="btn sm" data-act="przitem" data-i="' + i + '">Take</button></div>'; });
    }
    // survivors: recruit, enslave, ransom or release
    if (pz.crew.length) {
      h += '<h4 class="plabel">Surviving crew <span class="dim">(' + pz.crew.length + ')</span></h4>';
      pz.crew.forEach((c, i) => {
        h += '<div class="crewline"><span>' + esc(c.name) + ' <span class="dim">' + CROLE[c.role].label + ' ' + c.lvl + ' · ' + TRAIT[c.trait].label + '</span></span><span class="cbtns">' +
          '<button class="btn sm go" data-act="przrecruit" data-i="' + i + '"' + (S.crew.length >= crewCap() ? ' disabled' : '') + ' title="Offer them a berth. They sign on at normal wages.">Recruit</button>' +
          '<button class="btn sm danger" data-act="przenslave" data-i="' + i + '"' + (S.crew.length >= crewCap() ? ' disabled' : '') + ' title="Illegal in lawful space. Heavy morale cost; they may rebel.">Enslave</button>' +
          '<button class="btn sm amberbtn" data-act="przransom" data-i="' + i + '">Ransom</button><button class="btn sm" data-act="przrelease" data-i="' + i + '" title="Let them go in a pod.">Release</button></span></div>';
      });
    }
    h += '<h4 class="plabel">Your hold <span class="dim">· ' + Math.round(cargoUsed()) + '/' + cargoCap() + ' t · the ' + esc(pz.ship) + ' holds ' + Math.round(prizeHoldUsed(pz)) + '/' + holdOf(pz.ship) + ' t</span></h4>';
    // your own hold, with options to move goods into the prize or jettison
    const mine = Object.keys(S.cargo);
    if (!mine.length) h += '<div class="dim">Nothing of yours in the hold.</div>';
    mine.forEach((c) => { const t = S.cargo[c]; h += '<div class="crewline"><span><b>' + esc(c) + '</b> ×' + t + ' t</span><span>' + abtn('sm', 'przstow', { com: c, n: 'all' }, 'Move to prize') + abtn('sm danger', 'jettison', { kind: 'cargo', key: c, n: 'all' }, 'Jettison') + '</span></div>'; });
    // take-the-ship button, disabled if cargo will not fit
    const sf = prizeSwapShortfall(pz);
    h += '<div class="note">' + (sf ? '<span class="bad">Moving aboard needs ' + sf + ' t less cargo in total. Jettison or move goods to the prize hold (they are lost when you leave her).</span>' : 'Taking the ship moves you in with your cargo and whatever is left in her hold.') + '</div>';
    h += '<div class="actions" style="margin:8px 0 0"><button class="btn" data-act="przship"' + (sf ? ' disabled' : '') + '>Take the ship' + (sf ? ' (' + sf + ' t too much cargo)' : '') + '</button></div></div>';
    return h;
  }

  /**
   * Move one kind of loot from a captured prize ship (pz) into the player's holdings.
   *
   * Called by prizeAct, once per click or repeatedly for "take all". Mutates S (credits, fuel,
   * cargo, stock, gear or inventory) and the matching list in pz, removing entries that are fully
   * taken. Amounts are limited by free fuel tank space, free cargo tons and the 80-slot parts
   * storage. Gear goes straight into an empty equipment slot, otherwise into the gear inventory.
   * @param pz - the prize object (enc.prize) with credits, fuel, cargo[], parts[], items[]
   * @param what - 'credits' | 'fuel' | 'cargo' | 'part' | 'item'
   * @param i - index into the relevant pz list (cargo, parts, items); unused for credits and fuel
   * @returns short description of what was taken (for the log/toast), or '' if nothing could be
   * taken
   */
  function prizeTake(pz, what, i) {
    // returns a short note or '' when nothing could be taken
    if (what === 'credits') { if (pz.credits <= 0) return ''; S.credits += pz.credits; const n = pz.credits; pz.credits = 0; return cr(n); }
    if (what === 'fuel') { const n = Math.min(pz.fuel, Math.max(0, fuelCap() - S.fuel)); if (n <= 0) return ''; S.fuel += n; pz.fuel -= n; return n + ' fuel'; }
    if (what === 'cargo') { const c = pz.cargo[i]; if (!c) return ''; const n = Math.min(c.tons, Math.floor(cargoFree())); if (n <= 0) return ''; S.cargo[c.com] = (S.cargo[c.com] || 0) + n; c.tons -= n; if (c.tons <= 0) pz.cargo.splice(i, 1); return n + ' t ' + c.com; }
    if (what === 'part') { const id = pz.parts[i]; if (!id || S.stock.length >= 80) return ''; S.stock.push(id); pz.parts.splice(i, 1); return PART[id].name; }
    if (what === 'item') {
      const it = pz.items[i]; if (!it) return '';
      // per-unit hold weight in tons; reduce the count until it fits the free cargo space
      const w = it.m === 'item' ? ITEM[it.id].w : it.m === 'drug' ? 0.01 : 0.05;
      let n = it.n; while (n > 0 && cargoFree() < Math.ceil(w * n)) n--;
      if (n <= 0) return '';
      if (it.m === 'gearInv') { const g = GEARD[it.id]; if (!S.gear[g.slot]) S.gear[g.slot] = it.id; else addInv('gearInv', it.id, n); } else addInv(it.m, it.id, n);
      const nm = it.m === 'item' ? ITEM[it.id].name : it.m === 'drug' ? DRUG[it.id].name : GEARD[it.id].name;
      it.n -= n; if (it.n <= 0) pz.items.splice(i, 1); return n + '× ' + nm;
    }
    return '';
  }

  /**
   * Handle a click in the prize (captured ship) panel: loot, crew options, or take the ship.
   *
   * Dispatched from the data-act handler. Does nothing if there is no enc.prize. 'all' takes
   * everything that fits (high-value cargo first); the single-item kinds call prizeTake. 'recruit'
   * and 'enslave' move a prisoner into S.crew (slavery costs morale, faction reputation and may
   * raise S.wanted in lawful space). 'ransom' pays credits, 'release' sets a prisoner free for a
   * small reputation gain. 'ship' swaps the player into the captured hull via swapToShip. Saves and
   * re-renders the panel and modal at the end, except on early returns.
   * @param how - 'all' | 'credits' | 'fuel' | 'cargo' | 'part' | 'item' | 'recruit' | 'enslave' |
   * 'ransom' | 'release' | 'ship'
   * @param i - index of the item or prisoner (string from the DOM, coerced to a number)
   */
  function prizeAct(how, i) {
    const pz = enc && enc.prize; if (!pz) return;
    i = +i;
    const say = (t) => { toast(t); addLog(t); };
    // take everything that fits
    if (how === 'all') {
      const got = [];
      let g = prizeTake(pz, 'credits'); if (g) got.push(g);
      g = prizeTake(pz, 'fuel'); if (g) got.push(g);
      for (let k = pz.parts.length - 1; k >= 0; k--) { g = prizeTake(pz, 'part', k); if (g) got.push(g); }
      for (let k = pz.items.length - 1; k >= 0; k--) { g = prizeTake(pz, 'item', k); if (g) got.push(g); }
      pz.cargo.slice().sort((a, b) => ((COMS[b.com] || {}).high || 0) - ((COMS[a.com] || {}).high || 0)).forEach((c) => { g = prizeTake(pz, 'cargo', pz.cargo.indexOf(c)); if (g) got.push(g); });
      if (got.length) { say('Looted: ' + got.join(', ') + '.'); sfx('clink'); } else toast('Nothing more fits.');
    } else if (['credits', 'fuel', 'cargo', 'part', 'item'].includes(how)) {
      const g = prizeTake(pz, how, i);
      if (g) { sfx(how === 'credits' ? 'coin' : 'clink'); say('Took ' + g + ' from the ' + pz.ship + '.'); } else toast(how === 'cargo' ? 'Your hold is full.' : how === 'part' ? 'Storage is full.' : 'Cannot take that.');
    // prisoner crew options: recruit, enslave, ransom, release
    } else if (how === 'recruit' || how === 'enslave') {
      const p = pz.crew[i]; if (!p) return;
      if (S.crew.length >= crewCap()) return toast('No free bunks.');
      const c = newCrew({ name: p.name, role: p.role, lvl: p.lvl, trait: p.trait });
      if (how === 'recruit') { c.loy = 55; say(p.name + ' signs on as ' + CROLE[p.role].label.toLowerCase() + '.'); sfx('good'); }
      else {
        c.slave = true; c.wage = 0; c.loy = 45;
        moraleLoss(pz.slaved ? 5 : 12);
        if (!pz.slaved) { const lf = sysFaction(L.sys); if (pz.fac && FAC[pz.fac]) repChange(pz.fac, -15, 'enslaving their crew', true); if (lf) repChange(lf, -6, 'slavery', true); if (isLawful(L.sys)) S.wanted = Math.min(3, S.wanted + 1); }
        pz.slaved++; say(p.name + ' is put in irons below decks.'); sfx('deny');
      }
      S.crew.push(c); pz.crew.splice(i, 1);
    } else if (how === 'ransom') {
      const p = pz.crew[i]; if (!p) return;
      const c = Math.round(rint(500, 1400) * (1 + 0.05 * skill('diplomacy')) * (0.8 + 0.2 * p.lvl));
      S.credits += c; pz.crew.splice(i, 1); if (pz.fac && FAC[pz.fac]) repChange(pz.fac, 1, 'ransomed crew', true); say('Ransomed ' + p.name + ' for ' + cr(c) + '.'); sfx('coin');
    } else if (how === 'release') {
      const p = pz.crew[i]; if (!p) return; pz.crew.splice(i, 1); if (pz.fac && FAC[pz.fac]) repChange(pz.fac, 0.5, 'released prisoners', true); toast(p.name + ' is set adrift in a pod.');
    // take command of the captured ship
    } else if (how === 'ship') {
      if (prizeSwapShortfall(pz)) return toast('Your cargo will not fit. Jettison some first.');
      const old = swapToShip(pz.ship, pz.cond, pz.cargo); if (!old) return;
      enc.result += ' You move into the captured ' + pz.ship + ' and leave your ' + old + ' behind.'; addLog('Captured a ' + pz.ship + ' (left the ' + old + ').'); enc.prize = null; gainXp(25, 'piracy'); sfx('good');
      if (pz.hot && isLawful(L.sys)) { S.wanted = Math.min(3, S.wanted + 1); }
    }
    save(); renderAll(); renderModal();
  }

  // ---------- Slaves ----------

  /** Count the crew members who are slaves. */
  const slaveCount = () => (S.crew || []).filter((c) => c.slave).length;

  /**
   * Resolve a slave whose loyalty ran out: they escape and cause a random setback.
   *
   * Removes the slave from S.crew, then at random either just vanishes (50%), sabotages the ship
   * (30%: lowers S.hull and may add breakage to a random deck room), or robs the safe and injures
   * someone (20%: takes up to 4% of credits, max 6000). Logs and toasts the result. Called by
   * slaveDays.
   * @param c - the slave crew object
   */
  function slaveBreak(c) {
    S.crew = S.crew.filter((x) => x !== c);
    const r = rand(); let msg;
    if (r < 0.5) msg = c.name + ' slips their chains and vanishes into the dark.';
    else if (r < 0.8) { const d = Math.round(hullMax() * 0.05); S.hull = Math.max(1, S.hull - d); msg = c.name + ' sabotages a coolant line before bolting (-' + d + ' hull).'; if (S.deck) { const ks = Object.keys(S.deck.r); const k = pick(ks); S.deck.r[k].br = Math.min(3, (S.deck.r[k].br || 0) + 1); } }
    else { const t = Math.min(S.credits, Math.round(S.credits * 0.04), 6000); S.credits -= t; msg = c.name + ' breaks out, takes ' + cr(t) + ' from the safe and hurts a guard. ' + hurtAway(10); }
    addLog('Slave revolt: ' + msg); toast(msg);
  }

  /**
   * Advance slave loyalty by n days and trigger revolts.
   *
   * Each day every slave loses loyalty (4, or 2 for the 'loyal' trait), reduced by 1.2 per free
   * marine aboard, never less than 0.6. When loyalty reaches 0 the slave breaks out via slaveBreak.
   * Called from time advancement.
   * @param n - number of days elapsed
   */
  function slaveDays(n) {
    for (let d = 0; d < n; d++) {
      const sl = (S.crew || []).filter((c) => c.slave); if (!sl.length) return;
      const guard = (S.crew || []).filter((c) => c.role === 'marine' && !c.slave).length;
      sl.forEach((c) => { c.loy -= Math.max(0.6, (c.trait === 'loyal' ? 2 : 4) - guard * 1.2); if (c.loy <= 0) slaveBreak(c); });
    }
  }

  /**
   * Sell a slave crew member at a black market for credits.
   *
   * Only works while docked at a place with a black market. Price grows with level, with the trading
   * skill, and is 40% higher in lawful systems. Raises underworld notoriety through sting(2), saves
   * and re-renders. Triggered by the data-act "slavesell".
   * @param id - crew id (string or number)
   */
  function sellSlave(id) {
    if (!S.docked || !blackMarket()) return;
    const c = S.crew.find((x) => x.id === +id && x.slave); if (!c) return;
    const p = Math.round((500 + 350 * c.lvl) * (1 + 0.05 * skill('trading')) * (isLawful(S.system) ? 1.4 : 1));
    S.credits += p; S.crew = S.crew.filter((x) => x !== c);
    addLog('Sold ' + c.name + ' for ' + cr(p) + '.'); sfx('coin'); toast('Sold for ' + cr(p) + '.');
    sting(2); save(); renderAll();
  }

  /**
   * Build the 'Slave trade' box listing slaves that can be sold here.
   *
   * Returns '' unless the player has slaves and the port has a black market. Emits
   * data-act="slavesell" buttons with data-id set to the crew id.
   * @returns HTML string
   */
  function slaveMarketHTML() {
    const sl = (S.crew || []).filter((c) => c.slave); if (!sl.length || !blackMarket()) return '';
    return '<div class="box"><b>Slave trade</b><div class="note">Buyers ask no questions here.</div>' + sl.map((c) => '<div class="crewline"><span>' + esc(c.name) + ' <span class="dim">' + CROLE[c.role].label + ' ' + c.lvl + '</span></span><button class="btn sm danger" data-act="slavesell" data-id="' + c.id + '">Sell</button></div>').join('') + '</div>';
  }

  // ---------- Stealing from people and shipyards ----------

  /**
   * Try to lift credits from a bar patron.
   *
   * Once per patron per bar visit (tracked in S.bar.soc). Success chance rises with luck and tactics
   * skills and the outlaw path, and falls with how much the patron likes you; clamped 8% to 80%.
   * Success gives 120-900 credits and sometimes a weapon. Failure lowers the relationship by 25 and
   * either starts a brawl (60%) or costs a fine of up to 400 and local faction reputation. Appends
   * flavour lines to the patron's chat log, saves and re-renders the panel. Triggered from the bar's
   * "barsoc" action with how=steal.
   * @param pid - patron id (string or number)
   */
  function pickpocket(pid) {
    const p = barPatrons().find((x) => x.id === +pid); if (!p) return;
    S.bar.soc = S.bar.soc || {};
    if (S.bar.soc[p.id + 's']) return toast('You have already tried them tonight.');
    S.bar.soc[p.id + 's'] = true;
    const lines = S.bar.chat[p.id] = S.bar.chat[p.id] || [];
    const ch = clamp(0.32 + 0.04 * skill('luck') + 0.035 * skill('tactics') + (isPath('outlaw') ? 0.12 : 0) - 0.003 * personRel(p), 0.08, 0.8);
    if (rand() < ch) {
      const c = rint(120, 900); S.credits += c; let extra = '';
      if (rand() < 0.25) { const g = pick(['slug', 'slug', 'arc']); addInv('gearInv', g, 1); extra = ' and a ' + GEARD[g].name; }
      lines.push('(You lift ' + cr(c) + extra + ' without a ripple.)'); sfx('coin'); gainXp(3, 'theft');
    } else {
      bumpRel(p, -25); sfx('deny');
      if (rand() < 0.6) { lines.push('“Hey! Hands off!”'); save(); return startBrawl({ title: 'Caught thieving', msg: p.name + ' grabs your wrist.', foes: mkFoes(p, 1), pkey: pkey(p), started: false }); }
      const f = Math.min(S.credits, 400); S.credits -= f; const lf = localFac(); if (lf) repChange(lf, -3, 'theft', true);
      lines.push('Port security hauls you in. Fine: ' + cr(f) + '.');
    }
    save(); renderPanel(); renderStats();
  }

  /**
   * Pick the best ship in the local shipyard that the player could steal, or null.
   *
   * Candidates must be on sale at this planet, not the ship the player already has, able to make at
   * least one jump, and cost no more than the larger of 3 times the player's ship value and 600,000.
   * Returns the most expensive one.
   * @returns ship name or null
   */
  const stealTarget = () => {
    const p = PLN[S.planet]; if (!p || !p.ships) return null;
    const mine = shipValue(S.ship, hullFrac());
    return p.ships.filter((n) => n !== S.ship && SHIPS[n].fuel >= FUEL_PER_JUMP && SHIPS[n].cost <= Math.max(mine * 3, 600000)).sort((a, b) => SHIPS[b].cost - SHIPS[a].cost)[0] || null;
  };

  /**
   * Chance (0.06-0.8) of successfully stealing the given yard ship.
   *
   * Base 45%, plus engineering, luck and piloting skill, minus 12% in lawful systems and a penalty
   * that grows with the ship's price.
   * @param t - ship name
   * @returns probability 0-1
   */
  const stealChance = (t) => clamp(0.45 + 0.05 * skill('engineering') + 0.03 * skill('luck') + 0.03 * skill('piloting') - (isLawful(S.system) ? 0.12 : 0) - 0.07 * Math.log10(Math.max(1, SHIPS[t].cost / 100000)) * 3, 0.06, 0.8);

  /**
   * Attempt to steal the yard's target ship from the docked port.
   *
   * On success swaps the player into the ship (88% condition), raises S.wanted (by 2 in lawful
   * systems, otherwise 1), drops local faction reputation and gives XP; the old ship is abandoned.
   * On failure the faction reputation drops, S.wanted goes up and either guards start a brawl (50%)
   * or the player is fined 4000-8000. Saves and re-renders. Triggered by data-act "stealship".
   */
  function stealShip() {
    const t = stealTarget(); if (!t || !S.docked) return;
    if (stealChance(t) > rand()) {
      const old = swapToShip(t, 0.88); if (!old) return;
      S.wanted = Math.min(3, S.wanted + (isLawful(S.system) ? 2 : 1));
      const lf = localFac(); if (lf) repChange(lf, -22, 'ship theft', true);
      addLog('Stole a ' + t + ' from the yard at ' + S.planet + ' (abandoned my ' + old + ').'); toast('You are away with a ' + t + '. Do not stick around.'); sfx('good'); gainXp(30, 'theft');
      save(); renderAll(); return;
    }
    const lf = localFac(); if (lf) repChange(lf, -10, 'attempted ship theft', true);
    S.wanted = Math.min(3, S.wanted + 1);
    sfx('alarm', { vol: 0.5 });
    if (rand() < 0.5) { save(); return startBrawl({ title: 'Yard guards!', msg: 'The yard guards catch you at the cradle.', foes: mkFoes({ name: 'Guard ' + pick(C.LAST), role: 'x' }, 2), ambush: true }); }
    const f = Math.min(S.credits, 4000 + rint(0, 4000)); S.credits -= f; toast('Caught. Fined ' + cr(f) + '; you are wanted.'); addLog('Caught stealing a ship; fined ' + cr(f) + '.');
    save(); renderAll();
  }

  /**
   * Build the 'The back lot' box offering to steal a ship.
   *
   * Returns '' when there is no valid target. Shows the success chance and emits
   * data-act="stealship".
   * @returns HTML string
   */
  function stealShipHTML() {
    const t = stealTarget(); if (!t) return '';
    return '<div class="box"><b>The back lot</b><div class="note">The ' + esc(t) + ' sits in an open cradle with a lazy guard. Your old ship stays behind. Chance of getting away: <b>' + Math.round(stealChance(t) * 100) + '%</b>. Failure means fines, a wanted flag or guards.</div><div class="actions" style="margin:6px 0 0"><button class="btn danger" data-act="stealship">Steal the ' + esc(t) + '</button></div></div>';
  }

  // ---------- Stranded ships (distress calls) ----------

  /**
   * Table of distress-call problems a stranded ship can have, keyed by issue id (fuel, engine,
   * breach, medical, raided).
   *
   * Each entry has: text (description shown to the player), action (button label), ok() (whether the
   * player can currently help) and optional why (message shown when ok() is false). Read by
   * distressHTML; dxFix applies the actual effect.
   */
  const ISSUES = {
    fuel:    { text: 'has run dry: no fuel to make the jump out', action: 'Transfer 30 fuel', ok: () => S.fuel >= 30 + jumpFuel(), why: 'You cannot spare the fuel.' },
    engine:  { text: 'has a dead main engine and drifts on momentum', action: 'Repair their engine', ok: () => true },
    breach:  { text: 'is venting air through a hull breach', action: 'Send a repair party', ok: () => true },
    medical: { text: 'has wounded crew aboard and no medic', action: 'Treat the wounded', ok: () => (S.crew || []).some((c) => c.role === 'medic' && c.hp >= 30) || (S.cargo.Medical || 0) >= 2, why: 'You need a medic aboard or 2 t of Medical goods.' },
    raided:  { text: 'was stripped by raiders: no food, no cargo, no hope', action: 'Share supplies (3 t cargo)', ok: () => cargoUsed() >= 3, why: 'You carry too little cargo to share.' }
  };

  /**
   * Build the distress-signal encounter modal.
   *
   * Before resolution it describes the stranded ship and offers: scan (data-act="dxscan", until
   * scanned), help (dxfix, disabled with a tooltip when the issue's ok() fails), then either 'Strike
   * first' (dxstrike, once the scan has revealed bait) or 'Rob them' (dxrob), and 'Leave them'
   * (encignore). After resolution (enc.done) shows the result, an optional survivor offer
   * (takesurvivor, disabled with no free bunks) and Continue (encclose).
   * @returns HTML string
   */
  function distressHTML() {
    const e = enc, n = e.npc, iss = ISSUES[n.issue] || ISSUES.engine;
    let h = '<h2>Distress signal</h2>';
    if (e.done) {
      h += '<p>' + esc(e.result) + '</p>';
      if (e.survivor && !e.survivorTaken) h += '<div class="box"><b>' + esc(e.survivor.name) + '</b> <span class="dim">' + CROLE[e.survivor.role].label + ' ' + e.survivor.lvl + ' · ' + TRAIT[e.survivor.trait].label + '</span>' +
        '<div class="note">A survivor asks to sign on. No fee, and they work for ' + cr(e.survivor.wage) + ' a day.</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="takesurvivor"' + (S.crew.length >= crewCap() ? ' disabled title="No free bunks"' : '') + '>Take aboard</button></div></div>';
      return h + '<div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    }
    h += '<p>The ' + esc(n.ship) + ' ' + esc(iss.text) + '. It could be genuine. It could also be bait.</p>';
    if (e.scan) h += '<div class="combatlog" style="color:var(--text)">' + esc(e.scan) + '</div>';
    h += '<div class="actions">';
    if (!e.scanned) h += '<button class="btn" data-act="dxscan">Scan them first</button>';
    h += '<button class="btn go" data-act="dxfix"' + (iss.ok() ? '' : ' disabled title="' + esc(iss.why || '') + '"') + '>' + esc(iss.action) + '</button>';
    if (e.baitKnown) h += '<button class="btn danger" data-act="dxstrike">Strike first</button>';
    else h += '<button class="btn danger" data-act="dxrob" title="Take what you can. Their people will remember.">Rob them</button>';
    h += '<button class="btn" data-act="encignore">Leave them</button></div>';
    if (!iss.ok() && iss.why) h += '<div class="note">' + esc(iss.why) + '</div>';
    return h;
  }

  /**
   * Scan a distress-call ship to find out whether it is bait.
   *
   * Sets enc.scanned. Success chance depends on tactics, luck and the number of pilots aboard
   * (20%-95%). A successful scan on bait sets enc.baitKnown; on a genuine ship it confirms it; a
   * failed scan is inconclusive. Result text goes to enc.scan. Re-renders the modal.
   */
  function dxScan() {
    const e = enc, n = e.npc; e.scanned = true;
    const chance = clamp(0.45 + 0.05 * skill('tactics') + 0.03 * skill('luck') + 0.05 * (S.crew || []).filter((c) => c.role === 'pilot').length, 0.2, 0.95);
    if (rand() < chance) {
      if (n.bait) { e.baitKnown = true; e.scan = 'Scan complete: the “damaged” hull is running hot weapons and a full reactor. It is bait.'; }
      else e.scan = 'Scan complete: the damage readings are real. They are who they say they are.';
    } else e.scan = 'Scan inconclusive: too much interference to say.';
    sfx('scan'); renderModal();
  }

  /**
   * Attack a distress ship that was revealed to be bait.
   *
   * Turns the NPC into a hostile pirate and replaces enc with a pirate combat encounter started by
   * the player, at range 2 (so the player gets the first move). Re-renders the modal.
   */
  function dxStrike() {
    const n = enc.npc; n.kind = 'pirate'; n.ship = n.ship || pickWarship(); n.name = npcName(n); n.hostile = true;
    enc = makePirateEnc({ npc: n, aggressor: 'player' }); enc.bt.range = 2; renderModal();
  }

  /**
   * Answer a distress call by helping (or walking into an ambush if it was bait).
   *
   * If the NPC is bait, converts it to a pirate and starts an ambush encounter. Otherwise applies
   * the issue's cost: fuel transfers 30 fuel, engine/breach repairs roll against engineering skill
   * and engineers aboard and take 2 time units, medical may consume 2 t of Medical cargo, raided
   * gives away 3 t of cargo. Pays a credit reward (reduced if the repair failed), XP and a small
   * reputation gain, marks the encounter done and consumed, and may produce a survivor (40% on
   * success) who can be recruited. Re-renders the modal.
   */
  function dxFix() {
    const e = enc, n = e.npc, iss = n.issue;
    // bait: the call was an ambush
    if (n.bait) {
      n.kind = 'pirate'; n.ship = pickWarship(); n.name = npcName(n); n.hostile = true;
      enc = makePirateEnc({ ambush: true, npc: n }); renderModal(); return;
    }
    // apply the cost of helping, per issue type
    let ok = true, note = '';
    const engs = (S.crew || []).filter((c) => c.role === 'engineer' && c.hp >= 30).length;
    if (iss === 'fuel') { S.fuel -= 30; note = 'You pump 30 fuel across.'; }
    else if (iss === 'engine' || iss === 'breach') {
      const chance = clamp(0.5 + 0.06 * skill('engineering') + 0.12 * engs, 0.3, 0.97);
      ok = rand() < chance; advance(2);
      note = ok ? (iss === 'engine' ? 'Your party reroutes their power coupling and the engine catches.' : 'Your party welds the breach shut.') : 'The repair fails to hold. You do what you can and leave them a toolkit.';
    } else if (iss === 'medical') {
      if ((S.cargo.Medical || 0) >= 2 && !(S.crew || []).some((c) => c.role === 'medic' && c.hp >= 30)) { S.cargo.Medical -= 2; if (S.cargo.Medical <= 0) { delete S.cargo.Medical; delete S.paid.Medical; } }
      note = 'The wounded are stabilised.';
    } else if (iss === 'raided') {
      let left = 3; Object.keys(S.cargo).forEach((c) => { while (left > 0 && S.cargo[c] > 0) { S.cargo[c]--; left--; } if (S.cargo[c] <= 0) { delete S.cargo[c]; delete S.paid[c]; } });
      note = 'You hand over what you can spare.';
    }
    // pay out, then close the encounter and maybe offer a survivor
    const reward = Math.round(rint(2500, 9000) * (1 + 0.03 * skill('diplomacy')) * (ok ? 1 : 0.3));
    S.credits += reward;
    gainXp(ok ? 14 : 6, 'rescue'); if (localFac()) repChange(localFac(), ok ? 3 : 1, 'helped a ship', true);
    e.done = true; e.consumed = true;
    e.result = note + ' The captain wires you ' + cr(reward) + ' with thanks.';
    if (ok && rand() < 0.4) e.survivor = { name: pick(C.FIRST) + ' ' + pick(C.LAST), role: pick(Object.keys(CROLE)), lvl: rint(1, 3), trait: 'loyal', wage: 0 };
    if (e.survivor) e.survivor.wage = Math.round((22 * e.survivor.lvl + 10) * 0.9);
    addLog('Helped a stranded ' + n.ship + ': +' + cr(reward) + '.');
    sfx('good'); renderModal();
  }

  /**
   * Rob a distress ship instead of helping.
   *
   * Gives 1500-6000 credits and 2-8 t of a random commodity (if there is room), costs 14 reputation
   * with the ship's faction, and adds a wanted level in lawful systems. Marks the encounter done and
   * consumed. Re-renders the modal.
   */
  function dxRob() {
    const e = enc, n = e.npc;
    const loot = Math.round(rint(1500, 6000));
    S.credits += loot;
    const com = pick(COM_NAMES), tons = Math.min(cargoFree(), rint(2, 8));
    if (tons > 0) S.cargo[com] = (S.cargo[com] || 0) + tons;
    repChange(n.fac || localFac() || 'independent', -14, 'robbed a stranded ship');
    S.wanted = Math.min(3, S.wanted + (isLawful(L.sys) ? 1 : 0));
    e.done = true; e.consumed = true;
    e.result = 'You strip their strongbox of ' + cr(loot) + (tons > 0 ? ' and ' + tons + ' t of ' + com : '') + ' and leave them to the vacuum. People will talk.';
    addLog('Robbed a stranded ship.'); sfx('deny'); renderModal();
  }

  /**
   * Recruit the survivor offered by a distress or abandoned-ship encounter.
   *
   * Does nothing if there is no survivor or already taken. Needs a free crew bunk. Adds a cheap crew
   * member to S.crew, sets enc.survivorTaken, saves and re-renders the modal and stats. Triggered by
   * data-act "takesurvivor".
   */
  function takeSurvivor() {
    const e = enc; if (!e || !e.survivor || e.survivorTaken) return;
    if (S.crew.length >= crewCap()) return toast('No free bunks.');
    S.crew.push(newCrew({ name: e.survivor.name, role: e.survivor.role, lvl: e.survivor.lvl, trait: 'loyal', cheap: true }));
    e.survivorTaken = true; addLog(e.survivor.name + ' joined the crew.'); toast(e.survivor.name + ' joins your crew.'); sfx('accept'); save(); renderModal(); renderStats();
  }

  // ---------- Abandoned ships ----------

  /**
   * Choose a ship type to appear as a drifting derelict.
   *
   * Uses ships with an image. 82% of the time picks a cheap one (cost up to the larger of 120k and
   * half net worth), otherwise from a wider pool (up to the larger of 300k and twice net worth plus
   * 200k).
   * @returns ship name
   */
  function pickAbandonedShip() {
    const nw = netWorth(), cheap = Object.entries(SHIPS).filter(([, s]) => s.img && s.cost <= Math.max(120e3, nw * 0.5)).map(([n]) => n);
    const rich = Object.entries(SHIPS).filter(([, s]) => s.img && s.cost <= Math.max(300e3, nw * 2 + 200e3)).map(([n]) => n);
    return pick(rand() < 0.82 && cheap.length ? cheap : rich);
  }

  /**
   * Build the abandoned-ship encounter modal.
   *
   * Shows the derelict, its hull condition, the search log and any survivor found in cryo. Emits
   * data-act="abx" buttons with data-how = search (limited to 3 searches), strip (sell for scrap)
   * and command (take the ship), plus takesurvivor and encignore. After resolution shows the result
   * and Continue (encclose).
   * @returns HTML string
   */
  function abandonedHTML() {
    const e = enc, n = e.npc, sh = SHIPS[n.ship];
    if (e.done) return '<h2>' + esc(n.name) + '</h2><p>' + esc(e.result) + '</p><div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    let h = '<h2>' + esc(n.name) + '</h2>';
    if (sh && sh.img) h += '<img class="planetimg" style="max-height:140px;object-fit:contain;background:#05080f" src="' + esc(sh.img) + '" alt="' + esc(n.ship) + '">';
    h += '<p>A ' + esc(n.ship) + ' drifts here with its lights dark and its locks cycled open. No answer on any channel. Hull condition about <b>' + Math.round(n.cond * 100) + '%</b>.</p>';
    if (e.log && e.log.length) h += '<div class="combatlog" style="color:var(--text)">' + e.log.map(esc).join('<br>') + '</div>';
    if (e.survivor && !e.survivorTaken) h += '<div class="box"><b>' + esc(e.survivor.name) + '</b> <span class="dim">' + CROLE[e.survivor.role].label + ' ' + e.survivor.lvl + '</span><div class="note">Found alive in a cryo-pod. Asks to sign on for ' + cr(e.survivor.wage) + ' a day, no fee.</div>' +
      '<div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="takesurvivor"' + (S.crew.length >= crewCap() ? ' disabled title="No free bunks"' : '') + '>Wake and recruit</button></div></div>';
    const swapNote = !SHIPS[n.ship] ? '' : ' (' + cr(Math.round(SHIPS[n.ship].cost * n.cond * 0.06)) + ' scrap)';
    h += '<div class="actions">' +
      '<button class="btn go" data-act="abx" data-how="search"' + (n.searched >= 3 ? ' disabled' : '') + '>Board &amp; search' + (n.searched ? ' (again)' : '') + '</button>' +
      '<button class="btn amberbtn" data-act="abx" data-how="strip" title="Sell the hull for scrap and parts">Strip for salvage' + swapNote + '</button>' +
      '<button class="btn" data-act="abx" data-how="command" title="Fly this hull. Your parts transfer; your current ship is left adrift.">Take command…</button>' +
      '<button class="btn" data-act="encignore">Leave it</button></div>';
    return h;
  }

  /**
   * Perform a boarding action on an abandoned ship: search, strip for salvage, or ask to take
   * command.
   *
   * search: costs 2 time units; each repeat is less rewarding. A random roll gives cargo, credits, a
   * part, a cryo survivor, a hull-breach accident, a pirate ambush, or nothing. An ambush replaces
   * enc with a pirate fight. strip: takes 3 time units and sells the hull for scrap plus materials,
   * ending the encounter. command: opens a confirmation modal (abconfirm / abback) if the hull can
   * take the player's cargo. Keeps a rolling 4-line log in enc.log.
   * @param how - 'search' | 'strip' | 'command'
   */
  function abAct(how) {
    const e = enc, n = e.npc; e.log = e.log || [];
    const say = (t) => { e.log.push(t); if (e.log.length > 4) e.log.shift(); };
    if (how === 'search') {
      // search: yield falls with each repeat search (k)
      n.searched++; advance(2);
      const k = 1 - 0.28 * (n.searched - 1), r = Math.max(0, rand() - 0.012 * skill('luck'));
      // outcome table by roll: cargo, credits, part, survivor, accident, ambush, nothing
      if (r < 0.26) {
        const com = pick(COM_NAMES), tons = Math.min(cargoFree(), Math.max(1, Math.round(rint(5, 16) * k * (isPath('salvager') ? 1.25 : 1))));
        if (tons <= 0) say('You find cargo but have no room for it.');
        else { S.cargo[com] = (S.cargo[com] || 0) + tons; say('You haul ' + tons + ' t of ' + com + ' out of the hold.'); gainXp(10, 'salvage'); }
      } else if (r < 0.42) { const c = Math.round(rint(2500, 9500) * k); S.credits += c; say('A crew safe, still sealed: ' + cr(c) + ' in scrip.'); gainXp(8, 'salvage'); }
      else if (r < 0.55) {
        const pool = C.PARTS.filter((x) => x.tier <= (rand() < 0.2 ? 3 : 2));
        const p = pick(pool);
        if (S.stock.length < 80) { S.stock.push(p.id); say('Still bolted in its mount: ' + p.name + ' (moved to storage).'); gainXp(10, 'salvage'); } else say('You find a ' + p.name + ' but storage is full.');
      } else if (r < 0.66) {
        if (!e.survivor && (S.crew || []).length < crewCap()) { e.survivor = { name: pick(C.FIRST) + ' ' + pick(C.LAST), role: pick(Object.keys(CROLE)), lvl: rint(1, 4), trait: pick(['loyal', 'steady', 'veteran', 'lucky']) }; e.survivor.wage = Math.round((22 * e.survivor.lvl + 10) * TRAIT[e.survivor.trait].wage * 0.9); say('A cryo-pod hums at the back of the ship: someone is alive in there.'); }
        else say('Empty cryo-pods. Their occupants left long ago.');
      } else if (r < 0.8) {
        const lay = deckLayout(), room = pick(lay.rooms.filter((q) => q.type !== 'armor'));
        const m = deckBreach(room.id);
        const loss = Math.round(hullMax() * 0.04); S.hull = Math.max(1, S.hull - loss);
        say('The airlock tears loose on exit: ' + m + ' (-' + loss + ' hull)' + hurtCrew(room.id, 14));
        addLog('Boarding an abandoned ship went wrong.');
      } else if (r < 0.9) {
        say('It was a lure: drive signatures light up behind you.');
        e.ambush = pickWarship();
      } else say('Picked clean. Whoever left took everything.');
      sfx('scan'); if (e.ambush) { const pn = addNpc('pirate', e.ambush, { x: n.x + 1, y: n.y }); pn.hostile = true; enc = makePirateEnc({ ambush: true, npc: pn }); renderModal(); return; }
      renderModal(); return;
    }
    // strip: sell the hull for scrap
    if (how === 'strip') {
      advance(3);
      const c = Math.round(SHIPS[n.ship].cost * n.cond * 0.06 * (0.8 + 0.4 * rand()) * (isPath('salvager') ? 1.2 : 1));
      S.credits += c; gainXp(12 + c / 4000, 'salvage');
      e.consumed = true; e.done = true; e.result = 'You and your crew strip the hull for scrap and sell it on: ' + cr(c) + '.';
      { const mt = grantMats('strip'); if (mt) e.result += ' Scavenged: ' + mt + '.'; } addLog('Stripped an abandoned ' + n.ship + ' for ' + cr(c) + '.'); sfx('good'); renderModal(); return;
    }
    // command: confirm before swapping ships
    if (how === 'command') {
      const fits = canTakeHull(n.ship);
      openModal('<h2>Take command?</h2><p>You would move into the <b>' + esc(n.ship) + '</b> at about <b>' + Math.round(n.cond * 100) + '%</b> hull. Your parts transfer where they fit (the rest go to storage), and your <b>' + esc(S.ship) + '</b> is left adrift.</p>' +
        (fits ? '' : '<p class="bad">' + esc(fits === false ? 'Your cargo will not fit in her hold.' : '') + '</p>') +
        '<div class="actions"><button class="btn go" data-act="abconfirm"' + (fits ? '' : ' disabled') + '>Take command</button><button class="btn" data-act="abback">Back</button></div>', true);
    }
  }

  /**
   * Check whether the player's cargo would fit in the named ship after moving parts over.
   *
   * Builds a hypothetical slot layout for the ship, places installed and stored parts into it, and
   * compares current cargo used with the hull's capacity plus cargo-part bonuses.
   * @param name - ship type name
   * @returns true if the cargo fits
   */
  function canTakeHull(name) {
    const hyp = { ship: name, slots: makeSlots(name), cap: S.cap };
    const all = installedIds(S).concat(S.stock);
    all.forEach((id) => { const arr = hyp.slots[PART[id].slot], at = arr.indexOf(null); if (at >= 0) arr[at] = id; });
    return cargoUsed() <= SHIPS[name].cargo + partSum('cargo', hyp);
  }

  /**
   * Switch the player into the abandoned ship (confirmed from the modal).
   *
   * Uses swapToShip at the derelict's condition; the old ship is left drifting. Marks the encounter
   * done and consumed, gives salvage XP, saves and re-renders. Triggered by data-act "abconfirm".
   */
  function commandeer() {
    const e = enc, n = e.npc, name = n.ship;
    const old = swapToShip(name, n.cond); if (!old) return;
    e.consumed = true; e.done = true; e.result = 'You transfer to the ' + name + ' and leave your ' + old + ' drifting. She flies, after a fashion.';
    addLog('Took command of an abandoned ' + name + ' (left the ' + old + ' behind).');
    gainXp(20, 'salvage'); sfx('good');
    renderModal(); save(); renderAll();
  }

  // ---------- Brawl limits ----------

  /**
   * Count brawls in the last 12 days (S.brawlLog), pruning older entries.
   * @returns number of recent brawls
   */
  const brawlRecent = () => { S.brawlLog = (S.brawlLog || []).filter((d) => S.day - d < 12); return S.brawlLog.length; };

  // ---------- Boarding brawls ----------

  /**
   * Compute the player's hit points for a brawl.
   *
   * 55 plus bonuses for captain level, tactics and engineering skill and each marine aboard;
   * multiplied by 0.7 while bruised from an earlier fight (S.day before S.bruise).
   * @returns hit points (integer)
   */
  const brawlMax = () => Math.round((55 + 4 * S.cap.level + 4 * skill('tactics') + 3 * skill('engineering') + (S.crew || []).filter((c) => c.role === 'marine').length * 4) * (S.day < (S.bruise || 0) ? 0.7 : 1));

  /**
   * Ids of side-arm gear that count as melee weapons in brawls.
   *
   * Weapon class decides how a ground fight plays: none (fists, close only), melee (close only,
   * parry), ranged (shoot from range, take cover). Any other equipped side-arm is ranged. Read by
   * wClass.
   */
  const MELEE_GEAR = ['stunner', 'relicblade'];

  /**
   * Classify the equipped side-arm for brawl rules.
   *
   * @returns 'none' (unarmed), 'melee' (listed in MELEE_GEAR) or 'ranged'
   */
  function wClass() { const g = gearAt('side'); return !g ? 'none' : MELEE_GEAR.includes(g.id) ? 'melee' : 'ranged'; }

  /** Name of the equipped side-arm, or 'bare hands'. */
  const wLabel = () => { const g = gearAt('side'); return g ? g.name : 'bare hands'; };

  /**
   * Open a boarding/ground brawl encounter.
   *
   * Sets the player's hp from brawlMax and picks the starting range: 'close' for mutinies, ambushes,
   * friendly sparring, or when neither side has a ranged weapon; otherwise 'far'. Builds the brawl
   * encounter object (type 'brawl') and hands it to startEncounter.
   * @param o - options: title, msg, foes[] (from mkFoes), pkey (person key, for relationship
   * effects), friendly (spar, fists only), started (player started it), ambush, mutiny
   */
  function startBrawl(o) {
    const hp = brawlMax();
    const armedFoe = (o.foes || []).some((f) => f.gun);
    const range = o.mutiny || o.ambush || o.friendly || (!armedFoe && wClass() !== 'ranged') ? 'close' : 'far';
    startEncounter({ type: 'brawl', title: o.title || 'Brawl', msg: o.msg || '', foes: o.foes, hp, maxHp: hp, round: 0, guard: false, crewIn: 0, log: [],
      done: false, result: '', outcome: '', pkey: o.pkey || null, friendly: !!o.friendly, started: !!o.started, ambush: !!o.ambush, mutiny: !!o.mutiny, range, wc: o.friendly ? 'none' : wClass(), cover: false, closing: false });
  }

  /**
   * Build the brawl modal: health bars, weapon and range line, combat log and action buttons.
   *
   * All buttons use data-act="brx" with data-how = strike, close, back, guard, grapple, dirty,
   * grenade, crew, bribe, talk, flee. Which ones appear or are disabled depends on weapon class,
   * range, remaining foes, grenade count, crew and mutiny state. When done shows the result and
   * Continue (encclose).
   * @returns HTML string
   */
  function brawlHTML() {
    const e = enc;
    let h = '<h2>' + esc(e.title) + '</h2><p>' + esc(e.msg) + '</p>';
    h += '<div class="rrow"><span>You</span>' + mbarH(100 * e.hp / e.maxHp, hpCol(100 * e.hp / e.maxHp)) + '<b>' + Math.max(0, Math.round(e.hp)) + '</b></div>';
    h += '<div class="note brmeta">Weapon: <b>' + esc(e.friendly ? 'fists only (friendly spar)' : wLabel()) + '</b> <span class="dim">(' + ({ none: 'unarmed: close quarters', melee: 'melee: close quarters', ranged: 'ranged: strongest at a distance' })[e.wc] + ')</span> · Range: <b class="' + (e.range === 'far' ? 'amber' : 'bad') + '">' + (e.range === 'far' ? 'distance' : 'close quarters') + '</b></div>';
    e.foes.forEach((f) => { h += '<div class="rrow"><span>' + esc(f.name) + (f.gun ? ' <span class="armed" title="Carrying a firearm">⌖ armed</span>' : '') + (f.held > 0 ? ' <span class="dim">held</span>' : '') + '</span>' + mbarH(f.hp * 100 / (f.max || (f.max = f.hp)), f.hp > 0 ? '#ff6b6b' : '#444') + '<b>' + (f.hp > 0 ? Math.round(f.hp) : 'down') + '</b></div>'; });
    if (e.log.length) h += '<div class="combatlog">' + e.log.map((l) => esc(l)).join('<br>') + '</div>';
    if (!e.done) {
      const alive = e.foes.filter((f) => f.hp > 0).length;
      const far = e.range === 'far', rg = e.wc === 'ranged', blocked = !rg && far;
      h += '<div class="actions bt"><button class="btn danger" data-act="brx" data-how="strike"' + (blocked ? ' disabled title="Too far away. Close in first."' : '') + '>' + (rg ? 'Shoot' : e.wc === 'melee' ? 'Swing' : 'Punch') + '</button>' +
        (far ? '<button class="btn amberbtn" data-act="brx" data-how="close" title="Rush them. Armed foes get a shot at you on the way.">Close in</button>' : rg ? '<button class="btn amberbtn" data-act="brx" data-how="back" title="Fall back out of reach. Unarmed foes must spend a turn closing the gap.">Back off</button>' : '') +
        '<button class="btn" data-act="brx" data-how="guard">' + (rg ? 'Take cover' : 'Guard') + '</button>' +
        (e.wc === 'none' && !far ? '<button class="btn" data-act="brx" data-how="grapple" title="Pin a foe so they cannot fight for two rounds.">Grapple</button>' : '') +
        '<button class="btn amberbtn" data-act="brx" data-how="dirty" title="Luck-based: a big hit, or it backfires.">Dirty trick</button>' +
        '<button class="btn danger" data-act="brx" data-how="grenade"' + (invN('item', 'grenade') ? '' : ' disabled') + '>Grenade (' + invN('item', 'grenade') + ')</button>' +
        '<button class="btn" data-act="brx" data-how="crew"' + (e.crewIn || !S.crew.length || e.mutiny ? ' disabled' : '') + '>Call crew</button>' +
        (e.mutiny ? '<button class="btn amberbtn" data-act="brx" data-how="bribe" title="Buy them off. Costs about five days of wages.">Pay them off (' + cr(mutinyPrice()) + ')</button>' : '') +
        '<button class="btn go" data-act="brx" data-how="talk"' + (alive > 2 ? ' disabled' : '') + '>Talk it down</button>' +
        (e.mutiny ? '' : '<button class="btn" data-act="brx" data-how="flee">Back out</button>') + '</div>';
    } else h += '<p>' + esc(e.result) + '</p><div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    return h;
  }

  /**
   * Resolve one round of a brawl: the player's action, crew help, then the foes' attacks.
   *
   * Ignores calls when there is no active brawl. The player's action may deal damage, change range,
   * set guard/cover, pin a foe, throw a grenade, call crew, talk (ends the fight or settles a
   * mutiny) or bribe/flee. Then any crew in the fight hit a foe, and surviving foes attack (ranged
   * foes shoot from afar, others charge and strike). Guard or cover reduces damage taken. Checks for
   * win or loss via brawlEnd, saves if the fight ended by talking or fleeing, and re-renders.
   * @param how - 'strike' | 'close' | 'back' | 'guard' | 'grapple' | 'dirty' | 'grenade' | 'crew' |
   * 'talk' | 'bribe' | 'flee'
   */
  function brawlAct(how) {
    const e = enc; if (!e || e.type !== 'brawl' || e.done) return;
    const alive = () => e.foes.filter((f) => f.hp > 0), say = (t) => { e.log.push(t); if (e.log.length > 6) e.log.shift(); };
    const hot = (S.crew || []).filter((c) => c.trait === 'hothead').length;
    const bonus = skill('gunnery') * 0.7 + skill('tactics') * 0.6 + hot;
    const tgt = alive()[0];
    let ended = '';
    const far = e.range === 'far', rg = e.wc === 'ranged';
    e.closing = false;
    // player action (strike, guard, move, grapple, dirty trick, grenade, crew, talk, bribe, flee)
    if (how === 'strike') {
      if (!rg && far) return toast('Too far away. Close in first.');
      let d, txt;
      if (rg) { d = Math.round((rint(6, 12) + gAtk() * 1.3 + bonus * 0.6) * (far ? 1 : 0.85)); txt = far ? 'You fire from a distance: ' + d + ' to ' + tgt.name + '.' : 'You shoot ' + tgt.name + ' at point-blank for ' + d + '.'; sfx('fire', { vol: 0.5 }); }
      else if (e.wc === 'melee') { d = Math.round(rint(8, 15) + gAtk() * 1.1 + bonus * 0.7); txt = 'Your ' + wLabel().toLowerCase() + ' lands on ' + tgt.name + ' for ' + d + '.'; sfx('crunch', { vol: 0.6 }); }
      else { d = Math.round(rint(6, 12) + bonus * 0.6); txt = 'You punch ' + tgt.name + ' for ' + d + '.'; sfx('crunch', { vol: 0.6 }); }
      tgt.hp -= d; say(txt);
    }
    else if (how === 'guard') { e.guard = true; e.cover = rg; e.hp = Math.min(e.maxHp, e.hp + (rg ? 2 : 4)); say(rg ? (far ? 'You duck behind cover.' : 'You scramble for whatever cover there is.') : 'You cover up and catch your breath.'); }
    else if (how === 'close') { if (!far) return; e.range = 'close'; e.closing = true; say('You rush in.'); }
    else if (how === 'back') { if (far || !rg) return; e.range = 'far'; say('You fall back and put space between you.'); }
    else if (how === 'grapple') {
      if (e.wc !== 'none' || far) return;
      if (rand() < clamp(0.45 + 0.03 * skill('tactics') + 0.015 * skill('luck'), 0.2, 0.85)) { tgt.held = 2; tgt.hp -= 4; say('You wrestle ' + tgt.name + ' to the floor and pin them.'); }
      else say(tgt.name + ' slips your hold.');
    }
    else if (how === 'dirty') {
      if (rand() < 0.4 + 0.035 * skill('luck')) { const d = Math.round(rint(16, 27) + bonus * 0.5); tgt.hp -= d; say('A bottle, a chair, a well-placed boot: ' + d + ' damage to ' + tgt.name + '.'); sfx('crunch', { vol: 0.7 }); }
      else { const d = rint(5, 10); e.hp -= d; say('It backfires. You take ' + d + '.'); }
    } else if (how === 'grenade') {
      if (!invN('item', 'grenade')) return toast('No grenades.');
      addInv('item', 'grenade', -1); alive().forEach((f) => { f.hp -= rint(14, 22); }); say('A grenade rolls across the floor. Everybody hits the deck but you.'); sfx('boom2', { vol: 0.5 });
    } else if (how === 'crew') {
      e.crewIn = 3; say('Your crew pile into the fight!'); sfx('board', { vol: 0.5 });
    } else if (how === 'talk') {
      const chance = clamp(0.2 + 0.06 * skill('diplomacy') - 0.1 * alive().length + (e.friendly ? 0.4 : 0) + (isPath('envoy') ? 0.1 : 0) + (e.mutiny ? 0.004 * morale() : 0), 0.05, 0.9);
      if (rand() < chance) { if (e.mutiny) { mutinySettled('You talk them down. They go back to their posts, scowling but loyal for now.'); return renderModal(); } e.done = true; e.outcome = 'talked'; e.result = 'You talk everyone down. Nobody wins, nobody loses a tooth.'; if (e.pkey && S.people[e.pkey]) S.people[e.pkey].rel = clamp(S.people[e.pkey].rel + 3, -100, 100); ended = 'talked'; }
      else say('They are not in the mood to listen.');
    } else if (how === 'bribe' && e.mutiny) {
      const c = mutinyPrice();
      if (S.credits < c) say('You cannot afford it.');
      else if (rand() < clamp(0.5 + 0.04 * skill('diplomacy'), 0.1, 0.9)) { S.credits -= c; mutinySettled('You pay the ringleaders off. They pocket ' + cr(c) + ' and return to work.'); return renderModal(); }
      else { S.credits -= Math.round(c * 0.3); say('They take a cut and keep coming. (' + cr(Math.round(c * 0.3)) + ' lost)'); }
    } else if (how === 'flee') {
      if (rand() < 0.5 + 0.03 * skill('piloting')) { e.done = true; e.outcome = 'fled'; e.result = 'You slip out through the crowd and keep walking.'; ended = 'fled'; }
      else say('They cut off the door.');
    }
    // crew in the fight attack and may get hurt
    if (e.crewIn > 0 && !ended && alive().length) {
      const t = alive()[0], d = Math.round(rint(5, 10) + crewStrength() * 1.2); t.hp -= d; say('Your crew lay into ' + t.name + ' for ' + d + '.'); e.crewIn--;
      (S.crew || []).forEach((c) => { if (rand() < 0.25) c.hp = Math.max(5, c.hp - rint(4, 14)); });
    }
    // foes' turn: damage reduced by cover/guard and armour
    if (!ended && alive().length) {
      const mit = e.cover ? (e.range === 'far' ? 0.3 : 0.6) : e.guard ? 0.5 : 1, arm = (1 - 0.015 * skill('engineering')) * (1 - 0.05 * gDef());
      let advance = false;
      alive().forEach((f) => {
        if (f.held > 0) { f.held--; say(f.name + ' struggles in your hold.'); return; }
        if (e.range === 'far') {
          if (f.gun) { if (rand() < 0.65) { const d = Math.round(rint(4, 9) * 0.9 * mit * arm); e.hp -= d; say(f.name + ' shoots you for ' + d + '.'); sfx('fire', { vol: 0.35 }); } else say(f.name + ' fires and misses.'); }
          else { advance = true; say(f.name + ' charges across the floor.'); }
        } else if (rand() < 0.72) { const d = Math.round(rint(4, 9) * (f.gun ? 1.15 : 1) * mit * arm); e.hp -= d; say(f.name + (f.gun ? ' pistol-whips you for ' : ' hits you for ') + d + '.'); } else say(f.name + ' swings wide.');
      });
      if (advance && e.range === 'far') { e.range = 'close'; }
      e.guard = false; e.cover = false;
    }
    // end-of-round checks for victory or defeat
    e.round++;
    if (!ended) {
      if (!alive().length) brawlEnd('won');
      else if (e.hp <= 0) brawlEnd('lost');
    }
    if (ended) { addLog('Fight at ' + (S.planet || 'the docks') + ': ' + e.outcome + '.'); save(); }
    renderModal(); renderStats();
  }

  /**
   * Settle a finished brawl and write the outcome text.
   *
   * Mutinies are handed to mutinyEnd. Otherwise records the brawl in S.brawlLog, applies a cooldown
   * to the opponent, may leave the player bruised and passes 6 time units. Win: loot, XP,
   * relationship and faction changes, possible weapon drop and a port-security fine after repeated
   * brawls (loot and XP shrink with recent brawls). Loss: either a ruinous setback via brawlRuinKind
   * and ruin(), or a loss of 8-14% credits (max 8000) and a day passing. Friendly spars have no
   * financial stakes.
   * @param res - 'won' or 'lost'
   */
  function brawlEnd(res) {
    if (enc.mutiny) return mutinyEnd(res);
    const e = enc, lf = sysFaction(S.system), q = e.pkey ? S.people[e.pkey] : null;
    e.done = true; e.outcome = res;
    // repeat brawls give diminishing rewards
    const recent = brawlRecent(), decay = Math.pow(0.55, recent);
    S.brawlLog.push(S.day);
    if (q) q.cool = S.day + 5;
    const hurt = Math.max(0, e.maxHp - e.hp);
    if (hurt > 15) S.bruise = Math.max(S.bruise || 0, S.day + Math.ceil(hurt / 22));
    passTime(6);
    const theirs = e.ambush || e.title === 'Bar fight!' || e.title === 'Caught thieving' || e.title === 'Yard guards!';
    // victory: loot, xp, relationship, fines
    if (res === 'won') {
      const loot = e.friendly || !theirs ? 0 : Math.round(rint(60, 320) * decay * (1 + 0.05 * skill('luck')));
      S.credits += loot; gainXp(Math.max(1, (e.friendly ? 4 : 8) * decay), 'brawl');
      if (q) q.rel = clamp(q.rel + (e.friendly ? 8 : -12), -100, 100);
      if (e.started && !e.friendly && lf) repChange(lf, -1.5, 'brawling', true);
      let gear = '';
      if (!e.friendly && theirs && e.foes.some((f) => f.gun) && rand() < 0.5 * decay + 0.1) { const g = pick(['slug', 'slug', 'arc']); addInv('gearInv', g, 1); gear = ' You pocket their ' + GEARD[g].name + '.'; }
      let fine = '';
      if (recent >= 2 && !e.friendly) { const f = Math.min(S.credits, rint(300, 900)); S.credits -= f; fine = ' Port security fines you ' + cr(f) + ' for brawling.'; if (lf) repChange(lf, -1, 'brawling', true); }
      e.result = (e.friendly ? 'You win the spar. ' + e.foes[0].name + ' laughs it off and respects you more for it.' : loot ? 'The last of them goes down. You find ' + cr(loot) + ' on the floor and leave before the law arrives.' : 'The last of them goes down. Nobody is paying you for it.') + gear + fine + (hurt > 15 ? ' You are bruised for ' + Math.ceil(hurt / 22) + ' days (weaker in fights).' : '');
      sfx('good');
    // defeat that ruins the player (mugged, arrested, shanghaied)
    } else if (!e.friendly && canSurvive() && brawlRuinKind(e)) {
      S.day += 1; S.ticks += TICKS_PER_DAY; payWages(1);
      S.bruise = Math.max(S.bruise || 0, S.day + 4);
      const kind = brawlRuinKind(e);
      e.result = ruin(kind, { relocate: true });
      if (kind === 'arrested' || kind === 'impounded') S.wanted = Math.max(S.wanted, 1);
    } else {
      // ordinary defeat: lose some credits and a day
      const lost = e.friendly ? 0 : Math.min(Math.round(S.credits * rint(8, 14) / 100), 8000);
      S.credits -= lost; S.day += 1; S.ticks += TICKS_PER_DAY; payWages(1);
      S.bruise = Math.max(S.bruise || 0, S.day + 3);
      if (q && e.friendly) q.rel = clamp(q.rel + 4, -100, 100);
      e.result = e.friendly ? 'You lose the spar, ribs aching. A day passes.' : 'You wake up in an alley a day later, lighter by ' + cr(lost) + '.';
      sfx('deny');
    }
    addLog('Fight (' + res + '). ' + e.result);
  }

  /**
   * Decide whether a lost brawl becomes a ruinous setback, and which kind.
   *
   * Some lost fights are survivable but ruinous: you wake up with almost nothing. The kind depends
   * on the encounter (yard guards or thieving: arrested in lawful space, otherwise mugged; ambush:
   * mugged or sometimes shanghaied; other: mugged) and the probability on whether foes are armed and
   * whether the system is pirate-held. Returns '' for friendly fights and for players too poor to be
   * worth ruining. The roll is cached in e.ruinRoll so repeat calls agree.
   * @param e - the brawl encounter
   * @returns RUIN key ('mugged', 'arrested', 'shanghai') or ''
   */
  function brawlRuinKind(e) {
    if (e.friendly) return '';
    const lawful = isLawful(S.system), armed = e.foes.some((f) => f.gun), pir = sysFaction(S.system) === 'pirate';
    let kind = '', p = 0;
    if (e.title === 'Yard guards!' || e.title === 'Caught thieving') { kind = lawful ? 'arrested' : 'mugged'; p = 0.55; }
    else if (e.ambush) { kind = (pir || !lawful) && rand() < 0.4 ? 'shanghai' : 'mugged'; p = 0.35 + (armed ? 0.25 : 0) + (pir ? 0.15 : 0); }
    else { kind = 'mugged'; p = (armed ? 0.3 : 0.06) + (pir ? 0.1 : 0); }
    if (S.credits + stashTotal() < 3000 && S.credits < 1500) return '';
    e.ruinRoll = e.ruinRoll === undefined ? rand() : e.ruinRoll;
    return e.ruinRoll < Math.min(0.85, p) ? kind : '';
  }

  /**
   * Possibly start a dockside ambush brawl when landing.
   *
   * Skipped if there are no people or an encounter is already open. Triggers with 35% chance if
   * known enemies (relationship -45 or worse, still alive) are at this port, or a 6% random chance
   * in pirate systems. Starts an ambush brawl with 2 foes.
   * @returns true if a brawl was started
   */
  function checkAmbush() {
    if (!S.people || enc || tutCalm()) return false;
    const foes = Object.values(S.people).filter((q) => q.sys === S.system && q.planet === S.planet && q.rel <= -45 && !q.dead);
    const wild = sysFaction(S.system) === 'pirate' && rand() < 0.06;
    if ((foes.length && rand() < 0.35) || wild) {
      const q = foes[0];
      startBrawl({ title: 'Dockside ambush', msg: q ? q.name + ' and friends were waiting for you.' : 'A crew of dockside thugs sizes you up.', pkey: q ? Object.keys(S.people).find((k) => S.people[k] === q) : null,
        foes: q ? mkFoes(q, 2) : mkFoes({ name: pick(C.FIRST) + ' ' + pick(C.LAST), role: 'x' }, 2), ambush: true });
      return true;
    }
    return false;
  }

  // ---------- Ruin: losing nearly everything but living ----------

  /**
   * Table of setback types used by ruin().
   *
   * Per kind: label (shown in the message), credits (fraction of credits kept), ship (chance the
   * ship is lost), crew (fraction of crew lost), inv (fraction of materials/items/drugs/gear stock
   * kept), cargo (fraction of cargo kept), gear (chance each equipped side/armour/tool slot is
   * stripped). Kinds: mutiny, mugged, shanghai, arrested, boarded, impounded.
   */
  const RUIN = {
    mutiny:   { label: 'Mutiny', credits: 0.15, ship: 1, crew: 1, inv: 0.1, cargo: 0, gear: 1 },
    mugged:   { label: 'Mugged', credits: 0.05, ship: 0, crew: 0, inv: 0.15, cargo: 0.4, gear: 1 },
    shanghai: { label: 'Stripped at the docks', credits: 0.05, ship: 1, crew: 0.5, inv: 0.1, cargo: 0, gear: 1 },
    arrested: { label: 'Arrested', credits: 0.2, ship: 0.5, crew: 0, inv: 0.5, cargo: 0, gear: 0.5 },
    boarded:  { label: 'Boarded and stripped', credits: 0.05, ship: 1, crew: 1, inv: 0.1, cargo: 0, gear: 1 },
    impounded: { label: 'Ship seized', credits: 0.1, ship: 1, crew: 0.3, inv: 0.5, cargo: 0, gear: 0 }
  };

  /**
   * Find the closest system with a spaceport by breadth-first search over system links.
   *
   * @param from - starting system name
   * @returns { sys, port } for the first port found (the starting system counts), or null
   */
  function nearestPort(from) {
    const seen = { [from]: 1 }, q = [from];
    while (q.length) {
      const s = q.shift(), ports = SYS[s].grid.objs.filter((o) => o.land === 'port');
      if (ports.length) return { sys: s, port: ports[0] };
      (SYS[s].links || []).forEach((n) => { if (!seen[n] && SYS[n]) { seen[n] = 1; q.push(n); } });
    }
    return null;
  }

  /**
   * Apply a survivable catastrophe: the player loses nearly everything but lives.
   *
   * Reduces credits, cargo, hold contracts, supplies, equipped gear and crew according to
   * RUIN[kind]; may replace the ship with a bare Shuttle; resets morale to 60 and mutiny counters;
   * clears the route and autopilot; increments S.ruins. Buried stashes (S.stash), skills, rank,
   * contacts and reputation are untouched. Optionally relocates the player to the nearest port. Logs
   * the setback, plays a sound and saves.
   * @param kind - key of RUIN
   * @param opt - optional { keepShip: never lose the ship, relocate: wake at nearest port if the
   * ship was lost }
   * @returns message text describing what was lost
   */
  function ruin(kind, opt) {
    opt = opt || {};
    const R = RUIN[kind], lost = [], before = { cr: S.credits, ship: S.ship };
    // credits and cargo
    S.credits = Math.round(S.credits * R.credits) + rint(80, 320);
    lost.push(cr(before.cr - S.credits) + ' in credits');
    // cargo and mission holds
    const cargoKeep = R.cargo;
    Object.keys(S.cargo || {}).forEach((k) => { const keep = Math.floor(S.cargo[k] * cargoKeep); if (keep > 0) S.cargo[k] = keep; else { delete S.cargo[k]; delete S.paid[k]; } });
    const nm = S.missions.length; S.missions = S.missions.filter((m) => !m.hold); if (S.missions.length < nm) lost.push((nm - S.missions.length) + ' hold contract(s)');
    // supplies
    // supplies and equipped gear
    ['mat', 'item', 'drug', 'gearInv'].forEach((m) => { Object.keys(S[m] || {}).forEach((k) => { const keep = Math.floor(S[m][k] * R.inv); if (keep > 0) S[m][k] = keep; else delete S[m][k]; }); });
    ['side', 'armor', 'tool'].forEach((sl) => { if (S.gear && S.gear[sl] && rand() < R.gear) { S.gear[sl] = null; } });
    // crew
    // crew losses
    if (R.crew > 0 && S.crew.length) { const keep = R.crew >= 1 ? 0 : Math.ceil(S.crew.length * (1 - R.crew)); const n0 = S.crew.length; S.crew = S.crew.slice(0, keep); if (n0 > keep) lost.push((n0 - keep) + ' crew'); }
    // ship
    // ship: lose it for a bare Shuttle, or keep it with at least half hull
    const loseShip = opt.keepShip ? false : rand() < R.ship;
    let outcome = '';
    if (loseShip) {
      const old = S.ship; S.ship = 'Shuttle'; S.slots = makeSlots('Shuttle'); S.stock = []; S.deck = null; S.hull = Math.round(hullMax() * 0.85); S.fuel = Math.min(fuelCap(), 200); ensureDeck();
      if (old !== 'Shuttle') lost.push('your ' + old); outcome = 'You are left with a bare Shuttle.';
    } else { S.hull = Math.max(S.hull, Math.round(hullMax() * 0.5)); outcome = 'You still have your ' + S.ship + '.'; }
    // reset morale, mutiny state, route and autopilot
    S.mor = 60; S.mutDays = 0; S.mLoss = 0; S.mWin = 0; S.mutPending = false; S.route = []; if (S.auto) S.auto.on = false;
    S.ruins = (S.ruins || 0) + 1;
    // wake at a port
    let where = '';
    // optionally wake up at the nearest port
    if (opt.relocate && loseShip) {
      const np = nearestPort(S.system);
      if (np) { if (np.sys !== S.system) { S.system = np.sys; enterSystem(np.sys, { x: np.port.x, y: np.port.y }); } S.pos = { x: np.port.x, y: np.port.y }; S.docked = true; S.planet = np.port.n; where = ' You come to at ' + np.port.n + ' (' + np.sys + ').'; }
    }
    // build the summary message
    const st = stashTotal(), n = Object.keys(S.stash || {}).length;
    const text = R.label + '. You lose ' + lost.join(', ') + '. ' + outcome + where + (n ? ' Your ' + n + ' buried stash' + (n > 1 ? 'es' : '') + ' (' + cr(st) + ') are untouched.' : ' You had no stashes buried: next time, hide some money.') + ' You keep your skills, rank, contacts and reputation.';
    addLog('SETBACK: ' + text);
    sfx('deny'); save();
    return text;
  }

  /** True unless Ironman mode (S.iron) is on; when false, setbacks cannot replace death. */
  const canSurvive = () => !S.iron;

  // ======================================================================
  // 9. MISSIONS, CONTRACTS AND STANDING
  // The spaceport bar, contract generation and completion, delivery tracking,
  // feasibility hints, faction standing rewards and the underworld.
  // ======================================================================

  // ---------- Spaceport bar and contract generation ----------

  /** Display labels for mission types, keyed by mission.type; shown on offer tags in the bar. */
  const MTYPE = { heist: 'Heist', cargo: 'Cargo run', ferry: 'Ferry', explore: 'Survey', bounty: 'Bounty', factionjob: 'Agent' };
  /**
   * Maximum number of contracts the player can hold at once (S.missions); acceptMission refuses
   * beyond this.
   */
  const MAX_MISSIONS = 5;

  /**
   * Build the list of patrons currently in the port bar.
   *
   * The set is deterministic per planet and 4-day period (key planet|day/4); when the key changes
   * S.bar is reset (taken offers and chat lines). Generates 2-4 random patrons with role, faction
   * (70% local) and name, plus a faction agent (id 50) if the player has good enough standing, plus
   * up to 3 known people from S.people at this port who replace any same-named patron (ids 100+).
   * Patron ids are used as data-id in the bar's buttons.
   * @returns array of patron objects { id, seed, role, fac, name, agent?, known? }
   */
  function barPatrons() {
    const key = S.planet + '|' + Math.floor(S.day / 4);
    if (S.bar.key !== key) S.bar = { key, taken: {}, chat: {} };
    const local = sysFaction(S.system) || 'independent';
    const roles = Object.keys(C.ROLES).filter((r) => r !== 'agent');
    const n = 2 + Math.floor(seeded(key, 'n') * 3);
    const out = [];
    for (let i = 0; i < n; i++) {
      const seed = key + '|' + i;
      const role = seededPick(roles, seed, 'role');
      const fac = seeded(seed, 'f') < 0.7 ? local : seededPick(C.FACTIONS.filter((f) => f.id !== 'pirate' || role === 'smuggler').map((f) => f.id), seed, 'ff');
      out.push({ id: i, seed, role, fac, name: seededPick(C.FIRST, seed, 'fn') + ' ' + seededPick(C.LAST, seed, 'ln') });
    }
    // faction agent appears once standing is good enough
    if (tierOf(rep(local)) >= 1 && C.FAC_JOBS[local]) out.push({ id: 50, seed: key + '|agent', role: 'agent', fac: local, name: seededPick(C.FIRST, key + 'ag', 'fn') + ' ' + seededPick(C.LAST, key + 'ag', 'ln'), agent: true });
    // regulars: people you have befriended (or crossed) here keep turning up
    // regulars: people met here before
    const known = Object.values(S.people || {}).filter((q) => q.sys === S.system && q.planet === S.planet && !q.dead && Math.abs(q.rel) >= 5)
      .sort((a, b) => Math.abs(b.rel) - Math.abs(a.rel)).slice(0, 3);
    known.forEach((q, k) => {
      const at = out.findIndex((o) => o.name === q.name);
      if (at >= 0) out.splice(at, 1);
      out.push({ id: 100 + k, seed: q.seed + '|' + Math.floor(S.day / 4), role: q.role, fac: q.fac, name: q.name, known: true });
    });
    return out;
  }

  /**
   * Deterministically pick a warship type for a bounty target.
   *
   * Chooses from armed warship-class ships with images whose cost lies between 12% and 100% of a
   * ceiling that scales with net worth (up to 5M). Falls back to cheaper warships if none qualify.
   * @param seed - string seed so the same patron always offers the same target
   * @returns ship name
   */
  function warshipSeeded(seed) {
    const maxCost = Math.min(5e6, 150e3 + netWorth() * 0.4);
    let pool = Object.entries(SHIPS).filter(([, s]) => !s.reward && WAR.includes(s.cat) && s.weapon > 0 && s.img && s.cost <= maxCost && s.cost >= maxCost * 0.12).map(([nm]) => nm);
    if (!pool.length) pool = shipsIn(WAR).filter((nm) => SHIPS[nm].weapon > 0 && SHIPS[nm].cost <= 400e3);
    return seededPick(pool, seed, 'ship');
  }

  /**
   * Return the mission a patron can offer (not yet accepted), or null.
   *
   * Wraps offerFor0 and adds 10% to the reward when the patron likes the player (relationship 40 or
   * more).
   * @param p - patron object from barPatrons
   * @returns mission object or null
   */
  function offerFor(p) {
    const o = offerFor0(p);
    if (o && personRel(p) >= 40) o.reward = Math.round(o.reward * 1.1);
    return o;
  }

  /**
   * Generate the mission offer for a patron from their role, deterministically from their seed.
   *
   * Returns null for rumor-only roles or when this patron's offer was already taken. Faction agents
   * wrap another role's offer with a boosted reward, an agent title and facJob=true. Otherwise
   * builds by kind: cargo (deliver tons of a local commodity), ferry (passengers needing berth
   * tons), explore (survey an unvisited wild world 2-6 jumps away) or bounty (hunt a named raider
   * with a given warship). Destinations come from systems within 5 jumps; rewards scale with
   * distance, jumps and the trading skill; deadlines are computed from route days with seeded slack.
   * The returned mission has id 0 until accepted.
   * @param p - patron object
   * @returns mission object { type, title, desc, reward, deadline, hold, to, ... } or null
   */
  function offerFor0(p) {
    const kind = C.ROLES[p.role].kind;
    if (kind === 'rumor') return null;
    if (S.bar.taken && S.bar.taken[p.id]) return null;
    // faction agent: reuse another role's offer with a bonus
    if (kind === 'factionjob') {
      const fj = C.FAC_JOBS[p.fac], tier = tierOf(rep(p.fac)); if (!fj || tier < 1) return null;
      const rk = Object.keys(C.ROLES).find((r) => C.ROLES[r].kind === fj[0]);
      const o = offerFor0(Object.assign({}, p, { role: rk })); if (!o) return null;
      o.reward = Math.round(o.reward * (fj[2] + 0.2 * tier)); o.title = fj[1] + ': ' + o.title; o.facJob = true; o.role = 'agent'; o.giver = p.name; o.fac = p.fac;
      return o;
    }
    // shared helpers: reachable systems, reward bonus, seeded destination picker
    const seed = p.seed;
    const reach = jumpsFrom(S.system, 5);
    const bonus = 1 + 0.03 * skill('trading');
    const base = { id: 0, type: kind, giver: p.name, role: p.role, fac: p.fac, from: { sys: S.system, planet: S.planet }, state: 'active' };
    const mk = (m) => Object.assign(base, m);
    const dlFactor = (sd, k, lo, hi) => lo + (hi - lo) * Math.pow(seeded(sd, 'df' + k), 0.8);
    const pickSys = (min, max, filter) => {
      const list = Object.keys(reach).filter((k) => reach[k] >= min && reach[k] <= max && (!filter || filter(k)));
      return list.length ? seededPick(list.sort(), seed, 'dest') : null;
    };
    // cargo and ferry: deliver goods or passengers to another planet
    if (kind === 'cargo' || kind === 'ferry') {
      const to = pickSys(1, 6, (k) => SYS[k].planets.length);
      if (!to) return null;
      const planet = seededPick(SYS[to].planets, seed, 'pl');
      const rd = routeDistance(S.system, to);
      const deadline = S.day + Math.ceil(rd.days * dlFactor(seed, kind, kind === 'ferry' ? 0.5 : 0.55, kind === 'ferry' ? 1.9 : 2.2)) + 1 + Math.floor(seeded(seed, 'dl2') * 3);
      if (kind === 'cargo') {
        const coms = COM_NAMES.filter((c) => SYS[S.system].trade[c]);
        const com = seededPick(coms, seed, 'com');
        const tons = clamp(5 + Math.floor(seeded(seed, 't') * 35), 5, Math.max(5, Math.min(40, cargoCap())));
        const reward = Math.round((tons * 75 + rd.d * tons * 0.6 + 1500 * rd.j) * bonus * (p.role === 'smuggler' ? 1.3 : 1));
        return mk({ title: 'Deliver ' + tons + ' t of ' + com, com, tons, hold: tons, reward, deadline, to: { sys: to, planet },
          desc: tons + ' t of ' + com + ' to ' + planet + ' (' + to + '), ' + rd.j + ' jump' + (rd.j > 1 ? 's' : '') + '.' + (p.role === 'smuggler' ? ' “No questions at the dock.”' : '') });
      }
      const pax = 2 + Math.floor(seeded(seed, 'px') * 5);
      const reward = Math.round((pax * 140 + rd.d * pax * 1.1 + 1200 * rd.j) * bonus);
      return mk({ title: 'Ferry ' + pax + ' passengers', pax, hold: pax, reward, deadline, to: { sys: to, planet },
        desc: pax + ' passengers to ' + planet + ' (' + to + '), ' + rd.j + ' jump' + (rd.j > 1 ? 's' : '') + '. They need ' + pax + ' t of berths.' });
    }
    // survey: land on an uncharted world
    if (kind === 'explore') {
      const targets = [];
      Object.keys(reach).forEach((k) => {
        if (reach[k] < 2 || reach[k] > 6) return;
        SYS[k].grid.objs.forEach((o) => { if (o.land === 'wild' && o.n && !(S.sysState[k] && S.sysState[k].used && S.sysState[k].used['p' + o.id])) targets.push([k, o]); });
      });
      if (!targets.length) return null;
      const [to, obj] = seededPick(targets, seed, 'tg');
      const rd = routeDistance(S.system, to);
      const reward = Math.round((7000 + rd.d * 9 + 2500 * rd.j) * bonus);
      return mk({ title: 'Survey ' + obj.n, reward, hold: 0, deadline: S.day + Math.ceil(rd.days * dlFactor(seed, 'sv', 0.65, 2.3)) + 3, to: { sys: to, obj: obj.n },
        desc: 'Fly to ' + to + ' and survey the uncharted world ' + obj.n + '. Land on it from orbit and search the surface; the data uplinks automatically.' });
    }
    // bounty: hunt a named raider's warship
    if (kind === 'bounty') {
      const to = pickSys(1, 4, (k) => SYS[k].gov && SYS[k].gov !== 'Uninhabited');
      if (!to) return null;
      const shipName = warshipSeeded(seed);
      const who = seededPick(C.BOUNTY_NAMES, seed, 'bn');
      const rd = routeDistance(S.system, to);
      const reward = Math.round((SHIPS[shipName].cost * 0.04 + 6000 * rd.j + 4000) * bonus * (isPath('mercenary') ? 1.1 : 1));
      return mk({ title: 'Bounty: ' + who, reward, hold: 0, deadline: S.day + Math.ceil(rd.days * dlFactor(seed, 'bt', 0.75, 2.6)) + 4, to: { sys: to }, bounty: { ship: shipName, name: who },
        desc: 'Hunt ' + who + ', a raider flying a ' + shipName + ', last seen in ' + to + '. Destroy or board the ship.' });
    }
    return null;
  }

  /**
   * Accept the offer from a bar patron and add it to S.missions.
   *
   * Refuses (toast and sound) if the contract limit is reached, the faction distrusts the player
   * (reputation -20 or worse, unless it is the local faction), or the hold lacks space. Otherwise
   * assigns a mission id (S.mid++), records the start day, marks the offer taken in S.bar.taken,
   * logs, saves and re-renders. Triggered by data-act "accept".
   * @param pid - patron id (string or number)
   */
  function acceptMission(pid) {
    const p = barPatrons().find((x) => x.id === +pid);
    if (!p) return;
    const m = offerFor(p);
    if (!m) return;
    if (S.missions.length >= MAX_MISSIONS) { sfx('deny'); return toast('You can only hold ' + MAX_MISSIONS + ' contracts at once.'); }
    if (rep(p.fac) <= -20 && p.fac !== (sysFaction(S.system) || 'independent')) { sfx('deny'); return toast(p.name + ' will not deal with someone the ' + FAC[p.fac].name + ' distrust.'); }
    if (m.hold > cargoFree()) { sfx('deny'); return toast('You need ' + m.hold + ' t of free hold for this job.'); }
    m.id = S.mid++; m.day0 = S.day;
    S.missions.push(m);
    S.bar.taken[p.id] = true;
    sfx('accept');
    addLog('Accepted: ' + m.title + ' for ' + p.name + ' (' + cr(m.reward) + ').');
    toast('Contract accepted: ' + m.title + '.');
    save(); renderAll();
  }

  /**
   * Talk to or buy a drink for a bar patron.
   *
   * 'chat' adds a random line (role small talk plus faction chat), gives 1 XP and a slight
   * relationship bump. 'drink' costs 60 credits, improves the relationship, and reveals a rumor:
   * current prices in a neighbouring system are stored in S.seen with rumor=true; may also pay out a
   * small bonus. Keeps at most 3 chat lines per patron in S.bar.chat. Saves and re-renders the panel
   * and stats. Triggered by data-act "barchat".
   * @param pid - patron id
   * @param how - 'chat' | 'drink'
   */
  function barTalk(pid, how) {
    const p = barPatrons().find((x) => x.id === +pid);
    if (!p) return;
    const r = C.ROLES[p.role];
    const lines = S.bar.chat[p.id] = S.bar.chat[p.id] || [];
    if (how === 'chat') {
      const pool = r.small.concat(C.FACTION_CHAT[p.fac] || []);
      lines.push(pick(pool));
      gainXp(1, 'chat');
      if (S.people && S.people[pkey(p)]) bumpRel(p, 1.5);
      if (lines.length > 3) lines.shift();
    } else if (how === 'drink') {
      if (S.credits < 60) { sfx('deny'); return toast('You cannot cover a round.'); }
      S.credits -= 60; sfx('clink'); bumpRel(p, 6);
      const nbrs = SYS[S.system].links;
      const t = pick(nbrs), stock = Object.keys(SYS[t].trade), com = pick(stock);
      const prices = {}; stock.forEach((c) => { prices[c] = priceAt(t, c, S.day); });
      S.seen[t] = { day: S.day, prices, rumor: true };
      lines.push('“' + com + ' is going for ' + fmt(prices[com]) + ' a ton in ' + t + ', last I heard.”');
      // a good drink with good luck sometimes pays off twice
      if (rand() < 0.05 * skill('luck') + 0.05) { const c = rint(300, 1500); S.credits += c; lines.push('“Oh — and I found this under the table. Yours.” (+' + cr(c) + ')'); }
      if (lines.length > 3) lines.shift();
    }
    save(); renderPanel(); renderStats();
  }

  /**
   * Build the spaceport bar panel.
   *
   * Includes port header, crew requirements, the bar intro box (with a bar name chosen from the
   * planet), each patron with greeting, chat lines, mission offer and feasibility hint (or a status
   * line), and the social buttons: data-act="barchat" (data-how chat/drink), data-act="barsoc"
   * (data-how befriend, favor, steal, spar, provoke) and "accept". Ends with recruitable crew via
   * recruitsHTML.
   * @returns HTML string
   */
  function barHTML() {
    const patrons = barPatrons();
    const local = sysFaction(S.system);
    let h = portHeader() + crewReqHTML() + barFrontHTML() +
      '<div class="box"><b>The ' + esc(pick2(['Rusty Anchor', 'Drift & Dock', 'Blue Lantern', 'Last Burn', 'Cinder Cup', 'Quiet Orbit'], S.planet)) + '</b> · ' +
      '<span class="dim">' + (local ? esc(FAC[local].name) : 'Frontier') + ' port bar</span>' +
      '<div class="note">Patrons change every few days. Chat to learn things, buy a round for rumors (60 cr), or ask about work. Contracts held: ' + S.missions.length + ' / ' + MAX_MISSIONS + '.</div></div>';
    patrons.forEach((p) => {
      const r = C.ROLES[p.role], f = FAC[p.fac], offer = offerFor(p);
      const greet = seededPick(r.greet, p.seed, 'g');
      const lines = (S.bar.chat && S.bar.chat[p.id]) || [];
      const rel = personRel(p), tag = relTag(rel);
      h += '<div class="patron ' + relMood(rel) + '"><div class="phead"><b>' + esc(p.name) + '</b> <span class="dim">' + esc(r.label) + '</span>' + (tag ? '<span class="reltag ' + relMood(rel) + '">' + tag + ' (' + (rel > 0 ? '+' : '') + Math.round(rel) + ')</span>' : '') +
        '<span class="fchip" style="--c:' + f.color + '">' + esc(f.name) + '</span></div>' +
        '<div class="say">' + esc(greet) + '</div>';
      lines.forEach((l) => { h += '<div class="say alt">' + esc(l) + '</div>'; });
      if (offer) {
        h += '<div class="offer"><div class="otitle"><span class="mtag m-' + (offer.facJob ? 'factionjob' : offer.type) + '">' + (offer.facJob ? 'Agent' : MTYPE[offer.type]) + '</span> ' + esc(offer.title) + '</div>' +
          '<div class="sub">' + esc(offer.desc) + '</div>' +
          '<div class="sub">Pay <b class="amber">' + cr(offer.reward) + '</b> · due day ' + offer.deadline + (offer.hold ? ' · needs ' + offer.hold + ' t of hold' : '') + '</div>' + feasHTML(offer) +
          '<div class="buy"><button class="btn go" data-act="accept" data-id="' + p.id + '">Accept</button></div></div>';
      } else if (S.bar.taken && S.bar.taken[p.id]) {
        h += '<div class="sub">“We’re square, Captain.”</div>';
      } else if (C.ROLES[p.role].kind !== 'rumor') {
        h += '<div class="sub">“Nothing right now. Check back later.”</div>';
      }
      h += '<div class="buy" style="margin-top:6px"><button class="btn" data-act="barchat" data-id="' + p.id + '" data-how="chat">Chat</button>' +
        '<button class="btn amberbtn" data-act="barchat" data-id="' + p.id + '" data-how="drink"' + (S.credits < 60 ? ' disabled' : '') + '>Buy a round · 60 cr</button>' +
        '<button class="btn go" data-act="barsoc" data-id="' + p.id + '" data-how="befriend">Befriend</button>' +
        (rel >= 30 ? '<button class="btn go" data-act="barsoc" data-id="' + p.id + '" data-how="favor">Ask a favor</button>' : '') +
        '<button class="btn" data-act="barsoc" data-id="' + p.id + '" data-how="steal" title="Lift their wallet. Risky.">Pickpocket</button>' +
        '<button class="btn" data-act="barsoc" data-id="' + p.id + '" data-how="spar">' + (rel >= 15 ? 'Spar' : 'Fistfight') + '</button>' +
        '<button class="btn danger" data-act="barsoc" data-id="' + p.id + '" data-how="provoke">Provoke</button></div></div>';
    });
    h += recruitsHTML();
    return h;
  }

  // ---------- Active missions: completion and deliveries ----------

  /** Payment multiplier for a mission: 0.5 if the deadline has passed, else 1. */
  const lateFactor = (m) => (S.day > m.deadline ? 0.5 : 1);

  /**
   * Pay out and close a finished mission.
   *
   * Adds credits (half if late), removes the mission from S.missions, updates stats, and adjusts
   * faction reputation (underworld contracts use their own bonus and add heat; bounties also anger
   * pirates; agent jobs give extra standing). Calls frontMissionDone, awards XP and a morale boost,
   * logs it, and updates the best net worth stat.
   * @param m - mission object from S.missions
   * @param where - location of completion (not used by this function)
   * @returns message for the player describing the payout
   */
  function completeMission(m, where) {
    const pay = Math.round(m.reward * lateFactor(m));
    S.credits += pay;
    S.missions = S.missions.filter((x) => x.id !== m.id);
    S.stats.missions = (S.stats.missions || 0) + 1;
    // standing changes: faction, agent bonus, pirates for bounties
    const repGain = m.uw ? (m.repBonus || 5) : m.type === 'bounty' ? 10 : m.type === 'explore' ? 8 : 7;
    if (m.uw) { S.uw.done = (S.uw.done || 0) + 1; uwAddHeat(m.uwHeat || 1); }
    const lateTxt = lateFactor(m) < 1 ? ' (late: half pay)' : '';
    repChange(m.fac || 'independent', lateFactor(m) < 1 ? repGain / 3 : repGain, m.title, true);
    if (m.facJob) repChange(m.fac, 4, 'agent contract', true);
    if (m.type === 'bounty') repChange('pirate', -4, '', true);
    frontMissionDone(m);
    // XP, morale, log and stats
    gainXp(pay / 650 + 12, 'mission');
    moraleWin(6); sfx('accept');
    addLog('Completed: ' + m.title + ' — ' + cr(pay) + lateTxt + '.');
    S.stats.bestWorth = Math.max(S.stats.bestWorth, netWorth());
    return 'Contract complete: ' + m.title + '. You are paid ' + cr(pay) + lateTxt + '.';
  }

  /**
   * Resolve contracts due at the current planet, expire lapsed ones, and show a Dockside modal.
   *
   * Called after docking/landing. A heist contract whose target is here starts a heist encounter
   * instead and returns early. Underworld cargo contracts first trigger uwDockCheck (customs
   * inspection) unless skipDock is set. Then every cargo/ferry contract addressed to this
   * system+planet is paid via completeMission. Any contract more than 8 days past its deadline is
   * removed with a -6 standing hit to its faction (or 'independent') and a log entry. If anything
   * happened, opens a modal listing the results and saves/re-renders.
   *
   * @param skipDock - true to skip the underworld customs check (used when it has already run)
   */
  function checkDeliveries(skipDock) {
    const done = [];
    const atTo = (m) => m.to.sys === S.system && m.to.planet === S.planet;
    // a heist target at this planet takes over the dock entirely
    const hm = S.missions.find((m) => m.type === 'heist' && atTo(m));
    if (hm && !enc) { startHeist(hm); return; }
    if (!skipDock && S.missions.some((m) => m.uw && m.type === 'cargo' && atTo(m)) && uwDockCheck()) return;
    S.missions.slice().forEach((m) => {
      // pay out cargo and passenger deliveries addressed here
      if ((m.type === 'cargo' || m.type === 'ferry') && m.to.sys === S.system && m.to.planet === S.planet) done.push(completeMission(m));
    });
    // drop contracts abandoned for more than 8 days past the deadline
    // lapsed contracts
    S.missions.slice().forEach((m) => {
      if (S.day > m.deadline + 8) {
        S.missions = S.missions.filter((x) => x.id !== m.id);
        repChange(m.fac || 'independent', -6, 'contract lapsed', true);
        addLog('Contract lapsed: ' + m.title + '.');
        done.push('Contract lapsed: ' + m.title + '. Their patience (and your standing) took a hit.');
      }
    });
    // report all outcomes in one modal
    if (done.length) {
      openModal('<h2>Dockside</h2>' + done.map((t) => '<p>' + esc(t) + '</p>').join('') + '<div class="actions"><button class="btn go" data-act="closemodal">Continue</button></div>');
      save(); renderStats(); renderPanel();
    }
  }

  /**
   * Complete any explore contract whose target object was just surveyed.
   *
   * Called by searchWild. Appends the payout text to enc.result (so it appears in the open encounter
   * modal) and toasts it.
   *
   * @param o - the surveyed world object from L.objs
   */
  function onSurveyed(o) {
    S.missions.slice().forEach((m) => {
      if (m.type === 'explore' && m.to.sys === L.sys && m.to.obj === o.n) {
        const t = completeMission(m);
        enc.result += ' ' + t; toast(t);
      }
    });
  }

  /**
   * Complete the bounty contract tied to a destroyed NPC.
   *
   * Matches npc.bountyId against active bounty missions, pays via completeMission, appends the text
   * to enc.result when an encounter is open, and toasts it.
   *
   * @param npc - the NPC that was just killed
   */
  function advanceBounty(npc) {
    S.missions.slice().forEach((m) => {
      if (m.type === 'bounty' && npc.bountyId === m.id) {
        const t = completeMission(m);
        if (enc) enc.result += ' ' + t;
        toast(t);
      }
    });
  }

  /**
   * Ensure each active bounty contract for this system has its target ship present.
   *
   * Called when a system is entered. For every bounty mission whose destination is L.sys and which
   * has no NPC with a matching bountyId, spawns a hostile pirate (tagged bounty=true, bountyId=m.id)
   * at a random cell and names it after the target.
   */
  function spawnMissionTargets() {
    S.missions.forEach((m) => {
      if (m.type !== 'bounty' || m.to.sys !== L.sys) return;
      if (L.npcs.some((n) => n.bountyId === m.id)) return;
      const n = addNpc('pirate', m.bounty.ship, randomCell(12), { bountyId: m.id });
      n.name = m.bounty.name + '’s ' + m.bounty.ship;
      n.hostile = true; n.bounty = true;
    });
  }

  /**
   * Drop an active contract by id, with a -4 standing penalty to its faction.
   *
   * UI action (data-act=abandon). Removes it from S.missions, logs, toasts, saves and re-renders.
   *
   * @param id - mission id (number or numeric string)
   */
  function abandonMission(id) {
    const m = S.missions.find((x) => x.id === +id);
    if (!m) return;
    S.missions = S.missions.filter((x) => x.id !== m.id);
    repChange(m.fac || 'independent', -4, 'abandoned a contract', true);
    addLog('Abandoned: ' + m.title + '.');
    toast('Contract abandoned.');
    save(); renderAll();
  }

  // ---------- Contract guidance and auto-navigation ----------

  /**
   * Auto-navigation state.
   *
   * navMissionId is the id of the contract the player chose to track (set by autoNav / the Track
   * button); activeMission falls back to the earliest-deadline contract when it matches nothing.
   * navPending is the id of a contract whose multi-jump route is currently being flown, so arrival
   * logic can resume guidance. Both are session-only and not saved.
   */
  let navMissionId = null, navPending = null;
  /**
   * Convert a grid offset into an 8-way compass word.
   *
   * @param dx - x offset in cells (east positive)
   * @param dy - y offset in cells (south positive, screen coordinates)
   * @returns one of 'east', 'south-east', 'south', ... 'north-east'
   */
  const dirName = (dx, dy) => { const a = Math.atan2(dy, dx) * 180 / Math.PI; return ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((Math.round(a / 45) % 8) + 8) % 8]; };

  /**
   * Return the contract currently being tracked, or null if there are none.
   *
   * Prefers the one selected via navMissionId; otherwise the contract with the earliest deadline.
   */
  function activeMission() {
    if (!S.missions.length) return null;
    return S.missions.find((m) => m.id === navMissionId) || S.missions.slice().sort((a, b) => a.deadline - b.deadline)[0];
  }

  /**
   * Locate a contract's target inside the current system.
   *
   * @param m - mission
   * @returns {x, y, kind:'obj', o} for a planet/object target, {x, y, kind:'npc', n} for a bounty
   * ship, or null when the target is in another system or not present yet
   */
  function missionSpot(m) {                          // where in THIS system the contract points
    if (!L || m.to.sys !== S.system) return null;
    if (m.to.planet || m.to.obj) { const o = L.objs.find((q) => q.n === (m.to.planet || m.to.obj)); return o ? { x: o.x, y: o.y, kind: 'obj', o } : null; }
    const n = L.npcs.find((q) => q.bountyId === m.id);
    return n ? { x: n.x, y: n.y, kind: 'npc', n } : null;
  }

  /**
   * Find the grid spot the player should steer toward for a contract.
   *
   * If the target is in this system returns missionSpot. Otherwise plots a route and returns the
   * jump point leading to the next system.
   *
   * @returns {x, y, kind:'jump', to, hops} for the next lane, a missionSpot result, or null when
   * there is no target or no route
   */
  function missionGuide(m) {                         // grid spot to steer toward: target, or the jump point leading there
    const sp = missionSpot(m);
    if (sp) return sp;
    if (m.to.sys === S.system) return null;
    const path = plotRoute(S.system, m.to.sys);
    if (!path || !path.length) return null;
    const j = L.jumps.find((q) => q.to === path[0]);
    return j ? { x: j.x, y: j.y, kind: 'jump', to: path[0], hops: path.length } : null;
  }

  /**
   * Build a one-line text hint (distance and compass direction) for a contract.
   *
   * Uses missionGuide and cheb distance from S.pos. Bounty targets inside SCAN_RANGE are described
   * as in sensor range, others as a faint signal.
   *
   * @returns plain text (callers escape it)
   */
  function missionHint(m) {
    const g = missionGuide(m);
    const verb = m.type === 'explore' ? 'Survey' : m.type === 'bounty' ? 'Hunt' : 'Deliver to';
    if (!g) return m.to.sys === S.system ? 'Target not visible yet: sweep the system.' : 'No known route to ' + m.to.sys + '.';
    if (g.kind === 'jump') return 'Head for ' + m.to.sys + ' (' + g.hops + ' jump' + (g.hops > 1 ? 's' : '') + '): next, the ' + g.to + ' lane, ' + cheb(g, S.pos) + ' cells ' + dirName(g.x - S.pos.x, g.y - S.pos.y) + '.';
    const d = cheb(g, S.pos);
    if (g.kind === 'npc') return d <= SCAN_RANGE ? 'Target in sensor range, ' + d + ' cells ' + dirName(g.x - S.pos.x, g.y - S.pos.y) + '.' : 'Faint signal ~' + d + ' cells ' + dirName(g.x - S.pos.x, g.y - S.pos.y) + '.';
    return verb + ' ' + (m.to.planet || m.to.obj) + ': ' + d + ' cells ' + dirName(g.x - S.pos.x, g.y - S.pos.y) + '.';
  }

  /**
   * Start auto-flying toward a contract, or toward the current target or selected system.
   *
   * UI action (data-act=autonav) and hotkey. Does nothing during an encounter, when dead or while a
   * modal is locked. With a contract: sets navMissionId; if the target is in another system plots
   * and starts a route (navPending remembers the contract); otherwise targets the object or bounty
   * NPC and flies there, performing 'use' on arrival for objects or pursuing the NPC once in scan
   * range. With no contract it flies to whatever getTarget() returns (landing or jumping on arrival)
   * or routes to the galaxy-map selection, else toasts guidance.
   *
   * @param m - mission to fly (optional; defaults to activeMission())
   */
  function autoNav(m) {
    if (enc || S.dead || modalLocked) return;
    if (!m) m = activeMission();
    if (!m) {                                         // no contract: head for whatever is targeted / selected on the galaxy map
      // no contract: fall back to the targeted object/jump or the selected map system
      const t = getTarget();
      if (t && t.kind === 'obj' && t.o.land) { stopAll(); flyTo(t.x, t.y, () => perform('use', t.o.id)); renderAll(); }
      else if (t && t.kind === 'jump') { stopAll(); flyTo(t.x, t.y, () => doJump(t.j.to)); renderAll(); }
      else if (t) { stopAll(); flyTo(t.x, t.y); renderAll(); }
      else if (selected && selected !== S.system) startRoute(selected);
      else toast('Nothing to navigate to: take a contract at a bar, target something, or pick a system on the galaxy map.');
      return;
    }
    // contract mode: remember it as tracked and cancel any current autopilot/route
    navMissionId = m.id;
    stopAll();
    // target is in another system: start a multi-jump route
    if (m.to.sys !== S.system) {
      if (!plotRoute(S.system, m.to.sys)) { toast('No known route to ' + m.to.sys + '.'); return; }
      navPending = m.id;
      startRoute(m.to.sys);
      if (!S.route.length) navPending = null;
      renderAll(); return;
    }
    // target is in this system: fly to the object, or chase the bounty ship
    const sp = missionSpot(m);
    if (!sp) { toast('Target not found yet: sweep the system (Skip turn) and watch the scanner.'); renderAll(); return; }
    if (S.docked && sp.kind === 'obj' && S.planet === sp.o.n) { toast('You are already here: use the panel.'); return; }
    if (sp.kind === 'obj') { tgt = { kind: 'obj', id: sp.o.id }; flyTo(sp.x, sp.y, () => perform('use', sp.o.id)); }
    else {
      tgt = { kind: 'npc', id: sp.n.id };
      if (cheb(sp.n, S.pos) <= SCAN_RANGE) pursueNpc(sp.n); else { toast('Tracking the bounty signal…'); flyTo(sp.x, sp.y); }
    }
    renderAll();
  }

  /**
   * Build one compact contract row (title, destination, hint, deadline, reward).
   *
   * Emits data-act=autonav and, when more than one contract is held, data-act=trackm. Highlights the
   * active contract.
   *
   * @param m - mission
   * @param full - currently unused
   */
  function missionRowHTML(m, full) {
    const left = m.deadline - S.day;
    return '<div class="mrow' + (m.id === (activeMission() || {}).id ? ' on' : '') + '"><div><b>⚑ ' + esc(m.title) + '</b> <span class="dim">→ ' + esc(m.to.planet || m.to.obj || m.to.sys) + (m.to.sys !== S.system || m.to.planet ? ', ' + esc(m.to.sys) : '') + '</span>' +
      '<div class="note">' + esc(missionHint(m)) + ' Due day ' + m.deadline + (left < 0 ? ' (LATE)' : ' (' + left + 'd)') + ' · ' + fmt(m.reward) + ' cr</div></div>' +
      '<div class="pill-row" style="margin:0">' + abtn('go', 'autonav', { id: m.id }, 'Auto-nav') + (S.missions.length > 1 ? abtn('', 'trackm', { id: m.id }, 'Track') : '') + '</div></div>';
  }

  /**
   * Update the objective bar and navigation buttons above the system grid.
   *
   * Shows the active contract with its hint and days left (data-tab=missions opens the Jobs panel;
   * data-act=nextm cycles contracts), and rebuilds #navctl with the Auto-nav and Skip turn
   * (data-act=wait) buttons. Buttons are disabled during an encounter. No-op if the elements or
   * state are missing.
   */
  function renderObjective() {
    const nb = $('#navctl'), ob = $('#objbar');
    if (!nb || !ob) return;
    const m = S && L ? activeMission() : null;
    ob.hidden = !m;
    if (m) {
      const st = missionState(m);
      ob.innerHTML = '<span class="oflag">⚑</span><span class="otxt" data-tab="missions" style="cursor:pointer"><b>' + esc(m.title) + '</b> · ' + esc(S.docked ? 'Docked. Take off to continue.' : missionHint(m)) + ' <span class="oleft ' + st.cls + '">' + (st.left < 0 ? 'LATE' : st.left + 'd left') + '</span></span>' + (S.missions.length > 1 ? abtn('sm ghost', 'nextm', {}, 'Next ▸') : '');
    }
    nb.innerHTML = abtn('go', 'autonav', m ? { id: m.id } : {}, '⚑ Auto-nav') + abtn('', 'wait', {}, '⏭ Skip turn');
    nb.querySelector('[data-act=wait]').title = 'Pass one turn (Space)';
    nb.querySelector('[data-act=autonav]').title = m ? 'Fly the active contract: ' + m.title : 'Fly to your target or the selected system';
    nb.querySelectorAll('button').forEach((b) => { b.disabled = !!enc; });
  }

  /**
   * True if the map object is the destination planet or survey target of any active contract in this
   * system.
   *
   * @param o - object from L.objs (matched by its name n)
   */
  const isMissionTarget = (o) => S.missions.some((m) => (m.to.sys === S.system) && ((m.to.planet && o.n === m.to.planet) || (m.to.obj && o.n === m.to.obj)));

  // ---------- Job feasibility indicator ----------

  /**
   * Estimate whether a contract can be completed in time from the current position.
   *
   * Plots the route, sums jump days plus the flying time inside each system (transitDays), counts fuel stops needed (1 day each, based on current fuel,
   * tank size and jump cost) and adds a delay allowance of about 0.4 days per jump for pirates,
   * patrols and breakdowns. Also checks free hold space.
   *
   * @param m - mission-like object with to.sys, deadline and optional hold
   * @param deadline - optional deadline override (day number)
   * @returns {cls:'ok'|'ok2'|'tight'|'late', head, line, hold, n, days, stops, slack} where cls is
   * the traffic-light class, head the headline, line the fuel/time detail, hold a warning if cargo
   * will not fit, n jumps, days flying time, stops refuel stops, slack spare days after the delay
   * allowance
   */
  function feasibility(m, deadline) {
    const dl = isNum(deadline) ? deadline : m.deadline, left = dl - S.day;
    const hold = m.hold && m.hold > cargoFree() ? 'Needs ' + m.hold + ' t of hold, you have ' + cargoFree() + ' free.' : '';
    const path = m.to.sys === S.system ? [] : plotRoute(S.system, m.to.sys);
    if (!path) return { cls: 'late', head: 'No route', line: 'There is no jump route to ' + m.to.sys + '.', hold };
    const jf = jumpFuel(), cap = fuelCap(), n = path.length;
    const days = path.reduce((t, s, i) => t + jumpDays(i ? path[i - 1] : S.system, s), 0) + transitDays(path, m.to);
    const need = n * jf, have = S.fuel;
    if (n && cap < jf) return { cls: 'late', head: 'Tank too small', line: 'Your tank (' + cap + ') cannot hold one jump (' + jf + ' fuel).', hold, n, days };
    const perTank = n ? Math.max(1, Math.floor(cap / jf)) : 1;
    const stops = !n || have >= need ? 0 : Math.ceil((n - Math.floor(have / jf)) / perTank);
    const buffer = n ? Math.ceil(n * 0.4) : 0;
    const base = days + stops, slackBare = left - base, slack = left - base - buffer;
    const fuelTxt = n ? need + ' fuel for ' + n + ' jump' + (n === 1 ? '' : 's') + ' (you carry ' + fmt(have) + ', tank ' + fmt(cap) + ')' : 'same system';
    const timeTxt = n ? '~' + days + ' d flying' + (stops ? ' + ' + stops + ' d refuelling' : '') + (buffer ? ' + ' + buffer + ' d delay allowance' : '') + ' of ' + Math.max(0, left) + ' d available' : Math.max(0, left) + ' d available';
    let cls, head;
    if (left < 0 || slackBare < 0) { cls = 'late'; head = 'Cannot make the deadline'; }
    else if (slack < 0) { cls = 'tight'; head = (stops ? 'Needs ' + stops + ' fuel stop' + (stops === 1 ? '' : 's') + ' · ' : '') + 'at risk from delays'; }
    else if (stops) { cls = 'ok2'; head = 'Reachable with ' + stops + ' fuel stop' + (stops === 1 ? '' : 's') + ' · ' + slack + ' d to spare'; }
    else { cls = 'ok'; head = n ? 'Reachable without refuelling · ' + slack + ' d to spare' : 'In this system · ' + slack + ' d to spare'; }
    return { cls, head, line: fuelTxt + ' · ' + timeTxt, hold, n, days, stops, slack };
  }

  /**
   * Render the feasibility() result as a coloured box (class f-ok, f-ok2, f-tight or f-late) with
   * headline, detail line and hold warning.
   *
   * @param m - mission-like object
   * @param deadline - optional deadline override
   */
  function feasHTML(m, deadline) {
    const f = feasibility(m, deadline);
    return '<div class="feas f-' + f.cls + '"><b>' + (f.cls === 'ok' || f.cls === 'ok2' ? '✔ ' : f.cls === 'tight' ? '⚠ ' : '✖ ') + esc(f.head) + '</b><span>' + esc(f.line) + '</span>' + (f.hold ? '<span class="bad">' + esc(f.hold) + '</span>' : '') + '</div>';
  }

  // ---------- Contracts tracker (the Jobs panel) ----------

  /**
   * Estimate travel to a contract's destination system.
   *
   * @returns {jumps, days} (zero when in this system) or null when there is no known route
   */
  function missionEta(m) {
    if (m.to.sys === S.system) return { jumps: 0, days: transitDays([], m.to) };
    const path = plotRoute(S.system, m.to.sys); if (!path) return null;
    return { jumps: path.length, days: path.reduce((t, n, i) => t + jumpDays(i ? path[i - 1] : S.system, n), 0) + transitDays(path, m.to) };
  }

  /**
   * Classify a contract's schedule health.
   *
   * @returns {cls, txt, left, eta, slack} where cls is 'late' (overdue or unreachable in time),
   * 'tight' (2 days of slack or less) or 'ok'; left is days to the deadline (negative when overdue);
   * slack is left minus travel days
   */
  function missionState(m) {
    const left = m.deadline - S.day, eta = missionEta(m), slack = eta ? left - eta.days : left;
    if (left < 0) return { cls: 'late', txt: 'OVERDUE: half pay', left, eta, slack };
    if (eta && slack < 0) return { cls: 'late', txt: 'Cannot make it in time', left, eta, slack };
    if (slack <= 2) return { cls: 'tight', txt: 'Tight schedule', left, eta, slack };
    return { cls: 'ok', txt: 'On schedule', left, eta, slack };
  }

  /**
   * Build the full card for one contract in the Jobs panel.
   *
   * Shows type tag, title, patron, status, destination and ETA, a time bar, schedule state, a
   * feasibility box (skipped for bounties and overdue contracts) and the hint. Emits data-act values
   * autonav, trackm, route (plot route to m.to.sys, disabled when already there) and abandon.
   *
   * @param m - mission
   */
  function missionCardHTML(m) {
    const st = missionState(m), act = activeMission(), on = act && act.id === m.id;
    const where = m.to.planet ? m.to.planet + ' (' + m.to.sys + ')' : m.to.obj ? m.to.obj + ' (' + m.to.sys + ')' : m.to.sys;
    const total = Math.max(3, m.deadline - (isNum(m.day0) ? m.day0 : m.deadline - 14)), pct = clamp(100 * st.left / total, 0, 100);
    const status = m.type === 'cargo' ? 'Cargo aboard (' + m.hold + ' t)' : m.type === 'ferry' ? 'Passengers aboard (' + m.hold + ')' : m.type === 'bounty' ? 'Target: ' + (m.bounty ? m.bounty.name : 'unknown') : m.type === 'explore' ? 'Survey needed' : 'In progress';
    return '<div class="mcard st-' + st.cls + (on ? ' on' : '') + '"><div class="mchead"><span class="mtag m-' + m.type + '">' + MTYPE[m.type] + '</span><b>' + esc(m.title) + '</b>' + (on ? '<span class="trk">TRACKING</span>' : '') + '<span class="mpay amber">' + cr(m.reward) + '</span></div>' +
      '<div class="msub2">For ' + esc(m.giver || 'a patron') + ' · ' + esc(status) + '</div>' +
      '<div class="mgo"><b>→ ' + esc(where) + '</b>' + (m.to.sys === S.system ? ' <span class="dim">(this system)</span>' : st.eta ? ' <span class="dim">' + st.eta.jumps + ' jump' + (st.eta.jumps === 1 ? '' : 's') + ', about ' + st.eta.days + ' days</span>' : ' <span class="bad">no known route</span>') + '</div>' +
      '<div class="mtime"><span class="mbar"><i style="width:' + pct + '%"></i></span><b>' + (st.left < 0 ? Math.abs(st.left) + 'd late' : st.left + 'd left') + '</b></div>' +
      '<div class="mst">' + st.txt + ' · due day ' + m.deadline + '</div>' + (m.type === 'bounty' || m.deadline < S.day ? '' : feasHTML(Object.assign({}, m, { hold: 0 }))) +
      '<div class="note">' + esc(missionHint(m)) + '</div>' +
      '<div class="actions" style="margin:6px 0 0">' + abtn('go', 'autonav', { id: m.id }, '⚑ Auto-nav') + (on ? '' : abtn('', 'trackm', { id: m.id }, 'Track this')) +
      abtn('', 'route', { sys: m.to.sys }, 'Plot route', m.to.sys === S.system) + abtn('danger', 'abandon', { id: m.id }, 'Abandon') + '</div></div>';
  }

  /**
   * Build the Jobs (contracts) panel: summary box, one card per contract sorted by deadline, and a
   * pointer to open job offers in Messages (data-tab=comms).
   */
  function missionsHTML() {
    const ms = S.missions.slice().sort((a, b) => a.deadline - b.deadline);
    const tot = ms.reduce((t, m) => t + m.reward, 0), late = ms.filter((m) => missionState(m).cls === 'late').length;
    let h = '<div class="box"><b>Contracts</b> <span class="dim">' + ms.length + ' / ' + MAX_MISSIONS + ' active</span>' +
      (ms.length ? '<div class="note">Total payout <span class="amber">' + cr(tot) + '</span> · next due day ' + ms[0].deadline + (late ? ' · <span class="bad">' + late + ' in trouble</span>' : '') + '</div>' : '<div class="note">No active contracts. Talk to patrons at a spaceport bar, or check Messages for offers.</div>') + '</div>';
    ms.forEach((m) => { h += missionCardHTML(m); });
    const open = (S.msgs || []).filter((m) => m.state === 'open' && m.offer && m.offer.type === 'mission');
    if (open.length) h += '<div class="box"><b>' + open.length + ' job offer' + (open.length > 1 ? 's' : '') + ' waiting in Messages</b><div class="actions" style="margin:6px 0 0"><button class="btn sm go" data-tab="comms">Open Messages</button></div></div>';
    return h;
  }

  /**
   * Build the status-bar chip showing the number of contracts and days left on the most urgent one
   * (clicking opens the missions tab). Returns an empty string if there are no contracts.
   */
  function trackerChip() {
    if (!S.missions.length) return '';
    const ms = S.missions.slice().sort((a, b) => a.deadline - b.deadline), n = ms[0], st = missionState(n);
    const c = st.cls === 'late' ? 'bad' : st.cls === 'tight' ? 'amber' : 'good';
    return '<div class="chip trk" data-tab="missions" title="Open contracts"><span class="k">Contracts</span><span class="v">' + ms.length + '/' + MAX_MISSIONS + ' <span class="' + c + '">' + (st.left < 0 ? 'late' : st.left + 'd') + '</span></span></div>';
  }

  /**
   * Return 'red' if any contract is late, 'amber' if any is tight, otherwise ''. Used to tint the
   * contracts tab/indicator.
   */
  const missionAlert = () => { let r = ''; (S.missions || []).forEach((m) => { const c = missionState(m).cls; if (c === 'late') r = 'red'; else if (c === 'tight' && r !== 'red') r = 'amber'; }); return r; };

  /**
   * Expose internal functions and state on window.__vtDebug for the automated tests.
   *
   * Returns a bag of closures (including getters for S, L and enc). Not used by the game itself.
   */
  window.__vtDebug = () => ({ TUT, coachTick, tutStart, drawMap, setAnimLevel, vis, gfx, trails, flyTo, doJump, drawGrid, barPatrons, offerFor, autoNav, transitTicks, transitDays, plotRoute, buy, sell, blackMarket, uwBoard, uwAccept, uwHTML, heistAct, startHeist, uwDockCheck, uwUnits, contraband, customsCheck, checkDeliveries, rewardsFor, claimReward, standingHTML, tierOf, variantsOf, PART, enhance, talkPirate, sellAllCargo, scanGo, barRecruits, jettison, prizeStow, prizeSwapShortfall, makePrize, prizeHTML, holdHTML, feasibility, outfitterHTML, dealersHTML, buyPartTo, cellScreen: (x, y) => { const c = gview.cell, cw = camWorld(), r = gc.getBoundingClientRect(); return { x: r.left + GW / 2 + (x - cw.x) * c, y: r.top + GH / 2 + (y - cw.y) * c }; }, land, hullMax, ruin, defeat, makeSlots, btDisable, isDisabled, moraleDay, moraleTarget, moraleFactors, feast, issueSpice, bonusPay, checkMutiny, mutinyEnd, addMsg, msgDay, msgAct, msgMission, crewPetition, missionsHTML, shipOverviewHTML, msgsHTML, cleanMsgs, missionState, S, L, get enc() { return enc; }, addNpc, spawnNpcs, enterSystem, isLawful, sectorDepth, deckHit, deckLayout, ensureDeck, startBrawl, startEncounter, advance, newCrew, powerCap, powerDraw, groupEff, hireCrew, barRecruits, payWages, crewCap, sysSt, renderAll, selectRoom: (id) => { deckSel = id; renderPanel(); }, brawlAct, deckRepairCost, doRepair, assignPost, craft, grantMats, useItem, useDrug, buyDrug, sellDrug, customsCheck, customsAct, runIncident, incidentOutcome, makeIncident, frontAt, frontDays, frontResolve, frontKill, genFronts, worldInit, autoManage, minCrew, manning, hireHands, wearDays, frontOffer, supplyFront, breakDown, buyGear, sanitizeSave, gearHTML, toggleAuto, drugBuy, contraband, applyPreset, priceAt, victory, makePirateEnc, brawlEnd, sellSlave, startBrawl, mkFoes, craftChance, craftFail, hailNpc2, persona, makeShipDeal, makePrize, prizeAct, slaveDays, slaveBreak, pickpocket, stealShip, stealChance, swapToShip, brawlRecent, startExpedition, xGo, xSearch, xUnlock, xBack, xFinish, genExpedition, stashBury, stashDig, stashSettle, passTime, addExtraWrecks, buyMul, sellMul, jumpDays, jumpFuel, cargoCap, SYS, SHIPS, COM_NAMES, REFUEL_PRICE, dist });   // for tests

  /**
   * Redraw everything: stats, selection, action bar, side panel, banner, objective bar, galaxy map,
   * system grid and background mood.
   */
  function renderAll() {
    renderStats(); renderSel(); renderActs(); renderPanel(); renderBanner(); renderObjective(); drawMap(); requestGridDraw(); updateMood();
  }

  /**
   * Switch between the system grid view and the galaxy map view according to mainView.
   *
   * Shows or hides the relevant containers, updates the segmented buttons' aria-selected state,
   * resizes the canvases and re-renders.
   */
  function applyView() {
    const sys = mainView === 'system';
    $('#gridwrap').hidden = !sys; $('#acts').hidden = !sys;
    $('#galwrap').hidden = sys; $('#sel').hidden = sys;
    document.querySelectorAll('.segbtn').forEach((b) => b.setAttribute('aria-selected', b.dataset.view === mainView ? 'true' : 'false'));
    gResize(); resize(); renderAll();
  }

  /**
   * Build the Market panel for the docked planet.
   *
   * Lists the commodities this system trades with price, a cheap/dear flag (price vs the galaxy
   * average avgBase: below 85% is cheap, above 115% is dear), amount held and profit per tonne
   * against the average paid. Emits data-act=buy (data-n 1, 10 or max), sell (1 or all),
   * sellallcargo, refuel and repair.
   */
  function marketHTML() {
    let h = portHeader() + frontPortHTML();
    h += '<table class="mk"><thead><tr><th>Commodity</th><th class="num">Price</th><th class="num">Hold</th><th>Trade</th></tr></thead><tbody>';
    // one table row per tradable commodity
    COM_NAMES.forEach((c) => {
      if (!SYS[S.system].trade[c]) return;
      const p = price(c), held = S.cargo[c] || 0;
      const r = p / avgBase[c];
      const flag = r < 0.85 ? '<span class="tag-cheap">cheap</span>' : r > 1.15 ? '<span class="tag-dear">dear</span>' : '';
      const avg = held ? (S.paid[c] || 0) / held : 0;
      const diff = held ? p - avg : 0;
      h += '<tr><td><span class="cname">' + esc(c) + '</span>' + flag +
        (COMS[c].desc ? '<span class="cdesc">' + esc(COMS[c].desc.slice(0, 110)) + (COMS[c].desc.length > 110 ? '…' : '') + '</span>' : '') + '</td>' +
        '<td class="num" data-l="Price">' + fmt(p) + '</td>' +
        '<td class="num" data-l="Hold">' + (held ? held + ' t<br><span class="' + (diff >= 0 ? 'good' : 'bad') + '" style="font-size:11px">' + (diff >= 0 ? '+' : '') + fmt(diff) + '/t</span>' : '<span class="dim">—</span>') + '</td>' +
        '<td><div class="qty">' +
        '<button class="btn" data-act="buy" data-com="' + esc(c) + '" data-n="1">Buy 1</button>' +
        '<button class="btn" data-act="buy" data-com="' + esc(c) + '" data-n="10">Buy 10</button>' +
        '<button class="btn" data-act="buy" data-com="' + esc(c) + '" data-n="max">Max</button>' +
        '<button class="btn danger" data-act="sell" data-com="' + esc(c) + '" data-n="1"' + (held ? '' : ' disabled') + '>Sell 1</button>' +
        '<button class="btn danger" data-act="sell" data-com="' + esc(c) + '" data-n="all"' + (held ? '' : ' disabled') + '>All</button>' +
        '</div></td></tr>';
    });
    // bulk-sell button with the total sale value
    h += '</tbody></table>';
    { const sellable = COM_NAMES.filter((c) => S.cargo[c] && SYS[S.system].trade[c]);
      const tot = sellable.reduce((t, c) => t + sellValue(c, S.cargo[c]), 0);
      h += '<div class="sep"></div><div class="pill-row"><button class="btn danger" data-act="sellallcargo"' + (sellable.length ? '' : ' disabled') + '>Sell all cargo' + (sellable.length ? ' (' + cr(tot) + ')' : '') + '</button></div>'; }
    // refuel and repair buttons (disabled when not needed)
    h += '<div class="sep"></div><div class="pill-row">' +
      '<button class="btn" data-act="refuel"' + (S.fuel >= fuelCap() ? ' disabled' : '') + '>Refuel (' + REFUEL_PRICE + ' cr/unit' +
      (S.fuel < fuelCap() ? ', ' + fmt((fuelCap() - S.fuel) * REFUEL_PRICE) + ' cr to fill' : '') + ')</button>' +
      '<button class="btn" data-act="repair"' + (repairCost() <= 0 ? ' disabled' : '') + '>Repair hull &amp; systems' + (repairCost() > 0 ? ' (' + fmt(repairCost()) + ' cr)' : '') + '</button></div>';
    h += '<p class="note">Prices drift with the days and shift when you trade. “cheap” and “dear” compare against the galaxy average for that good.</p>';
    return h;
  }

  /**
   * Build the planet description panel (port header, image, name, attribute chips,
   * shipyard/outfitter indicators and description) for S.planet.
   */
  function planetHTML() {
    const p = PLN[S.planet];
    let h = portHeader();
    if (p.img) h += '<img class="planetimg" src="' + esc(p.img) + '" alt="Landscape of ' + esc(S.planet) + '">';
    h += '<h2>' + esc(S.planet) + '</h2>';
    h += '<div class="chips">' + p.attrs.map((a) => '<span class="pchip">' + esc(a) + '</span>').join('') +
      '<span class="pchip ' + (p.ships.length ? 'on' : '') + '">shipyard</span>' +
      '<span class="pchip ' + (p.outfits.length ? 'on' : '') + '">outfitter</span></div>';
    h += '<p>' + esc(p.desc || 'A quiet port.') + '</p>';
    return h;
  }

  /**
   * Build the row of stat spans (shields, hull, cargo, fuel, weapons, crew) for a ship definition.
   *
   * @param s - ship record from SHIPS
   */
  function statLine(s) {
    return '<span>Shields ' + fmt(s.shields) + '</span><span>Hull ' + fmt(s.hull) + '</span><span>Cargo ' + s.cargo + ' t</span>' +
      '<span>Fuel ' + s.fuel + '</span><span>Weapons ' + s.weapon + '</span><span>Crew ' + (s.crew || 1) + '</span>';
  }

  /**
   * Find the closest planets that have a shipyard or outfitter.
   *
   * @param kind - 'ships' or 'outfits'
   * @returns up to 5 entries [planetName, systemName, jumpDistance] sorted by distance from the
   * current system
   */
  function nearestWith(kind) {
    const out = [];
    Object.entries(PLN).forEach(([n, p]) => {
      if ((kind === 'ships' && p.ships.length) || (kind === 'outfits' && p.outfits.length)) out.push([n, p.system, dist(S.system, p.system)]);
    });
    out.sort((a, b) => a[2] - b[2]);
    return out.slice(0, 5);
  }

  /**
   * Build the Shipyard panel.
   *
   * Shows the current ship with trade-in value, then the ships on sale here sorted by price, with
   * the net cost after trade-in. Ships with too little fuel capacity for one jump are hidden;
   * faction variant ships are added when the local faction has them, and are locked until the
   * required standing is reached. Emits data-act=buyship. Falls back to the nearest shipyards if
   * there is none here, and appends the stolen-ship section.
   */
  function shipyardHTML() {
    const p = PLN[S.planet];
    let h = portHeader();
    // current ship and its trade-in value
    const cur = ship();
    h += '<div class="box"><b>Your ship: ' + esc(S.ship) + '</b> <span class="dim">(' + esc(cur.cat) + ')</span>' +
      '<div class="stats2 mono" style="display:flex;flex-wrap:wrap;gap:2px 10px;font-size:11px;margin-top:4px">' + statLine(cur) + '</div>' +
      '<div class="note" style="margin-top:4px">Trade-in value: <span class="amber">' + cr(shipValue(S.ship, hullFrac())) + '</span> (lower if the hull is damaged)</div></div>';
    // build the list for sale, including local faction variants
    const list = p.ships.filter((n) => SHIPS[n].fuel >= FUEL_PER_JUMP);
    if (list.length && localFac()) variantsOf(localFac()).forEach((n) => { if (!SHIPS[n].reward && SHIPS[n].fuel >= FUEL_PER_JUMP && !list.includes(n)) list.push(n); });
    if (!list.length) {
      h += '<p>No shipyard on ' + esc(S.planet) + '.</p>';
      const near = nearestWith('ships');
      if (near.length) h += '<p class="note">Nearest shipyards: ' + near.map(([n, sys]) => esc(n) + ' (' + esc(sys) + ')').join(', ') + '.</p>';
      return h;
    }
    // one card per ship, cheapest first
    list.sort((a, b) => SHIPS[a].cost - SHIPS[b].cost);
    list.forEach((n) => {
      const s = SHIPS[n];
      const net = s.cost - shipValue(S.ship, hullFrac());
      const isCur = n === S.ship, lockV = s.variant && rep(s.fac) < s.minRep;
      h += '<div class="item">' +
        (s.img ? '<img src="' + esc(s.img) + '" alt="' + esc(n) + '">' : '<div class="noimg">no img</div>') +
        '<div><div class="name">' + esc(n) + ' <span class="sub">' + esc(s.cat) + '</span>' + (s.variant ? ' <span class="fchip" style="--c:' + FAC[s.fac].color + '">' + esc(FAC[s.fac].name) + '</span>' : '') + '</div>' +
        '<div class="stats2">' + statLine(s) + '</div>' + (lockV ? '<div class="sub bad">Needs standing ' + s.minRep + ' with the ' + esc(FAC[s.fac].name) + ' (you have ' + Math.round(rep(s.fac)) + ')</div>' : '') +
        (s.desc ? '<div class="note" style="margin-top:3px">' + esc(s.desc.slice(0, 170)) + (s.desc.length > 170 ? '…' : '') + '</div>' : '') + '</div>' +
        '<div class="buy"><div class="price">' + cr(s.cost) + '</div>' +
        '<div class="sub">net ' + (net >= 0 ? cr(net) : '+' + cr(-net)) + '</div>' +
        '<button class="btn go" data-act="buyship" data-name="' + esc(n) + '"' + (isCur || net > S.credits || lockV ? ' disabled' : '') + '>' + (isCur ? 'Owned' : lockV ? 'Locked' : 'Buy') + '</button></div></div>';
    });
    // optional ship-theft options
    h += stealShipHTML();
    return h;
  }

  // ---------- Standing: faction tiers, rewards and agent jobs ----------

  /**
   * Return the faction reward tier (0 up to the number of tiers) reached for a standing value.
   *
   * @param r - standing, -100 to 100
   */
  const tierOf = (r) => C.FAC_TIERS.filter((t) => r >= t.at).length;
  /**
   * True if the reward for faction f at tier i has already been claimed (S.claims['f:i']).
   *
   * @param f - faction id
   * @param i - tier number, 1-based
   */
  const claimed = (f, i) => !!(S.claims && S.claims[f + ':' + i]);
  /**
   * List the names of faction-variant ships belonging to a faction (both purchasable and reward
   * flagships).
   *
   * @param f - faction id
   */
  const variantsOf = (f) => Object.keys(SHIPS).filter((n) => SHIPS[n].variant && SHIPS[n].fac === f);

  /**
   * Describe the rewards at each standing tier for a faction.
   *
   * Every tier gives a credit stipend. Tier 1 adds agent jobs and the first variant ship, tier 2 the
   * second variant, tier 3 the faction's unique weapon, tier 4 the gifted flagship.
   *
   * @param f - faction id
   * @returns array of {i, tier, lines:[{txt, k}], flag} where k is the line kind (cr, jobs, ship,
   * weapon, flag) and flag the flagship name at tier 4 or null
   */
  function rewardsFor(f) {
    const vs = variantsOf(f), buy = vs.filter((n) => !SHIPS[n].reward), flag = vs.find((n) => SHIPS[n].reward), w = C.FAC_WEAPONS[f];
    return C.FAC_TIERS.map((t, k) => {
      const i = k + 1, lines = [];
      lines.push({ txt: cr(t.cr) + ' stipend', k: 'cr' });
      if (i === 1) { lines.push({ txt: 'Faction agent at ' + FAC[f].name + ' bars offers special, high-paying contracts', k: 'jobs' }); if (buy[0]) lines.push({ txt: 'Can buy the ' + buy[0] + ' at ' + FAC[f].name + ' shipyards', k: 'ship' }); }
      if (i === 2) { if (buy[1]) lines.push({ txt: 'Can buy the ' + buy[1] + ' at ' + FAC[f].name + ' shipyards', k: 'ship' }); }
      if (i === 3 && w) lines.push({ txt: 'Unique weapon: ' + w[1] + ' (dmg ' + w[2] + ')', k: 'weapon' });
      if (i === 4 && flag) lines.push({ txt: 'Gift of the flagship ' + flag + ' (your current ship is traded in)', k: 'flag' });
      return { i, tier: t, lines, flag: i === 4 ? flag : null };
    });
  }

  /**
   * Count unclaimed rewards the player has already earned across all factions (shown as a badge).
   */
  const claimable = () => { let n = 0; C.FACTIONS.forEach((f) => { const t = tierOf(rep(f.id)); for (let i = 1; i <= t; i++) if (!claimed(f.id, i)) n++; }); return n; };

  /**
   * Claim a faction standing reward.
   *
   * UI action (data-act=claim). Ignores the call if the tier is not reached or already claimed. For
   * a flagship, refuses with a toast if the current cargo will not fit. Marks S.claims, pays the
   * stipend, adds the faction weapon to S.stock at tier 3 (stock capped at 80), or swaps to the
   * flagship via buyShip at tier 4. Logs, saves and re-renders.
   *
   * @param f - faction id
   * @param i - tier number, 1-based (number or string)
   */
  function claimReward(f, i) {
    i = +i; const T = C.FAC_TIERS[i - 1]; if (!T || rep(f) < T.at || claimed(f, i)) return;
    const r = rewardsFor(f)[i - 1];
    if (r.flag && !canTakeHull(r.flag)) return toast('Your cargo will not fit in the ' + r.flag + '. Jettison some first.');
    S.claims = S.claims || {}; S.claims[f + ':' + i] = 1;
    S.credits += T.cr;
    const w = C.FAC_WEAPONS[f];
    if (i === 3 && w && S.stock.length < 80) S.stock.push(w[0]);
    if (r.flag) buyShip(r.flag, true);
    addLog(FAC[f].name + ' reward claimed: ' + T.name + '.'); sfx('good'); toast(FAC[f].name + ': ' + T.name + ' reward claimed.');
    save(); renderAll();
  }

  /**
   * Build the Standing panel: how standing works, then each faction sorted by standing.
   *
   * Per faction: name, tier, standing bar (-100 to 100, centre at 0 with tier markers), allies and
   * foes, next tier, and each tier's reward with its Claimed/Locked state. Emits data-act=claim with
   * data-f and data-i.
   */
  function standingHTML() {
    let h = '<div class="box"><b>Standing</b><div class="note">Do contracts, trade and fight for a faction to raise its standing. Each tier unlocks rewards you claim here: money, special ships, a unique weapon and finally a flagship. Agents at that faction’s bars hand out special contracts. Attacking their ships and breaking the law lowers standing, and helping their enemies can do the same.</div>';
    h += '<div class="note">Tiers: ' + C.FAC_TIERS.map((t) => t.name + ' ' + t.at).join(' · ') + '</div>';
    const n = claimable(); if (n) h += '<div class="note"><span class="amber">' + n + ' reward' + (n > 1 ? 's' : '') + ' ready to claim.</span></div>';
    h += '</div>';
    const facs = C.FACTIONS.slice().sort((a, b) => rep(b.id) - rep(a.id));
    facs.forEach((f) => {
      const r = Math.round(rep(f.id)), pct = (r + 100) / 2, t = tierOf(r), rw = rewardsFor(f.id);
      const nextT = C.FAC_TIERS[t];
      const allies = C.FACTIONS.filter((g) => g.id !== f.id && relOf(f.id, g.id) > 0).map((g) => g.name);
      const foes = C.FACTIONS.filter((g) => g.id !== f.id && relOf(f.id, g.id) < 0).map((g) => g.name);
      const here = localFac() === f.id;
      h += '<div class="fac"><div class="fhead"><b style="color:' + f.color + '">' + esc(f.name) + '</b>' + (here ? ' <span class="pchip on">here</span>' : '') +
        '<span class="ftier" style="color:' + repColor(r) + '">' + (t ? C.FAC_TIERS[t - 1].name : repTier(r)) + ' · ' + (r > 0 ? '+' : '') + r + '</span></div>' +
        '<div class="fbar"><i style="left:' + Math.min(pct, 50) + '%;width:' + Math.abs(pct - 50) + '%;background:' + repColor(r) + '"></i><u></u>' + C.FAC_TIERS.map((x) => '<s style="left:' + ((x.at + 100) / 2) + '%"></s>').join('') + '</div>' +
        '<div class="sub">' + esc(f.gov) + '. ' + esc(f.desc) + '</div>' +
        (allies.length || foes.length ? '<div class="sub dim">' + (allies.length ? 'Friendly with ' + esc(allies.join(', ')) + '. ' : '') + (foes.length ? 'Hostile to ' + esc(foes.join(', ')) + '.' : '') + '</div>' : '') +
        (nextT ? '<div class="sub">Next tier: <b>' + nextT.name + '</b> at ' + nextT.at + ' (' + Math.max(0, nextT.at - r) + ' to go)</div>' : '<div class="sub good">Top tier reached.</div>');
      rw.forEach((x) => {
        const ok = r >= x.tier.at, got = claimed(f.id, x.i);
        h += '<div class="rwd' + (got ? ' got' : ok ? ' ready' : '') + '"><div class="rt"><b>' + x.tier.name + '</b> <span class="dim">' + x.tier.at + '+</span></div><div class="rl">' + x.lines.map((l) => '<div>' + (l.k === 'weapon' ? '⚔ ' : l.k === 'ship' || l.k === 'flag' ? '🚀 ' : l.k === 'paint' ? '🎨 ' : l.k === 'jobs' ? '⚑ ' : '◈ ') + esc(l.txt) + '</div>').join('') + '</div>' +
          '<div class="rb">' + (got ? '<span class="good">Claimed</span>' : ok ? abtn('sm go', 'claim', { f: f.id, i: x.i }, 'Claim') : '<span class="dim">Locked</span>') + '</div></div>';
      });
      h += '</div>';
    });
    return h;
  }

  // ---------- Underworld: fixer jobs, heat, heists and customs ----------

  /**
   * Underworld rank titles as [minimum Marauder (pirate) standing, title], in ascending order. Read
   * by uwRank.
   */
  const UW_RANKS = [[-100, 'Unknown'], [0, 'Hanger-on'], [10, 'Runner'], [25, 'Smuggler'], [45, 'Trusted hand'], [65, 'Made'], [85, 'Kingpin']];
  /**
   * Return the underworld rank title for the player's current standing with the pirate faction.
   */
  const uwRank = () => { const r = rep('pirate'); let n = UW_RANKS[0][1]; UW_RANKS.forEach((x) => { if (r >= x[0]) n = x[1]; }); return n; };
  /**
   * Return the player's underworld heat (0 to 10, S.uw.heat), or 0 if unset. Higher heat makes
   * customs checks and inspections more likely.
   */
  const uwHeat = () => (S.uw && S.uw.heat) || 0;
  /**
   * Total tonnes of smuggled goods currently carried for underworld cargo contracts (sum of uwUnits
   * over such missions).
   */
  const uwUnits = () => (S.missions || []).reduce((t, m) => t + (m.uw && m.type === 'cargo' ? m.uwUnits || 0 : 0), 0);
  /**
   * Return a multiplier applied to customs-check chance based on outlaw standing: 1 normally, 0.8 at
   * standing 25 or more, 0.65 at 45 or more.
   */
  const uwProtect = () => (rep('pirate') >= 45 ? 0.65 : rep('pirate') >= 25 ? 0.8 : 1);

  /**
   * Generate the fixer's current job list for the docked planet.
   *
   * Returns [] unless the planet has a black market. The list is deterministic: seeded by planet and
   * a 4-day time bucket, so it stays stable for four days. Always offers two smuggle jobs and a dead
   * drop, plus a heist at pirate standing 15 and a big run at 35. Destinations are chosen from
   * systems 1 to 5 jumps away. Jobs already accepted (S.uw.taken) are omitted. Reward scales with
   * tonnage and route distance, and is higher for lawful destinations.
   *
   * @returns array of jobs {kind, title, hold, uwUnits, reward, deadline, to:{sys,planet}, rep,
   * heat, desc, key, rd, i}, where rep is the pirate standing gained and heat the heat added on
   * success
   */
  function uwBoard() {
    if (!blackMarket()) return [];
    // seed changes every 4 days; the pool is every reachable system with planets
    const bucket = Math.floor(S.day / 4), seed = S.planet + '|uw|' + bucket, r = rep('pirate');
    const reach = jumpsFrom(S.system, 5), pool = Object.keys(reach).filter((k) => reach[k] >= 1 && SYS[k].planets.length).sort();
    if (!pool.length) return [];
    // higher outlaw standing unlocks heists and big runs
    const kinds = ['smuggle', 'smuggle', 'drop'];
    if (r >= 15) kinds.push('heist');
    if (r >= 35) kinds.push('bigrun');
    const jobs = [];
    // build one job per slot, skipping those already taken
    kinds.forEach((kind, i) => {
      const sd = seed + '|' + i + kind, key = sd;
      if (S.uw.taken[key]) return;
      const to = seededPick(pool, sd, 'to'), planet = seededPick(SYS[to].planets, sd, 'pl'), rd = routeDistance(S.system, to);
      const dl = (lo, hi) => S.day + Math.ceil(rd.days * (lo + (hi - lo) * Math.pow(seeded(sd, 'f'), 0.8))) + 2;
      const lawful = isLawful(to);
      let j;
      // smuggling jobs: tonnage-based reward
      if (kind === 'smuggle' || kind === 'bigrun') {
        const big = kind === 'bigrun', tons = big ? 20 + Math.floor(seeded(sd, 't') * 20) : 4 + Math.floor(seeded(sd, 't') * 12);
        const reward = Math.round((tons * (big ? 330 : 250) + rd.d * tons * 0.7 + 1600 * rd.j) * (lawful ? 1.2 : 0.7));
        j = { kind, title: (big ? 'Big run: ' : 'Smuggle: ') + tons + ' t of ' + uwNm(sd, ['sealed crates', 'unmarked cases', 'stripped components', 'grey-market stock', 'banned goods']), hold: tons, uwUnits: tons, reward, deadline: dl(0.8, 2.0), to: { sys: to, planet }, rep: big ? 9 : 5, heat: big ? 2 : 1,
          desc: 'Take ' + tons + ' t to ' + planet + ' (' + to + '), ' + rd.j + ' jump' + (rd.j > 1 ? 's' : '') + '. ' + (lawful ? 'Lawful space: expect customs.' : 'Lawless space: no customs, but rivals.') };
      // dead drop: one small package, fast and light
      } else if (kind === 'drop') {
        const reward = Math.round((900 + rd.d * 6 + 1200 * rd.j) * (lawful ? 1 : 0.7));
        j = { kind, title: 'Dead drop: sealed package', hold: 1, uwUnits: 1, reward, deadline: dl(0.7, 1.5), to: { sys: to, planet }, rep: 4, heat: 0.5,
          desc: 'One small package for ' + planet + ' (' + to + '). Fast and light, hard to find on a scan.' };
      } else {
        const reward = Math.round(3500 + rd.d * 10 + 2200 * rd.j + seeded(sd, 'rw') * 3000);
        j = { kind, title: 'Heist: ' + uwNm(sd, ['customs warehouse', 'bonded vault', 'courier depot', 'trade-guild safe', 'impound lot']), hold: 0, uwUnits: 0, reward, deadline: dl(0.9, 1.9), to: { sys: to, planet }, rep: 10, heat: 2,
          desc: 'Case and hit a target on ' + planet + ' (' + to + '). You choose how to get in. A botched job means the law.' };
      }
      // stamp the key (used in S.uw.taken), route data and slot index
      j.key = key; j.rd = rd; j.i = i; jobs.push(j);
    });
    return jobs;
  }

  /**
   * Pick a deterministic flavour name from an array using a seed string.
   *
   * @param sd - seed
   * @param arr - candidate strings
   */
  const uwNm = (sd, arr) => seededPick(arr, sd, 'nm');

  /**
   * Accept the underworld job in a board slot.
   *
   * UI action (data-act=uwaccept). Requires being docked at a black market; refuses if heat is 8 or
   * more, the contract limit (MAX_MISSIONS) is reached, or the hold is too small. Adds a mission
   * (type 'heist' or 'cargo', flagged uw, fac 'pirate') to S.missions, records the job key in
   * S.uw.taken (entries older than 24 days are pruned), then saves and re-renders.
   *
   * @param i - slot index from uwBoard (number or string)
   */
  function uwAccept(i) {
    if (!S.docked || !blackMarket()) return;
    const j = uwBoard().find((x) => x.i === +i); if (!j) return;
    if (uwHeat() >= 8) return toast('The fixer will not touch you while you are this hot. Lay low for a few days.');
    if (S.missions.length >= MAX_MISSIONS) { sfx('deny'); return toast('You can only hold ' + MAX_MISSIONS + ' contracts at once.'); }
    if (j.hold > cargoFree()) { sfx('deny'); return toast('You need ' + j.hold + ' t of free hold.'); }
    const m = { id: S.mid++, day0: S.day, type: j.kind === 'heist' ? 'heist' : 'cargo', uw: j.kind, uwUnits: j.uwUnits, uwHeat: j.heat, title: j.title, giver: 'Fixer', role: 'smuggler', fac: 'pirate', from: { sys: S.system, planet: S.planet }, state: 'active',
      reward: j.reward, deadline: j.deadline, to: j.to, hold: j.hold, com: 'contraband', tons: j.hold, desc: j.desc, repBonus: j.rep };
    S.missions.push(m);
    S.uw.taken[j.key] = S.day;
    Object.keys(S.uw.taken).forEach((k) => { if (S.day - S.uw.taken[k] > 24) delete S.uw.taken[k]; });
    sfx('accept'); addLog('Took an underworld job: ' + j.title + ' (' + cr(j.reward) + ').'); toast('Job taken: ' + j.title + '.');
    save(); renderAll();
  }

  /**
   * Build the Underworld (fixer) panel.
   *
   * Shows rank, heat gauge, jobs done and times caught, a warning when too hot, each available job
   * with its feasibility box and a take button (data-act=uwaccept), and the underworld jobs
   * currently held.
   */
  function uwHTML() {
    let h = portHeader();
    const heat = uwHeat(), r = Math.round(rep('pirate'));
    h += '<div class="box"><b>The Underworld</b> <span class="dim">· ' + uwRank() + ' (' + (r > 0 ? '+' : '') + r + ' with the Marauders)</span>' +
      '<div class="note">A fixer here moves things the law would rather not see. Jobs raise your name with the outlaw world, but every run adds <b>heat</b>. Customs, dock inspectors and patrols are far more likely to check a hot ship. If contraband is found it is seized, the job fails, you lose standing with the law and the Marauders, and you may be wanted. Higher standing with the outlaws lowers the chance of being checked.</div>' +
      '<div class="rrow"><span>Heat</span>' + mbarH(100 * Math.min(10, heat) / 10, heat >= 7 ? '#ff6b6b' : heat >= 4 ? '#ffd25a' : '#7be08a') + '<b>' + (heat >= 7 ? 'Hot' : heat >= 4 ? 'Warm' : 'Cold') + '</b></div>' +
      '<div class="note">Jobs done ' + (S.uw.done || 0) + ' · Times caught ' + (S.uw.caught || 0) + (uwProtect() < 1 ? ' · <span class="good">Your name buys you ' + Math.round((1 - uwProtect()) * 100) + '% fewer checks</span>' : '') + '</div></div>';
    if (heat >= 8) h += '<div class="box"><span class="bad">Too hot. The fixer will not meet you until things cool down (heat fades about 1 point every 3 days).</span></div>';
    const jobs = uwBoard();
    if (!jobs.length) h += '<p class="dim">No work today.</p>';
    jobs.forEach((j) => {
      const f = feasibility({ to: j.to, deadline: j.deadline, hold: j.hold }, j.deadline);
      h += '<div class="offer"><div class="otitle"><span class="mtag m-uw">' + ({ smuggle: 'Smuggle', bigrun: 'Big run', drop: 'Dead drop', heist: 'Heist' })[j.kind] + '</span> <b>' + esc(j.title) + '</b></div>' +
        '<div class="sub">' + esc(j.desc) + '</div><div class="sub">Pays ' + cr(j.reward) + ' · due day ' + j.deadline + ' · +' + j.rep + ' outlaw standing · +' + j.heat + ' heat</div>' + feasHTML({ to: j.to, deadline: j.deadline, hold: j.hold }, j.deadline) +
        '<div class="buy">' + abtn('go', 'uwaccept', { i: j.i }, 'Take the job', heat >= 8 || j.hold > cargoFree() || S.missions.length >= MAX_MISSIONS) + '</div></div>';
    });
    const held = S.missions.filter((m) => m.uw);
    if (held.length) h += '<h3 class="sec">Your underworld jobs</h3>' + held.map((m) => '<div class="crewline"><span><b>' + esc(m.title) + '</b> <span class="dim">→ ' + esc(m.to.planet) + ' (' + esc(m.to.sys) + ') · due day ' + m.deadline + '</span></span></div>').join('');
    h += '<div class="note">Tip: carry a stealth part, build outlaw standing, and consider a bribe at customs. A dead drop is hard to find; a big run is not.</div>';
    return h;
  }

  /**
   * Begin a heist encounter for a contract at its target planet.
   *
   * @param m - the heist mission
   */
  function startHeist(m) {
    startEncounter({ type: 'heist', mid: m.id, title: 'Heist', done: false, result: '', ok: false });
  }

  /**
   * Success probability of a heist approach.
   *
   * Base value depends on the approach (crack uses engineering, talk uses diplomacy, smash uses
   * gunnery and tactics), plus luck, plus 0.08 at pirate standing 25 or more, minus 0.03 per heat
   * point. Clamped to 8%-90%.
   *
   * @param how - 'crack', 'talk' or 'smash'
   * @returns probability, 0.08 to 0.9
   */
  function heistChance(how) {
    const heat = uwHeat();
    const base = how === 'crack' ? 0.3 + 0.07 * skill('engineering') : how === 'talk' ? 0.3 + 0.07 * skill('diplomacy') : 0.22 + 0.05 * skill('gunnery') + 0.04 * skill('tactics');
    return clamp(base + 0.02 * skill('luck') + (rep('pirate') >= 25 ? 0.08 : 0) - 0.03 * heat, 0.08, 0.9);
  }

  /**
   * Build the heist encounter modal: the approach choices with their success percentages
   * (data-act=heist with data-how crack, talk, smash or abort), or the result text and a Continue
   * button (data-act=encclose) once done.
   */
  function heistHTML() {
    const e = enc, m = S.missions.find((x) => x.id === e.mid);
    let h = '<h2>Heist: ' + esc(m ? m.to.planet : '') + '</h2>';
    if (!e.done) {
      h += '<p>You are inside the perimeter of the target. ' + esc(m ? m.title : '') + '. Guards on the loop, cameras on a timer. How do you want to do this?</p>' +
        '<div class="actions">' + abtn('go', 'heist', { how: 'crack' }, 'Crack it (Engineering, ' + Math.round(100 * heistChance('crack')) + '%)') + abtn('go', 'heist', { how: 'talk' }, 'Talk your way in (Diplomacy, ' + Math.round(100 * heistChance('talk')) + '%)') +
        abtn('amberbtn', 'heist', { how: 'smash' }, 'Go in loud (Gunnery and tactics, ' + Math.round(100 * heistChance('smash')) + '%)') + abtn('', 'heist', { how: 'abort' }, 'Walk away') + '</div>' +
        '<div class="note">Fail and you may slip out empty-handed, or be caught.</div>';
    } else h += '<p>' + esc(e.result) + '</p><div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    return h;
  }

  /**
   * Resolve the chosen heist approach.
   *
   * UI action (data-act=heist). On abort the contract is dropped with -3 outlaw standing. Otherwise
   * rolls against heistChance. Success pays the reward (reduced by lateFactor if late), raises
   * outlaw standing, adds heat (more for a loud approach), may add 3-9 t of local goods and a
   * forbidden crate, and gives XP. Failure removes the contract, adds heat, and with 45% chance
   * fines the player (and in lawful space adds a wanted level and loses standing with the local
   * faction). Sets e.done and e.result, saves and re-renders the modal.
   *
   * @param how - 'crack', 'talk', 'smash' or 'abort'
   */
  function heistAct(how) {
    const e = enc; if (!e || e.type !== 'heist' || e.done) return;
    const m = S.missions.find((x) => x.id === e.mid); if (!m) { e.done = true; e.result = 'The job fell through.'; return renderModal(); }
    const f = localFac(), lawful = isLawful(S.system);
    // failure handler: drop the contract, add heat, maybe get caught and fined
    const fail = (why) => {
      S.missions = S.missions.filter((x) => x.id !== m.id);
      uwAddHeat(m.uwHeat || 2);
      // caught: fine, record it, and punish standing and wanted level where the law applies
      if (rand() < 0.45) {
        const fine = Math.min(S.credits, Math.round(800 + m.reward * 0.25)); S.credits -= fine; S.uw.caught = (S.uw.caught || 0) + 1;
        if (lawful) { repChange(f, -8, 'burglary', true); S.wanted = Math.min(3, S.wanted + 1); }
        repChange('pirate', -4, 'botched job', true);
        e.result = why + ' You are caught. ' + (lawful ? 'The local law fines you ' + cr(fine) + ' and your name goes on a list.' : 'The local crew takes ' + cr(fine) + ' off you for the trouble.'); addLog('Caught during a heist at ' + S.planet + '.');
      } else { repChange('pirate', -3, 'botched job', true); e.result = why + ' You slip out with nothing, and the fixer is not impressed.'; addLog('Heist at ' + S.planet + ' failed.'); }
      sfx('deny');
    };
    if (how === 'abort') { S.missions = S.missions.filter((x) => x.id !== m.id); repChange('pirate', -3, 'walked away', true); e.result = 'You walk away. The fixer will hear about it.'; }
    // success: pay out, raise outlaw standing and heat
    else if (rand() < heistChance(how)) {
      const pay = Math.round(m.reward * lateFactor(m)); S.credits += pay; S.missions = S.missions.filter((x) => x.id !== m.id);
      S.stats.missions = (S.stats.missions || 0) + 1; S.uw.done = (S.uw.done || 0) + 1;
      repChange('pirate', (m.repBonus || 10) + (how === 'smash' ? 2 : 0), 'heist', true);
      uwAddHeat((m.uwHeat || 2) + (how === 'smash' ? 1.5 : 0));
      // bonus loot: local goods that fit in the hold, sometimes a forbidden crate
      let loot = '';
      const coms = COM_NAMES.filter((c) => SYS[S.system].trade[c]); const com = coms.length ? pick(coms) : null, t = Math.min(rint(3, 9), Math.max(0, Math.floor(cargoFree())));
      if (com && t > 0) { S.cargo[com] = (S.cargo[com] || 0) + t; S.paid[com] = S.paid[com] || 0; loot = ' You also load ' + t + ' t of ' + com + '.'; }
      if (rand() < 0.3) { addInv('mat', 'forbidden', 1); loot += ' There is a crate of something forbidden too.'; }
      if (how === 'smash' && lawful) repChange(f, -3, 'violence', true);
      e.ok = true; e.result = (how === 'crack' ? 'The lock gives way.' : how === 'talk' ? 'The guard waves you through and never looks twice.' : 'Alarms, shouting, a lot of noise, and you are out the door with the goods.') + ' The fixer’s cut is already deducted. You net ' + cr(pay) + '.' + loot;
      addLog('Heist at ' + S.planet + ': ' + cr(pay) + '.'); sfx('accept'); gainXp(pay / 600 + 10, 'mission');
    } else fail(how === 'crack' ? 'The lock fights back and trips an alarm.' : how === 'talk' ? 'The guard asks one question too many.' : 'The guards were ready for you.');
    // mark finished and show the result
    e.done = true; save(); renderModal(); renderStats();
  }

  /**
   * Add (or subtract) underworld heat, clamped to 0-10.
   *
   * @param n - heat change
   */
  function uwAddHeat(n) { S.uw.heat = clamp((S.uw.heat || 0) + n, 0, 10); }

  /**
   * Cool down underworld heat for one passing day (about 0.34 per day, roughly 1 point every 3
   * days). Called from the day tick.
   */
  function uwDay() { if (S.uw && S.uw.heat > 0) S.uw.heat = Math.max(0, S.uw.heat - 0.34); }

  /**
   * Handle customs seizing smuggled goods.
   *
   * Removes all underworld cargo contracts, -6 pirate standing each, adds 1 to S.uw.caught, adds 2
   * heat and logs.
   *
   * @returns number of contracts seized (0 if none)
   */
  function uwSeize() {
    const ms = S.missions.filter((m) => m.uw && m.type === 'cargo'); if (!ms.length) return 0;
    S.missions = S.missions.filter((m) => !(m.uw && m.type === 'cargo'));
    repChange('pirate', -6 * ms.length, 'lost the goods', true); S.uw.caught = (S.uw.caught || 0) + 1; uwAddHeat(2);
    addLog('Customs seized the smuggled goods. The fixer wants a word.');
    return ms.length;
  }

  /**
   * Possibly trigger a customs inspection when docking at a lawful system with smuggled goods.
   *
   * Chance is 10% plus 3% per heat point and per sector depth, clamped to 5%-60%, then reduced by
   * stealth parts, outlaw standing (uwProtect) and luck.
   *
   * @returns true if an inspection started (customsCheck(true)), otherwise false
   */
  function uwDockCheck() {
    if (enc || !isLawful(S.system) || !uwUnits()) return false;
    const p = clamp(0.1 + 0.03 * uwHeat() + 0.03 * sectorDepth(S.system), 0.05, 0.6) * (1 - clamp(partSum('stealth'), 0, 0.8)) * uwProtect() * (1 - 0.02 * skill('luck'));
    if (rand() > p) return false;
    return customsCheck(true);
  }

  // ======================================================================
  // 10. EXPLORATION AND STASHES
  // Derelicts, anomalies, wild worlds, multi-room wreck expeditions and credit
  // stashes.
  // ======================================================================

  // ---------- Distress, derelicts, anomalies and wild worlds ----------

  /**
   * Resolve helping a ship in distress during an encounter.
   *
   * With 30% chance it is an ambush: the NPC turns hostile and a pirate encounter replaces the
   * current one. Otherwise pays 2500-9000 credits (boosted by diplomacy), gives XP and a small
   * standing gain with the local faction, and marks the encounter done and consumed. Re-renders the
   * modal.
   */
  function helpDistress() {
    if (rand() < 0.3) {
      const n = enc.npc;
      n.kind = 'pirate'; n.ship = pickWarship(); n.name = npcName(n); n.hostile = true;
      enc = makePirateEnc({ ambush: true, npc: n });
      renderModal();
      return;
    }
    const reward = Math.round(rint(2500, 9000) * (1 + 0.03 * skill('diplomacy')));
    S.credits += reward;
    gainXp(12, 'rescue'); if (localFac()) repChange(localFac(), 3, 'helped a ship', true);
    enc.done = true; enc.consumed = true;
    enc.result = 'You help patch their reactor shielding. The captain wires you ' + cr(reward) + ' with thanks.';
    addLog('Helped a stranded ship: +' + cr(reward) + '.');
    renderModal();
  }

  /**
   * Salvage a derelict encounter.
   *
   * Rolls (luck helps): 60% cargo of a random commodity (3-12 t, more for the salvager path, limited
   * by free hold; if no room the derelict is not consumed), 25% nothing, 15% reactor breach that
   * damages the hull by 5% of max and breaches a random deck room. Consumed derelicts also yield
   * crafting materials via grantMats. Re-renders the modal.
   */
  function salvage() {
    const r = Math.max(0, rand() - 0.015 * skill('luck'));
    enc.consumed = true; enc.done = true;
    if (r < 0.6) {
      const com = pick(COM_NAMES), tons = Math.min(cargoFree(), Math.round(rint(3, 12) * (isPath('salvager') ? 1.25 : 1)));
      if (tons <= 0) { enc.result = 'You find cargo but have no room to take it.'; enc.consumed = false; }
      else {
        S.cargo[com] = (S.cargo[com] || 0) + tons;
        enc.result = 'You pull ' + tons + ' t of ' + com + ' out of the wreck.';
        addLog('Salvaged ' + tons + ' t of ' + com + ' from a derelict.');
        gainXp(12, 'salvage');
      }
    } else if (r < 0.85) {
      enc.result = 'Picked clean. Nothing here but vacuum.';
    } else {
      const loss = Math.round(hullMax() * 0.05);
      S.hull = Math.max(1, S.hull - loss);
      enc.result = 'A reactor breach rocks your hull (-' + loss + ' hull). ' + deckBreach(pick(deckLayout().rooms).id) + ' You back away.';
      addLog('Hull scorched while salvaging a derelict.');
    }
    if (enc.consumed) { const mt = grantMats('derelict'); if (mt) enc.result += ' Scavenged: ' + mt + '.'; }
    renderModal();
  }

  /**
   * Investigate an anomaly encounter.
   *
   * Rolls (luck helps): 35% data cache worth 4000-12000 credits, 20% fuel cache (up to 150, capped
   * by tank), 20% ambush by a pirate warship (marks the point of interest as used and starts a
   * pirate encounter), 15% nothing, 10% radiation burst costing 8% of max hull. Always marks the
   * encounter consumed and done, except it is replaced when ambushed. Re-renders the modal.
   */
  function investigate() {
    let r = Math.max(0, rand() - 0.012 * skill('luck'));
    if (r >= 0.55 && r < 0.75 && rand() < 0.03 * skill('luck')) r = 0.8;       // luck sidesteps some ambushes
    // outcome table, by roll r
    enc.consumed = true; enc.done = true;
    // data cache, paid in credits
    if (r < 0.35) {
      const c = Math.round(rint(4000, 12000) * (isPath('salvager') ? 1.25 : 1));
      S.credits += c;
      gainXp(18, 'discovery');
      enc.result = 'A buried data cache: encrypted survey records. A broker pays ' + cr(c) + ' for them.';
      addLog('Recovered a data cache worth ' + cr(c) + '.');
    // abandoned fuel depot
    } else if (r < 0.55) {
      const f = Math.min(fuelCap() - S.fuel, 150);
      S.fuel += f;
      enc.result = 'An abandoned fuel depot. You siphon ' + f + ' units of fuel.';
      addLog('Found a fuel cache: +' + f + ' fuel.');
    // ambush: a hostile pirate warship appears next to the player
    } else if (r < 0.75) {
      sysSt(L.sys).used[enc.poi.id] = true;           // the bait is spent either way
      const n = addNpc('pirate', pickWarship(), { x: clamp(S.pos.x + 1, -L.B, L.B), y: S.pos.y });
      n.hostile = true;
      enc = makePirateEnc({ ambush: true, npc: n });
      enc.msg = 'The signal was bait. A ' + n.ship + ' uncloaks right beside you.';
      renderModal();
      return;
    } else if (r < 0.9) {
      enc.result = 'Only static and a dead beacon. Whatever it was is long gone.';
    } else {
      const loss = Math.round(hullMax() * 0.08);
      S.hull = Math.max(1, S.hull - loss);
      enc.result = 'A burst of hard radiation sears your hull (-' + loss + ').';
      addLog('Radiation burst from an anomaly.');
    }
    renderModal();
  }

  /**
   * Start a survey encounter for an uncharted world.
   *
   * Ignored when docked; requires being within 1 cell of the object. Opens a 'wild' encounter
   * carrying any generated data from G.wild.
   *
   * @param o - world object from L.objs
   */
  function surveyWild(o) {
    if (S.docked) return;
    if (cheb(S.pos, o) > 1) { toast('Move closer to the world first.'); return; }
    startEncounter({ type: 'wild', obj: o, wild: G.wild[o.n] || null });
  }

  /**
   * Resolve a quick survey of a wild world.
   *
   * Rolls: 40% a mining claim sold for 1500-7000 credits, 30% 4-12 t of goods (limited by free
   * hold), 20% nothing, 10% storm damage (4% of max hull). Gives survey XP, logs, and completes any
   * matching explore contract via onSurveyed. Re-renders the modal.
   */
  function searchWild() {
    const r = rand();
    enc.consumed = true; enc.done = true;
    if (r < 0.4) {
      const c = rint(1500, 7000);
      S.credits += c;
      enc.result = 'Your survey turns up a rich deposit. You sell the claim for ' + cr(c) + '.';
    } else if (r < 0.7) {
      const com = pick(COM_NAMES), tons = Math.min(cargoFree(), rint(4, 12));
      if (tons <= 0) { enc.result = 'You spot useful cargo but your hold is full.'; enc.consumed = false; }
      else { S.cargo[com] = (S.cargo[com] || 0) + tons; enc.result = 'You gather ' + tons + ' t of ' + com + ' from the surface.'; }
    } else if (r < 0.9) {
      enc.result = 'Nothing of value. The surface keeps its secrets.';
    } else {
      const loss = Math.round(hullMax() * 0.04);
      S.hull = Math.max(1, S.hull - loss);
      enc.result = 'A violent storm batters your hull during the descent (-' + loss + ').';
    }
    addLog('Surveyed ' + (enc.obj.n || 'a world') + ': ' + enc.result);
    gainXp(15, 'survey');
    onSurveyed(enc.obj);
    renderModal();
  }

  /**
   * End the run when the ship is destroyed.
   *
   * Sets S.dead, cancels autopilot and route timers, saves, clears the encounter, locks the modal
   * and shows the summary (day, jumps, best net worth, trading profit) with a button to start a new
   * career (data-act=newgame).
   */
  function gameOver() {
    S.dead = true; cancelAp(); clearTimeout(routeTimer); save();
    enc = null; modalLocked = true;
    openModal(
      '<h2>Ship destroyed</h2>' +
      '<p>Your ' + esc(S.ship) + ' is gone and so is your career.</p>' +
      '<ul><li>Day reached: <b>' + S.day + '</b></li><li>Jumps: <b>' + S.stats.jumps + '</b></li>' +
      '<li>Best net worth: <b>' + cr(S.stats.bestWorth) + '</b></li>' +
      '<li>Trading profit: <b>' + cr(S.stats.profit) + '</b></li></ul>' +
      '<div class="actions"><button class="btn go" data-act="newgame">Start a new career</button></div>', true);
    renderAll();
  }

  // ---------- Expeditions: multi-room wrecks and barren worlds ----------

  /**
   * Possibly add a second derelict (poi id 'd1') to a system's generated layout.
   *
   * About one system in three (deterministic by system name) gets one, placed at a seeded free cell
   * at least 5 cells from the centre. No effect if it already exists.
   *
   * @param g - system data object with pois, objs and jumps arrays (mutated)
   */
  function addExtraWrecks(g) {
    if (g.pois.some((p) => p.id === 'd1') || hash(L.sys + '|d1') > 0.32) return;
    const r = srng(L.sys + '|d1pos'), taken = {};
    g.objs.forEach((o) => { taken[o.x + ',' + o.y] = 1; }); g.jumps.forEach((j) => { taken[j.x + ',' + j.y] = 1; }); g.pois.forEach((p) => { taken[p.x + ',' + p.y] = 1; });
    for (let i = 0; i < 40; i++) {
      const x = Math.round((r() * 2 - 1) * (L.B - 1)), y = Math.round((r() * 2 - 1) * (L.B - 1));
      if (Math.max(Math.abs(x), Math.abs(y)) < 5 || taken[x + ',' + y]) continue;
      g.pois.push({ id: 'd1', t: 'derelict', x, y }); return;
    }
  }

  /**
   * Wreck types for expeditions as [kind key, description]. The key biases which rooms appear in
   * genExpedition.
   */
  const WR_KINDS = [['freighter', 'cargo-hauler'], ['liner', 'passenger liner'], ['warship', 'gutted warship'], ['survey', 'survey ship'], ['smuggler', 'smuggler hulk']];

  /** Flavour text entries that can be found in wreck rooms during expeditions. */
  const WR_LOGS = [
    'Captain\'s log: "The reactor kept tripping. We told them it would. Nobody listened."',
    'A cracked slate: passenger manifest, half the names crossed out in a shaking hand.',
    'Maintenance note: "Do NOT open the aft hatch. Whatever is in there is not cargo."',
    'A child\'s drawing taped above a bunk: a ship with a smiling sun.',
    'Navigation log: the ship jumped blind. The last entry is a string of numbers and then silence.',
    'Voice recording: arguing in two languages, then a decompression alarm, then nothing.',
    'A pay slip, unspent, folded in a boot. The date is older than the hull plating.',
    'Boarding warning: "Pirates on deck three. We\'ve sealed the bridge. If you find this, we lost."'
  ];

  /** Flavour text entries that can be found on barren worlds during expeditions. */
  const WD_LOGS = [
    'Survey beacon, long dead: "Surface stable. Mineral density high. Recommend a second team." There was no second team.',
    'Scratched into a rock face: a star chart with one system circled twice.',
    'A prospector\'s journal: "The dust gets in everything. The silence is the worst of it."',
    'A rusted flag stuck in the regolith, the owner\'s claim long expired.',
    'Weathered markers lay out an old landing pad. Something big set down here once, and left in a hurry.'
  ];

  /**
   * Site types on a wild-world expedition, keyed by node type, each with a display name n and a
   * description d.
   */
  const WD_SITES = {
    ridge:   { n: 'Rocky ridge',       d: 'Broken strata with seams of exposed ore.' },
    cave:    { n: 'Cave mouth',        d: 'A dark throat in the cliff. Crystal glitter deep inside.' },
    ruin:    { n: 'Ancient ruin',      d: 'Worn blocks, too regular to be natural. Something hums under them.' },
    crater:  { n: 'Impact crater',     d: 'A fresh scar. The rim is hot with exotic metals.' },
    outpost: { n: 'Abandoned outpost', d: 'Prefab modules half-buried in dust. Doors hang open.' },
    vein:    { n: 'Mineral seam',      d: 'A glittering band of heavy metal across the plain.' },
    cache:   { n: 'Buried cache',      d: 'A beacon pings softly from under the sand.' },
    crash:   { n: 'Crashed lander',    d: 'A small ship, nose down in a dune.' }
  };

  /**
   * Room types inside a wreck expedition, keyed by node type, each with a display name n and a
   * description d.
   */
  const WR_ROOMS = {
    airlock:  { n: 'Airlock',       d: 'Your way out. The inner door cycles with a groan.' },
    corridor: { n: 'Corridor',      d: 'Dark, tilted, strewn with fallen panels.' },
    cargo:    { n: 'Cargo hold',    d: 'Crates floating in the dark, some still sealed.' },
    engine:   { n: 'Engine room',   d: 'Cold machinery. The reactor casing is cracked.' },
    quarters: { n: 'Crew quarters', d: 'Bunks, lockers, personal effects drifting.' },
    medbay:   { n: 'Medical bay',   d: 'Cabinets of supplies behind cracked glass.' },
    armory:   { n: 'Armory',        d: 'A heavy rack of locked cases.' },
    lab:      { n: 'Laboratory',    d: 'Specimen jars, benches, and equipment you cannot identify.' },
    bridge:   { n: 'Bridge',        d: 'Dead screens. The captain\'s chair still faces forward.' },
    vault:    { n: 'Strongroom',    d: 'A reinforced compartment. Someone cared about what was inside.' }
  };

  /**
   * Return the expedition state key for an encounter: 'w:<poi id>' for a derelict, 'p:<object id>'
   * for a world.
   *
   * @param e - encounter
   */
  function xKey(e) { return e.type === 'derelict' ? 'w:' + e.poi.id : 'p:' + e.obj.id; }

  /**
   * Get (creating if needed) the persistent expedition record for an encounter's site.
   *
   * Stored in the system state under sysSt(L.sys).xp[key] as {looted, seen, open}, keyed by node id,
   * so progress survives leaving and returning.
   *
   * @param e - encounter
   */
  function xState(e) {
    const st = sysSt(L.sys); st.xp = st.xp || {};
    const k = xKey(e); st.xp[k] = st.xp[k] || { looted: {}, seen: {}, open: {} };
    return st.xp[k];
  }

  /**
   * Generate the deterministic node graph for a wreck or world expedition.
   *
   * Seeded by system and site, so the same site always has the same layout. A wreck gets an airlock,
   * two corridors, 3/4/6 rooms depending on size (room mix biased by wreck type), maybe a locked
   * bridge and strongroom. A world gets a landing site linked to 4-6 surface sites in a chain. Nodes
   * get a loot richness, optional lock level, survivor flag and hazard level (0-3).
   *
   * @param e - encounter (type 'derelict' or world)
   * @returns {kind:'wreck'|'world', title, flavour, nodes} where each node is {id, type, links[],
   * lock, hz, rich, com?, surv?}
   */
  function genExpedition(e) {
    const kind = e.type === 'derelict' ? 'wreck' : 'world';
    const seedKey = L.sys + '|' + xKey(e) + (kind === 'world' ? '|' + (e.obj.n || '') : '');
    const r = srng(seedKey), ri = (a, b) => a + Math.floor(r() * (b - a + 1));
    // node helpers: add() creates a node, link() connects two both ways
    const nodes = [];
    const add = (type, extra) => { const n = Object.assign({ id: nodes.length, type, links: [], lock: 0, hz: 0, rich: 0.8 + r() * 0.7 }, extra || {}); nodes.push(n); return n; };
    const link = (a, b) => { if (!a.links.includes(b.id)) a.links.push(b.id); if (!b.links.includes(a.id)) b.links.push(a.id); };
    let title, flavour;
    // wreck: airlock and corridors, then rooms chosen from a weighted pool
    if (kind === 'wreck') {
      const wk = WR_KINDS[ri(0, WR_KINDS.length - 1)], size = ri(0, 2);
      title = 'Wreck of a ' + wk[1];
      flavour = ['A small', 'A mid-sized', 'A huge'][size] + ' ' + wk[1] + ', dead and cold. The hull is split in places.';
      // entry airlock linked to two corridors
      const air = add('airlock', { rich: 0 });
      const c1 = add('corridor', { rich: 0.5 }), c2 = add('corridor', { rich: 0.5 });
      link(air, c1); link(air, c2);
      const pool = ['cargo', 'engine', 'quarters', 'medbay', 'armory', 'lab'];
      if (wk[0] === 'freighter') pool.push('cargo', 'cargo'); if (wk[0] === 'liner') pool.push('quarters', 'quarters', 'medbay'); if (wk[0] === 'warship') pool.push('armory', 'armory', 'engine'); if (wk[0] === 'survey') pool.push('lab', 'lab');
      // pick rooms and connect them along the corridors
      const nRooms = [3, 4, 6][size];
      const rooms = [];
      for (let i = 0; i < nRooms; i++) { const t = pool.splice(Math.floor(r() * pool.length), 1)[0]; rooms.push(t); }
      rooms.forEach((t, i) => { const n = add(t, { com: COM_NAMES[ri(0, COM_NAMES.length - 1)] }); link(i % 2 ? c2 : c1, n); if (i >= 2) link(nodes[n.id - 2], n); });
      if (size >= 1 || r() < 0.5) { const b = add('bridge', { lock: r() < 0.5 ? 2 : 1, rich: 1 }); link(c1, b); link(c2, b); }
      if (size >= 1 && r() < 0.65) { const v = add('vault', { lock: 2, rich: 1.1 }); link(nodes[nodes.length > 4 ? 3 : 2], v); }
      nodes.forEach((n) => { if (n.type === 'quarters' && r() < 0.4) n.surv = true; if (['engine', 'cargo', 'armory', 'lab'].includes(n.type) && r() < 0.3) n.lock = 1; });
    } else {
      title = e.obj.n || 'Uncharted world';
      flavour = 'Your lander sits on a lifeless plain. Dust, wind, long shadows.';
      // world: landing site plus chained surface sites
      const base = add('landing', { rich: 0 });
      const keys = Object.keys(WD_SITES), n = ri(4, 6), sites = [];
      for (let i = 0; i < n; i++) { const t = keys[ri(0, keys.length - 1)]; sites.push(add(t, {})); }
      sites.forEach((s, i) => { link(base, s); if (i) link(sites[i - 1], s); });
      nodes.forEach((s) => { if (s.type === 'ruin' || s.type === 'cave') s.lock = r() < 0.35 ? 1 : 0; if (s.type === 'crash' && r() < 0.35) s.surv = true; });
    }
    // hazards on about half of the nodes except the entry
    nodes.forEach((n) => { n.hz = (n.type === 'airlock' || n.type === 'landing') ? 0 : (r() < 0.55 ? ri(1, 3) : 0); });
    return { kind, title, flavour, nodes };
  }

  /**
   * Breadth-first distances between expedition nodes.
   *
   * @param nodes - node array from genExpedition
   * @param from - start node id
   * @returns object mapping node id to number of links from the start (unreachable nodes are absent)
   */
  const bfsDist = (nodes, from) => {
    const d = {}; d[from] = 0; const q = [from];
    while (q.length) { const a = q.shift(); nodes[a].links.forEach((b) => { if (d[b] === undefined) { d[b] = d[a] + 1; q.push(b); } }); }
    return d;
  };

  /**
   * Maximum air (expedition moves) the player starts with: 14 plus 2 per engineering skill level,
   * plus 3 on the salvager path.
   */
  const airMax = () => 14 + 2 * skill('engineering') + (isPath('salvager') ? 3 : 0);

  /**
   * Begin exploring a wreck or world from the current encounter.
   *
   * Generates the node graph and sets enc.ex with the current node (0, the entry), full air, a log,
   * counters (elapsed, found, visits), and the persistent site record (st). Marks the entry and its
   * neighbours as seen. No-op if there is no encounter or an expedition is already running. Plays a
   * sound and re-renders the modal.
   */
  function startExpedition() {
    if (!enc || enc.ex) return;
    const g = genExpedition(enc), s = xState(enc);
    enc.ex = { kind: g.kind, title: g.title, flavour: g.flavour, nodes: g.nodes, cur: 0, air: airMax(), max: airMax(), log: [g.flavour], elapsed: 0, found: 0, visits: 0, done: false, st: s };
    s.seen[0] = 1; g.nodes[0].links.forEach((i) => { s.seen[i] = 1; });
    sfx('ui'); renderModal();
  }

  /**
   * Append a line to the expedition log, keeping only the newest 14.
   *
   * Writes enc.ex.log; xHTML shows the last 6.
   */
  function xlog(t) { enc.ex.log.push(t); if (enc.ex.log.length > 14) enc.ex.log.shift(); }

  /**
   * Injure a random healthy crew member (or the hull) as the cost of an expedition mishap.
   *
   * Picks a crew member with hp > 3 and removes roughly amt * 0.7-1.3 hp, never dropping them below
   * 1. With no eligible crew, takes hull instead (about 1% of max hull * amt / 3, floor 1 hull
   * left). Mutates crew hp or S.hull; does not save or render.
   *
   * @param amt - base damage in crew hp points
   * @returns message text describing who was hurt, for the expedition log
   */
  function hurtAway(amt) {
    const crew = (S.crew || []).filter((c) => c.hp > 3);
    if (crew.length) { const c = pick(crew); const l = Math.min(c.hp - 1, Math.round(amt * (0.7 + 0.6 * rand()))); c.hp -= l; return c.name + ' is hurt (-' + l + ').'; }
    const loss = Math.round(hullMax() * 0.01 * amt / 3); S.hull = Math.max(1, S.hull - loss); return 'Your suit takes the worst of it; the hull flexes (-' + loss + ').';
  }

  /**
   * Spend suit air and elapsed time on the current expedition; trigger an emergency at zero.
   *
   * Reduces enc.ex.air (floor 0) and adds the same amount to enc.ex.elapsed (air units double as
   * time units; xFinish converts to game time). Calls xEmergency when air hits 0 and the expedition
   * is not already done.
   *
   * @param n - air units to spend
   */
  function xSpend(n) {
    const x = enc.ex; x.air = Math.max(0, x.air - n); x.elapsed += n;
    if (x.air <= 0 && !x.done) xEmergency();
  }

  /**
   * Handle running out of air: haul the player back to the entry node and end the expedition.
   *
   * Logs a scare, hurts the crew via hurtAway(10), moves to node 0, sets x.emerg, adds 3 time units,
   * then calls xFinish. Anything already looted is kept.
   */
  function xEmergency() {
    const x = enc.ex;
    xlog('Your air runs out. You stumble back along your tether, light-headed. ' + hurtAway(10));
    x.cur = 0; x.air = 0; x.emerg = true; x.elapsed += 3;
    xFinish();
  }

  /**
   * Roll the node's hazard when the player first enters it.
   *
   * Only runs for nodes with n.hz (1-3 severity) that have not already triggered; marks
   * x.st.open[n.id] = 2 so it fires once. A chance of 10% + 3% per engineering + 1.2% per luck skill
   * avoids it entirely. Otherwise severity picks an entry from a world table or a wreck table:
   * either an air loss (xSpend) or crew/hull damage via hurtAway (reduced 4% per engineering) plus
   * an alarm sound. Does not render; xGo does.
   *
   * @param n - the node just entered
   */
  function xHazard(n) {
    const x = enc.ex, eng = skill('engineering'), world = x.kind === 'world';
    if (!n.hz || x.st.open[n.id] === 2) return;
    x.st.open[n.id] = 2;
    if (rand() < 0.1 + 0.03 * eng + 0.012 * skill('luck')) { xlog('You spot the danger in time and step around it.'); return; }
    const sev = n.hz, T = world
      ? [null, ['A dust storm howls over you.', 'air', 2], ['The ground shudders and rock slides.', 'hurt', 8], ['Something with too many legs bursts from the rock.', 'hurt', 14]]
      : [null, ['Atmosphere vents from a ruptured line.', 'air', 2], ['A live conduit arcs across your path.', 'hurt', 9], ['The deck gives way and a bulkhead slams down.', 'hurt', 15]];
    const h = T[sev];
    if (h[1] === 'air') { xlog(h[0] + ' (-' + h[2] + ' air)'); xSpend(h[2]); }
    else { xlog(h[0] + ' ' + hurtAway(h[2] * (1 - 0.04 * eng))); sfx('alarm', { vol: 0.35 }); }
  }

  /**
   * Move the expedition to an adjacent node (UI action data-act=xgo).
   *
   * Ignored if the target is not linked to the current node. Locked nodes that have not been opened
   * (x.st.open[id] of 1 or 2) refuse with a log line. On success sets x.cur, marks the node and its
   * neighbours as seen, counts a visit, spends 1 air, rolls the hazard (xHazard) and re-renders the
   * modal.
   *
   * @param id - index of the destination node in enc.ex.nodes
   */
  function xGo(id) {
    const x = enc.ex; if (!x || x.done) return;
    const n = x.nodes[x.cur], t = x.nodes[id];
    if (!t || !n.links.includes(id)) return;
    if (t.lock && x.st.open[id] !== 1 && x.st.open[id] !== 2) { xlog('The way to the ' + nodeName(t).toLowerCase() + ' is ' + (t.lock === 2 ? 'sealed with a coded lock.' : 'jammed shut.') + ' You need to cut or hack through.'); renderModal(); return; }
    x.cur = id; x.st.seen[id] = 1; t.links.forEach((i) => { x.st.seen[i] = 1; });
    x.visits++;
    xlog('You move into the ' + nodeName(t).toLowerCase() + '.');
    xSpend(1);
    if (!x.done) xHazard(t);
    renderModal();
  }

  /**
   * Cut or hack through a locked neighbouring node (data-act=xcut / xhack).
   *
   * 'hack' succeeds with probability 40% + 6% per engineering + 3% per luck; on success the lock
   * opens for 1 air, on failure the player takes a shock (hurtAway(6)) and loses 2 air. Any other
   * value of how cuts: always succeeds, costs 3 air for a coded lock (lock 2) or 2 for a jammed one
   * (lock 1), minus 1 with engineering 5+. Opening sets x.st.open[id] = 1. Re-renders the modal.
   *
   * @param id - node index; must be linked to the current node and locked
   * @param how - 'hack' or anything else for a physical cut
   */
  function xUnlock(id, how) {
    const x = enc.ex, t = x.nodes[id]; if (!x || x.done || !t || !t.lock || !x.nodes[x.cur].links.includes(id)) return;
    if (how === 'hack') {
      if (rand() < 0.4 + 0.06 * skill('engineering') + 0.03 * skill('luck')) { x.st.open[id] = 1; xlog('The lock gives. The ' + nodeName(t).toLowerCase() + ' is open.'); xSpend(1); }
      else { xlog('The lock fights back and spits a shock into your glove. ' + hurtAway(6)); xSpend(2); }
    } else {
      const cost = Math.max(1, (t.lock === 2 ? 3 : 2) - (skill('engineering') >= 5 ? 1 : 0));
      x.st.open[id] = 1; xlog('You cut through the ' + (t.lock === 2 ? 'sealed' : 'jammed') + ' hatch (-' + cost + ' air).'); xSpend(cost);
    }
    renderModal();
  }

  /**
   * Display name of an expedition node (planet site name or ship room name).
   *
   * @param n - expedition node
   * @returns string; world sites come from WD_SITES, wreck rooms from WR_ROOMS; the landing node
   * falls back to 'Landing site'
   */
  const nodeName = (n) => (enc.ex.kind === 'world' ? (WD_SITES[n.type] || { n: 'Landing site' }).n : WR_ROOMS[n.type].n);
  /**
   * Flavour description of an expedition node, from WD_SITES (world) or WR_ROOMS (wreck).
   *
   * @param n - expedition node
   * @returns description string; the landing node falls back to a lander blurb
   */
  const nodeDesc = (n) => (enc.ex.kind === 'world' ? (WD_SITES[n.type] || { d: 'Your lander. Safe ground and a ladder up.' }).d : WR_ROOMS[n.type].d);

  /**
   * Put a found item into the player's inventory and count it as a find.
   *
   * kind selects the inventory: 'mat' (materials), 'item' (consumables), 'drug', or 'gear' (stored
   * in gearInv). Increments enc.ex.found by one per call regardless of quantity.
   *
   * @param kind - 'mat' | 'item' | 'drug' | 'gear'
   * @param id - item id within that inventory
   * @param n - quantity
   * @param label - plural noun used in the result text
   * @returns text such as '3 spare parts' for the find summary
   */
  function xFind(kind, id, n, label) {
    const x = enc.ex;
    if (kind === 'mat') addInv('mat', id, n);
    else if (kind === 'item') addInv('item', id, n);
    else if (kind === 'drug') addInv('drug', id, n);
    else if (kind === 'gear') addInv('gearInv', id, n);
    x.found++; return n + ' ' + label;
  }

  /**
   * Search the current node for loot (data-act=xsearch, how = care or bold).
   *
   * Each rich node can be searched once (x.st.looted). A careful search costs 1 air and has
   * multiplier 0.85; a bold search costs 2 air, has 1.45 and better luck odds but may injure the
   * crew. The multiplier is also raised by the salvager path, luck skill and the 'loot' tool bonus.
   * Loot is rolled per node type (cargo hold, engine, quarters, medbay, armory, lab, bridge, vault,
   * corridor, and the planet sites ridge, cave, ruin, crater, outpost, vein, cache, crash): cargo
   * and ore go into S.cargo limited by free hold space, materials and items via xFind, credits
   * straight to S.credits. Quarters and crash sites with n.surv may reveal a survivor (enc.survivor)
   * who can be hired. May also record a flavour log entry once per node. Saves, awards XP, plays a
   * sound, spends air, re-renders modal and stats.
   *
   * @param mode - 'bold' for a rough search, anything else for careful
   */
  function xSearch(mode) {
    const x = enc.ex; if (!x || x.done) return;
    const n = x.nodes[x.cur];
    if (!n.rich || x.st.looted[n.id]) return;
    const bold = mode === 'bold';
    // // air check, then the loot multiplier and the per-item luck roll
    if (x.air < (bold ? 2 : 1)) { xlog('Not enough air for that.'); renderModal(); return; }
    const m = n.rich * (bold ? 1.45 : 0.85) * (isPath('salvager') ? 1.2 : 1) * (1 + 0.04 * skill('luck')) * (1 + gTool('loot'));
    const R = (a, b) => Math.max(1, Math.round(rint(a, b) * m));
    const got = [];
    const lucky = (p) => rand() < p * (1 + 0.1 * skill('luck')) * (bold ? 1.2 : 1);
    let credits = 0;
    const t = n.type;
    // // roll loot by node type; each branch fills got[] and/or credits
    if (t === 'cargo') {
      const tons = Math.min(cargoFree(), R(5, 18));
      if (tons <= 0) got.push('cargo you have no room for'); else { S.cargo[n.com] = (S.cargo[n.com] || 0) + tons; got.push(tons + ' t of ' + n.com); x.found++; }
      if (lucky(0.4)) got.push(xFind('mat', 'metal', R(2, 6), 'scrap metal'));
    } else if (t === 'engine') {
      got.push(xFind('mat', 'parts', R(2, 6), 'spare parts')); if (lucky(0.6)) got.push(xFind('mat', 'circuits', R(1, 3), 'circuit boards'));
      if (lucky(0.35)) { const f = Math.min(fuelCap() - S.fuel, R(40, 120)); if (f > 0) { S.fuel += f; got.push(f + ' fuel from the lines'); } }
    } else if (t === 'quarters') {
      credits = R(400, 2200); if (lucky(0.3)) got.push(xFind('item', pick(['medkit', 'fuelcell', 'repairkit']), 1, 'supplies'));
      if (n.surv && !x.st.open['s' + n.id]) { x.st.open['s' + n.id] = 1; enc.survivor = { name: pick(C.FIRST) + ' ' + pick(C.LAST), role: pick(Object.keys(CROLE)), lvl: rint(1, 4), trait: pick(['loyal', 'steady', 'veteran', 'lucky']), wage: 0 }; enc.survivor.wage = Math.round((22 * enc.survivor.lvl + 10) * TRAIT[enc.survivor.trait].wage * 0.9); enc.survivorTaken = false; xlog('A cryo-pod hums in the corner: someone is alive in there.'); }
    } else if (t === 'medbay') {
      got.push(xFind('item', 'medkit', R(1, 3), 'medkits')); if (lucky(0.4)) got.push(xFind('drug', pick(['numb', 'numb', 'calm']), R(1, 2), 'doses of medicine'));
    } else if (t === 'armory') {
      if (lucky(0.7)) got.push(xFind('item', 'grenade', R(2, 4), 'grenades')); if (lucky(0.3)) got.push(xFind('gear', pick(['slug', 'slug', 'arc']), 1, 'sidearm')); if (lucky(0.35)) got.push(xFind('gear', 'flak', 1, 'flak vest')); if (lucky(0.2)) got.push(xFind('item', 'emp', 1, 'EMP charge'));
    } else if (t === 'lab') {
      got.push(xFind('mat', 'circuits', R(2, 5), 'circuit boards')); if (lucky(0.35)) got.push(xFind('mat', 'forbidden', R(1, 2), 'forbidden electronics')); if (lucky(0.15)) got.push(xFind('mat', 'relic', 1, 'alien relic'));
    } else if (t === 'bridge') {
      credits = R(3500, 11000); got.push('the black box (a broker will pay for the data)'); if (lucky(0.25)) { gainXp(15, 'discovery'); got.push('a navigation chart'); }
    } else if (t === 'vault') {
      credits = R(7000, 26000); if (lucky(0.45)) got.push(xFind('mat', 'forbidden', R(1, 3), 'forbidden electronics')); if (lucky(0.28)) got.push(xFind('mat', 'relic', 1, 'alien relic'));
    } else if (t === 'corridor') {
      if (lucky(0.7)) got.push(xFind('mat', 'metal', R(1, 4), 'scrap metal')); if (lucky(0.3)) got.push(xFind('mat', 'parts', R(1, 2), 'spare parts'));
    } else if (t === 'ridge') {
      got.push(xFind('mat', 'metal', R(4, 10), 'scrap metal')); if (lucky(0.5)) got.push(xFind('mat', 'parts', R(1, 4), 'spare parts'));
    } else if (t === 'cave') {
      credits = R(800, 4000); if (lucky(0.12)) got.push(xFind('mat', 'relic', 1, 'alien relic'));
    } else if (t === 'ruin') {
      if (lucky(0.35)) got.push(xFind('mat', 'relic', 1, 'alien relic')); if (lucky(0.4)) got.push(xFind('mat', 'forbidden', R(1, 2), 'forbidden electronics')); got.push(xFind('mat', 'circuits', R(1, 4), 'circuit boards'));
    } else if (t === 'crater') {
      got.push(xFind('mat', 'metal', R(5, 12), 'scrap metal')); if (lucky(0.22)) got.push(xFind('mat', 'relic', 1, 'alien relic')); if (lucky(0.3)) got.push(xFind('mat', 'forbidden', 1, 'forbidden electronics'));
    } else if (t === 'outpost') {
      got.push(xFind('item', pick(['repairkit', 'medkit', 'fuelcell']), R(1, 2), 'supplies')); got.push(xFind('mat', 'circuits', R(1, 3), 'circuit boards')); credits = lucky(0.5) ? R(300, 1500) : 0;
    } else if (t === 'vein') {
      const tons = Math.min(cargoFree(), R(8, 22)), com = COM_NAMES.includes('Heavy Metals') ? 'Heavy Metals' : COM_NAMES[0];
      if (tons <= 0) got.push('ore you have no room for'); else { S.cargo[com] = (S.cargo[com] || 0) + tons; got.push(tons + ' t of ' + com); x.found++; }
    } else if (t === 'cache') {
      credits = R(1500, 7000);
    } else if (t === 'crash') {
      got.push(xFind('mat', 'parts', R(2, 5), 'spare parts')); got.push(xFind('mat', 'circuits', R(1, 3), 'circuit boards'));
      if (n.surv && !x.st.open['s' + n.id]) { x.st.open['s' + n.id] = 1; enc.survivor = { name: pick(C.FIRST) + ' ' + pick(C.LAST), role: pick(Object.keys(CROLE)), lvl: rint(1, 3), trait: 'loyal', wage: 0 }; enc.survivor.wage = Math.round((22 * enc.survivor.lvl + 10) * 0.9); enc.survivorTaken = false; xlog('A survivor crawls out of the wreckage, half dead of thirst.'); }
    }
    // // pay out credits, then maybe record a flavour log entry for this node
    if (credits) { S.credits += credits; got.push(cr(credits)); x.found++; }
    if (rand() < (x.kind === 'world' ? 0.3 : 0.35) && n.type !== 'corridor') {
      const pool = x.kind === 'world' ? WD_LOGS : WR_LOGS, l = pool[Math.floor(hash(L.sys + n.id + t) * pool.length)];
      if (!x.st.open['l' + n.id]) { x.st.open['l' + n.id] = 1; xlog(l); addLog(l); }
    }
    // // mark looted, save, and report what was found
    x.st.looted[n.id] = 1; save();
    xlog((bold ? 'You tear it apart. ' : 'You search carefully. ') + (got.length ? 'Found: ' + got.join(', ') + '.' : 'Nothing worth taking.'));
    // // bold searches risk injury; then XP, sound and air cost
    if (bold && rand() < 0.22 - 0.015 * skill('engineering')) xlog('Your haste costs you. ' + hurtAway(7));
    gainXp(4, x.kind === 'wreck' ? 'salvage' : 'survey');
    sfx('coin');
    xSpend(bold ? 2 : 1);
    renderModal(); renderStats();
  }

  /**
   * Walk back to the entry node (data-act=xback).
   *
   * Costs air equal to the shortest path length (bfsDist). If air is not strictly greater than that
   * distance, the walk fails and xEmergency runs instead. Re-renders the modal.
   */
  function xBack() {
    const x = enc.ex; if (!x || x.done || x.cur === 0) return;
    const d = bfsDist(x.nodes, x.cur)[0];
    if (x.air <= d) { xlog('You do not have the air to walk back.'); xEmergency(); renderModal(); return; }
    x.cur = 0; xlog('You retrace your steps to the ' + nodeName(x.nodes[0]).toLowerCase() + ' (-' + d + ' air).'); xSpend(d);
    renderModal();
  }

  /**
   * Count rich nodes in the expedition that have not been searched yet.
   *
   * @param x - enc.ex
   * @returns number of unlooted nodes with n.rich
   */
  const xLeft = (x) => x.nodes.filter((n) => n.rich && !x.st.looted[n.id]).length;

  /**
   * End the expedition and write its summary into enc.result.
   *
   * Called when the player leaves or air runs out. Sets x.done and enc.done, advances game time by
   * max(2, elapsed) via passTime, and marks the encounter consumed when nothing rich is left
   * (otherwise the player can return). Builds the result text, adds a log entry, notifies the survey
   * mission (onSurveyed) for world expeditions with 2+ visits, awards XP. If the hull dropped to 0
   * it ends the encounter, otherwise saves and re-renders.
   */
  function xFinish() {
    const x = enc.ex; x.done = true;
    passTime(Math.max(2, x.elapsed));
    const left = xLeft(x);
    if (!left) { enc.consumed = true; }
    enc.done = true;
    const spent = x.visits ? 'Time aboard: about ' + Math.max(1, Math.round(x.elapsed / 3)) + ' hours.' : 'You did not go far.';
    enc.result = (x.emerg ? 'You were pulled out in a hurry. ' : '') + (x.found ? 'You brought back ' + x.found + ' haul' + (x.found > 1 ? 's' : '') + '. ' : 'You came back empty-handed. ') + (left && !enc.consumed ? left + ' place' + (left > 1 ? 's' : '') + ' left to search — you can come back. ' : 'Nothing left worth taking. ') + spent;
    addLog((x.kind === 'wreck' ? 'Explored a wreck: ' : 'Explored ' + x.title + ': ') + (x.found ? x.found + ' finds.' : 'nothing.'));
    if (x.kind === 'world' && x.visits >= 2) { try { onSurveyed(enc.obj); } catch (er) { /* mission done elsewhere */ } }
    gainXp(10 + 4 * x.found, x.kind === 'wreck' ? 'salvage' : 'survey');
    if (S.hull <= 0) { endEncounter(); return; }
    save(); renderModal(); renderStats();
  }

  /**
   * Build the expedition modal HTML: air bar, node map, location box, actions and log.
   *
   * Emits buttons with data-act: xgo (data-id), xsearch (data-how = care or bold), xcut / xhack
   * (data-id), xback, xleave, takesurvivor and encclose (when finished). Unseen nodes show as '?',
   * locked ones with a lock icon, looted ones with a check. When x.done only the result text,
   * survivor offer and Continue button are shown.
   *
   * @returns HTML string
   */
  function xHTML() {
    const x = enc.ex, cur = x.nodes[x.cur];
    let h = '<h2>' + esc(x.title) + '</h2>';
    // // header and air bar
    const airPct = Math.round(100 * x.air / x.max);
    h += '<div class="rrow"><span>' + (x.kind === 'wreck' ? 'Suit air' : 'Suit &amp; rover') + '</span>' + mbarH(airPct, airPct > 35 ? '#4de3ff' : '#ff6b6b') + '<b>' + x.air + '/' + x.max + '</b></div>';
    const dist = bfsDist(x.nodes, x.cur);
    // // node map: one button per node, clickable only if adjacent, seen and open
    h += '<div class="xmap">';
    x.nodes.forEach((n) => {
      const seen = x.st.seen[n.id], here = n.id === x.cur, adj = cur.links.includes(n.id), looted = x.st.looted[n.id];
      const open = !n.lock || x.st.open[n.id] === 1 || x.st.open[n.id] === 2;
      const cls = 'xn' + (here ? ' here' : '') + (looted ? ' done' : '') + (seen ? '' : ' unseen') + (adj && !here ? ' adj' : '');
      const nm = seen ? nodeName(n) : '?';
      h += '<button class="' + cls + '" ' + (adj && !here && seen && open ? 'data-act="xgo" data-id="' + n.id + '"' : 'disabled') + ' title="' + esc(nm) + '">' + esc(nm) + (n.lock && seen && !open ? ' 🔒' : '') + (looted ? ' ✓' : '') + '</button>';
    });
    h += '</div>';
    h += '<div class="box"><b>' + esc(nodeName(cur)) + '</b><div class="note">' + esc(nodeDesc(cur)) + '</div>';
    // // finished: show the summary, optional survivor offer and Continue
    if (x.done) {
      h += '</div><div class="combatlog" style="color:var(--text)">' + esc(enc.result) + '</div>';
      if (enc.survivor && !enc.survivorTaken) h += '<div class="box"><b>' + esc(enc.survivor.name) + '</b> <span class="dim">' + CROLE[enc.survivor.role].label + ' ' + enc.survivor.lvl + '</span><div class="note">Asks to sign on for ' + cr(enc.survivor.wage) + ' a day, no fee.</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="takesurvivor"' + (S.crew.length >= crewCap() ? ' disabled title="No free bunks"' : '') + '>Take aboard</button></div></div>';
      return h + '<div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    }
    // // search buttons for the current node
    if (cur.rich) {
      if (x.st.looted[cur.id]) h += '<div class="note">Already searched.</div>';
      else h += '<div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="xsearch" data-how="care"' + (x.air < 1 ? ' disabled' : '') + '>Search carefully (1 air)</button><button class="btn amberbtn" data-act="xsearch" data-how="bold"' + (x.air < 2 ? ' disabled' : '') + ' title="More loot, more risk">Tear it apart (2 air)</button></div>';
    }
    // locked neighbours
    // // cut / hack buttons for locked neighbours
    cur.links.filter((i) => x.nodes[i].lock && x.st.seen[i] && x.st.open[i] !== 1 && x.st.open[i] !== 2).forEach((i) => {
      const t = x.nodes[i], cost = Math.max(1, (t.lock === 2 ? 3 : 2) - (skill('engineering') >= 5 ? 1 : 0));
      h += '<div class="actions" style="margin:6px 0 0"><span class="note">' + esc(nodeName(t)) + (t.lock === 2 ? ': coded lock' : ': jammed') + '</span><button class="btn" data-act="xcut" data-id="' + i + '"' + (x.air <= cost ? ' disabled' : '') + '>Cut (' + cost + ' air)</button><button class="btn" data-act="xhack" data-id="' + i + '"' + (x.air < 2 ? ' disabled' : '') + ' title="Cheaper, but can bite back">Hack (1 air)</button></div>';
    });
    h += '</div>';
    if (enc.survivor && !enc.survivorTaken) h += '<div class="box"><b>' + esc(enc.survivor.name) + '</b> <span class="dim">' + CROLE[enc.survivor.role].label + ' ' + enc.survivor.lvl + '</span><div class="note">Asks to sign on for ' + cr(enc.survivor.wage) + ' a day, no fee.</div><div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="takesurvivor"' + (S.crew.length >= crewCap() ? ' disabled title="No free bunks"' : '') + '>Take aboard</button></div></div>';
    h += '<div class="combatlog">' + x.log.slice(-6).map((l) => esc(l)).join('<br>') + '</div>';
    // // log, then leave or return button
    const back = dist[0] || 0;
    h += '<div class="actions">' + (x.cur === 0 ? '<button class="btn go" data-act="xleave">' + (x.kind === 'wreck' ? 'Cycle out and leave' : 'Lift off') + '</button>' : '<button class="btn" data-act="xback">Return to ' + esc(nodeName(x.nodes[0]).toLowerCase()) + ' (' + back + ' air)</button>') + '</div>';
    return h;
  }

  // ---------- Stashes: bury credits on a barren world ----------

  /**
   * Maximum number of buried credit stashes the player can hold at once. Raising it lets players
   * spread more money across barren worlds.
   */
  const STASH_MAX = 12;
  /**
   * Key for a stash in S.stash: system name + '|' + world name (or id).
   *
   * @param sys - system name
   * @param obj - the wild world object (uses obj.n, else obj.id)
   */
  const stashKey = (sys, obj) => sys + '|' + (obj.n || obj.id);

  /**
   * Daily probability that a stash is discovered.
   *
   * Base 2.5% in pirate space, 0.5% in lawful space, 1.3% elsewhere; a vaulted (deep) stash has a
   * quarter of that.
   *
   * @param sys - system the stash is in
   * @param deep - true for a vaulted cache
   * @returns per-day chance, 0-1
   */
  function stashRisk(sys, deep) {
    let q = sysFaction(sys) === 'pirate' ? 0.025 : isLawful(sys) ? 0.005 : 0.013;
    q *= deep ? 0.25 : 1;
    return q;
  }

  /**
   * Apply the elapsed days since a stash was last tended; maybe lose part of it.
   *
   * Updates s.day to today, then rolls once with chance 1 - (1 - risk)^days, capped at 92%. On a hit
   * removes 40-100% of s.amt and logs it. The stash record is kept even if emptied.
   *
   * @param k - stash key
   * @returns a message to show the player, or '' if nothing happened
   */
  function stashSettle(k) {
    const s = S.stash[k]; if (!s) return '';
    const days = Math.max(0, S.day - s.day);
    s.day = S.day;
    const p = Math.min(0.92, 1 - Math.pow(1 - stashRisk(s.sys, s.deep), days));
    if (days > 0 && rand() < p) {
      const lose = Math.round(s.amt * (0.4 + 0.6 * rand()));
      s.amt -= lose;
      addLog('Your stash on ' + s.world + ' was found by someone: ' + cr(lose) + ' gone.');
      return 'Prospectors found the cache while you were away. ' + cr(lose) + ' is gone' + (s.amt > 0 ? '; ' + cr(s.amt) + ' is left.' : '.');
    }
    return '';
  }

  /**
   * Bury credits on the barren world of the current wild encounter (data-act=stashbury).
   *
   * Only valid in a 'wild' encounter on a named world. A vaulted cache (enc.deep) costs an extra
   * 1,200 credits. Refuses with a toast if funds are short or the stash limit is reached for a new
   * location. Settles any existing stash first, deducts credits, creates or tops up S.stash[key]
   * ({sys, world, amt, day, deep}) and sets enc.note. Saves and re-renders.
   *
   * @param amt - credits to bury (floored; must be positive)
   */
  function stashBury(amt) {
    const e = enc; if (!e || e.type !== 'wild' || !e.obj.n) return;
    const k = stashKey(L.sys, e.obj), deep = !!e.deep;
    const fee = deep ? 1200 : 0;
    amt = Math.floor(amt);
    if (!(amt > 0)) return;
    if (amt + fee > S.credits) return toast('Not enough credits.');
    if (!S.stash[k] && Object.keys(S.stash).length >= STASH_MAX) return toast('You cannot keep track of more than ' + STASH_MAX + ' stashes.');
    const msg = S.stash[k] ? stashSettle(k) : '';
    S.credits -= amt + fee;
    const s = S.stash[k] || (S.stash[k] = { sys: L.sys, world: e.obj.n, amt: 0, day: S.day, deep: false });
    s.amt += amt; s.day = S.day; s.deep = s.deep || deep;
    S.stash[k] = s;
    addLog('Buried ' + cr(amt) + ' on ' + e.obj.n + (deep ? ' (vaulted)' : '') + '.');
    e.note = (msg ? msg + ' ' : '') + 'You bury ' + cr(amt) + ' under the dust' + (deep ? ' in a sealed vault' : '') + '. Stash now holds ' + cr(s.amt) + '.';
    sfx('coin'); save(); renderModal(); renderStats();
  }

  /**
   * Dig up the stash on the current world and add it to S.credits (data-act=stashdig).
   *
   * Settles pending theft first, deletes the stash record, sets enc.note, logs recovery, saves and
   * re-renders.
   */
  function stashDig() {
    const e = enc; if (!e || e.type !== 'wild' || !e.obj.n) return;
    const k = stashKey(L.sys, e.obj), s = S.stash[k]; if (!s) return;
    const msg = stashSettle(k);
    const amt = s.amt; delete S.stash[k];
    S.credits += amt;
    e.note = (msg ? msg + ' ' : '') + (amt > 0 ? 'You dig up ' + cr(amt) + '.' : 'The hole is empty.');
    if (amt > 0) addLog('Recovered ' + cr(amt) + ' from a stash on ' + e.obj.n + '.');
    sfx('coin'); save(); renderModal(); renderStats();
  }

  /**
   * Build the stash box shown in a wild-world encounter.
   *
   * Shows the buried amount and discovery chance, then preset Bury buttons and a vault toggle. Emits
   * data-act: stashdig, stashbury (data-amt) and stashdeep. Bury buttons are disabled when the
   * amount is zero or exceeds spendable credits (which reserves the vault fee when enc.deep is set).
   *
   * @returns HTML string
   */
  function stashHTML() {
    const e = enc, k = stashKey(L.sys, e.obj), s = S.stash[k];
    let h = '<div class="box"><b>Stash</b>';
    if (s) {
      const days = S.day - s.day, p = Math.round(100 * Math.min(0.92, 1 - Math.pow(1 - stashRisk(s.sys, s.deep), days)));
      h += '<div class="note">Buried here: <b class="amber">' + cr(s.amt) + '</b>' + (s.deep ? ' in a vault' : '') + ' · last tended ' + days + ' day' + (days === 1 ? '' : 's') + ' ago · chance it has been found: about ' + p + '%.</div>' +
        '<div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="stashdig">Dig it up</button></div>';
    } else h += '<div class="note">Nobody lives here. Credits buried here wait for you — but prospectors wander. Lawful space is quieter than the lawless reaches.</div>';
    const sc = Math.max(0, S.credits - (e.deep ? 1200 : 0));
    const opts = [[1000, '1,000'], [10000, '10,000'], [50000, '50,000'], [Math.floor(sc * 0.25), '25%'], [Math.floor(sc * 0.5), '50%'], [sc, 'all']];
    h += '<div class="actions" style="margin:6px 0 0">' + opts.map((o) => '<button class="btn sm" data-act="stashbury" data-amt="' + o[0] + '"' + (o[0] > 0 && o[0] <= sc ? '' : ' disabled') + '>Bury ' + o[1] + '</button>').join('') + '</div>' +
      '<div class="actions" style="margin:6px 0 0"><button class="btn sm' + (e.deep ? ' go' : '') + '" data-act="stashdeep">' + (e.deep ? '✓ ' : '') + 'Vaulted cache (+1,200 cr, one quarter the risk)</button></div>';
    if (e.note) h += '<div class="combatlog" style="color:var(--text)">' + esc(e.note) + '</div>';
    return h + '</div>';
  }

  /**
   * Total credits currently buried across all stashes.
   *
   * @returns sum of S.stash[*].amt
   */
  const stashTotal = () => Object.values(S.stash || {}).reduce((t, s) => t + (s.amt || 0), 0);

  /**
   * Build the 'Buried stashes' list for a status panel: world, system, amount, days since tended and
   * estimated discovery chance.
   *
   * Read-only; emits no data-act values.
   *
   * @returns HTML string
   */
  function stashesHTML() {
    const ks = Object.keys(S.stash || {});
    let h = '<h3 class="sec">Buried stashes <span class="dim">(' + ks.length + ' / ' + STASH_MAX + ')</span></h3>';
    if (!ks.length) return h + '<p class="note">None. Land on a barren world to bury credits for later.</p>';
    ks.forEach((k) => {
      const s = S.stash[k], days = S.day - s.day, p = Math.round(100 * Math.min(0.92, 1 - Math.pow(1 - stashRisk(s.sys, s.deep), days)));
      h += '<div class="offer"><div class="otitle">' + esc(s.world) + ' <span class="dim">(' + esc(s.sys) + ')</span></div><div class="sub"><span class="amber">' + cr(s.amt) + '</span>' + (s.deep ? ' · vaulted' : '') + ' · ' + days + 'd since tended · ~' + p + '% found</div></div>';
    });
    return h;
  }

  // ======================================================================
  // 11. WAR FRONTS
  // Wars between factions and pirate skirmishes that change who owns systems.
  // ======================================================================

  // ---------- War fronts and pirate skirmish fronts ----------

  /**
   * Map of system name to its original government type from the static data.
   *
   * Snapshot taken at load before any war changes; applyOwners resets SYS[k].gov to this wherever
   * S.owner has no valid override.
   */
  const BASEGOV = {}; Object.keys(SYS).forEach((k) => { BASEGOV[k] = SYS[k].gov; });

  /**
   * Map of faction id to the government type that faction most commonly uses across the base galaxy.
   *
   * Built by counting governments per faction in BASEGOV (uninhabited excluded). setOwner uses it to
   * give a conquered system a government matching its new owner.
   */
  const GOV_OF = {}; { const cnt = {}; Object.keys(BASEGOV).forEach((k) => { const g = BASEGOV[k]; if (!g || g === 'Uninhabited') return; const f = C.factionOfGov(g); cnt[f] = cnt[f] || {}; cnt[f][g] = (cnt[f][g] || 0) + 1; });
    Object.keys(cnt).forEach((f) => { GOV_OF[f] = Object.keys(cnt[f]).sort((a, b) => cnt[f][b] - cnt[f][a])[0]; }); }

  /**
   * Set of every government type present in the base galaxy; used to validate saved S.owner entries.
   */
  const KNOWN_GOV = new Set(Object.keys(BASEGOV).map((k) => BASEGOV[k]).filter(Boolean));

  /**
   * Apply the saved ownership overrides (S.owner) onto the live SYS table.
   *
   * For each system, sets SYS[k].gov to the saved government if it is a known one, otherwise the
   * base government. Invalidates the cached _depth map. Called from worldInit after load or import.
   */
  function applyOwners() {
    Object.keys(SYS).forEach((k) => { SYS[k].gov = (S.owner && KNOWN_GOV.has(S.owner[k])) ? S.owner[k] : BASEGOV[k]; });
    _depth = null;
  }

  /**
   * Transfer a system to a faction after a war front result.
   *
   * Records the faction's typical government in S.owner[sys], updates SYS[sys].gov and clears the
   * _depth cache. Does nothing for an unknown faction.
   *
   * @param sys - system name
   * @param fid - faction id of the new owner
   */
  function setOwner(sys, fid) {
    const g = GOV_OF[fid]; if (!g) return;
    S.owner[sys] = g; SYS[sys].gov = g; _depth = null;
  }

  /**
   * Find the war or skirmish front located in a system.
   *
   * @param sys - system name
   * @returns the S.fronts entry or null
   */
  const frontAt = (sys) => (S.fronts || []).find((f) => f.sys === sys) || null;

  /**
   * Generate a fresh set of fronts from the current ownership map.
   *
   * Candidates are war fronts (a system bordering a different non-pirate faction) and pirate
   * skirmish fronts (a populated lawful system next to a pirate system). Up to 7 war and 6 skirmish
   * fronts are picked, keeping them spread out (90 ly apart for war, 120 for skirmish), at most one
   * per system and at most 2 per faction pairing. War candidates favour hostile pairings; skirmish
   * ones are ordered by a stable hash. Each front is {sys, kind, a, b, ctl}, where ctl is side a's
   * control, 0-100, starting at 50 (war) or 55 (skirmish).
   *
   * @returns array of front objects; does not modify S
   */
  function genFronts() {
    const out = [], used = {};
    const keys = Object.keys(SYS).sort();
    // // collect candidate war pairs [system, owner, neighbour faction]
    // war: owned system next to an enemy faction's system
    const war = [];
    keys.forEach((k) => {
      const a = sysFaction(k); if (!a || a === 'pirate' || !GOV_OF[a]) return;
      SYS[k].links.forEach((v) => { const b = sysFaction(v); if (b && b !== a && b !== 'pirate' && GOV_OF[b]) war.push([k, a, b]); });
    });
    // // collect candidate pirate skirmish systems
    const pir = [];
    keys.forEach((k) => {
      const a = sysFaction(k); if (!a || !isLawful(k) || !GOV_OF.pirate) return;
      if (SYS[k].links.some((v) => sysFaction(v) === 'pirate') && SYS[k].planets.length) pir.push([k, a, 'pirate']);
    });
    // // pick up to n fronts of a kind, enforcing spacing and pairing limits
    const choose = (list, n, kind) => {
      if (kind !== 'war') list.sort((x, y) => hash('front|' + x[0]) - hash('front|' + y[0]));
      for (const [k, a, b] of list) {
        if (out.filter((f) => f.kind === kind).length >= n) break;
        if (used[k] || out.some((f) => dist(f.sys, k) < (kind === 'war' ? 90 : 120))) continue;
        if (kind === 'war' && out.filter((f) => [f.a, f.b].sort().join('/') === [a, b].sort().join('/')).length >= 2) continue;
        used[k] = 1; out.push({ sys: k, kind, a, b, ctl: kind === 'war' ? 50 : 55 });
      }
    };
    war.sort((x, y) => (relOf(x[1], x[2]) - relOf(y[1], y[2])) + (hash('front|' + x[0]) - hash('front|' + y[0])) * 2);
    // // most hostile pairings first, then choose fronts
    choose(war, 7, 'war'); choose(pir, 6, 'skirmish');
    return out;
  }

  /**
   * Initialise or repair the dynamic world state after a new game, load or import.
   *
   * Ensures S.owner exists, applies it, then reconciles S.fronts with current owners (drops fronts
   * for unknown systems or factions, updates side a to the actual owner, removes fronts with equal
   * sides). Generates new fronts if none remain.
   */
  function worldInit() {
    if (!S.owner) S.owner = {};
    applyOwners();
    // reconcile fronts with current owners (after load/import)
    S.fronts = (S.fronts || []).filter((f) => SYS[f.sys] && FAC[f.a] && FAC[f.b]);
    S.fronts.forEach((f) => { const o = sysFaction(f.sys); if (o && o !== f.a) { if (o === f.b) { f.b = f.a; } f.a = o; } });
    S.fronts = S.fronts.filter((f) => f.a !== f.b);
    if (!S.fronts.length) S.fronts = genFronts();
  }

  /**
   * Move a front's balance and optionally log it.
   *
   * @param f - front object
   * @param d - change in f.ctl (positive favours side a); result clamped to 0-100
   * @param why - optional log text, prefixed with 'Front: '
   */
  function frontShift(f, d, why) {
    f.ctl = clamp(f.ctl + d, 0, 100);
    if (why) addLog('Front: ' + why);
  }

  /**
   * Resolve a front once its balance reaches 0 or 100.
   *
   * No-op while 0 < ctl < 100. War fronts: at 0 the system falls to side b (setOwner), sides swap
   * and ctl resets to 38; at 100 the attacker retakes an adjacent enemy system if one exists (the
   * front moves there and may leave a new front behind) and ctl resets to 62. Skirmish fronts: at 0
   * raiders take the system (side a becomes pirate), at 100 they are driven out. Logs and toasts
   * when the front is within 260 of the player. Clears the _depth cache.
   *
   * @param f - front object, mutated in place
   */
  function frontResolve(f) {
    if (f.ctl > 0 && f.ctl < 100) return;
    const near = dist(S.system, f.sys) < 260;
    if (f.kind === 'war') {
      if (f.ctl <= 0) {
        const lost = f.a, won = f.b;
        setOwner(f.sys, won);
        addLog('Front: ' + f.sys + ' has fallen to the ' + FAC[won].name + '.'); if (near) toast(f.sys + ' falls to the ' + FAC[won].name + '!');
        f.a = won; f.b = lost; f.ctl = 38;
      } else {
        // push the enemy back: take the neighbouring system if one belongs to the attacker
        const nb = SYS[f.sys].links.find((v) => sysFaction(v) === f.b && !frontAt(v));
        f.ctl = 62;
        if (nb) {
          setOwner(nb, f.a);
          addLog('Front: the ' + FAC[f.a].name + ' take ' + nb + ' and the line moves.'); if (near) toast(FAC[f.a].name + ' retake ' + nb + '.');
          const i = S.fronts.indexOf(f); if (i >= 0) S.fronts[i] = { sys: nb, kind: 'war', a: f.a, b: f.b, ctl: 42 };
          const still = SYS[f.sys].links.some((v) => sysFaction(v) === f.b);
          if (still) S.fronts.push({ sys: f.sys, kind: 'war', a: f.a, b: f.b, ctl: 66 });
        }
      }
    } else {
      if (f.ctl <= 0) { setOwner(f.sys, 'pirate'); addLog('Front: raiders overrun ' + f.sys + '.'); if (near) toast('Raiders overrun ' + f.sys + '!'); f.a = 'pirate'; f.b = sysFaction(f.sys) === 'pirate' ? 'republic' : f.b; if (f.b === 'pirate') f.b = 'republic'; f.ctl = 35; }
      else { addLog('Front: the raiders are driven out of ' + f.sys + '.'); f.ctl = 70; }
    }
    _depth = null;
  }

  /**
   * Advance all fronts by a number of days.
   *
   * Each day every front drifts randomly (about plus or minus 3.5, skirmishes slightly toward side
   * a), then resolves; fronts with equal sides are removed, and with fewer than 8 fronts there is a
   * 4% chance per day of adding a new one. Called from the day advance.
   *
   * @param days - whole days to simulate
   */
  function frontDays(days) {
    for (let i = 0; i < days; i++) {
      (S.fronts || []).slice().forEach((f) => {
        f.ctl = clamp(f.ctl + (rand() - 0.5) * 7 + (f.kind === 'skirmish' ? 0.15 : 0), 0, 100);
        frontResolve(f);
      });
      S.fronts = S.fronts.filter((f) => f.a !== f.b);
      if (S.fronts.length < 8 && rand() < 0.04) { const add = genFronts().find((g) => !frontAt(g.sys)); if (add) S.fronts.push(add); }
    }
  }

  /**
   * HTML tug-of-war bar for a front: side a name, control bar, side b name in faction colours.
   *
   * @param f - front object
   * @returns HTML string
   */
  const frontBar = (f) => '<div class="rrow"><span style="color:' + FAC[f.a].color + '">' + esc(FAC[f.a].name) + '</span>' + mbarH(f.ctl, FAC[f.a].color) + '<span style="color:' + FAC[f.b].color + '">' + esc(FAC[f.b].name) + '</span></div>';

  /**
   * HTML box describing a front (war or pirate) with its control bar and an explanation.
   *
   * @param f - front object
   * @returns HTML string; no data-act values
   */
  function frontBox(f) {
    return '<div class="box frontbox"><b style="color:#ff8a5d">' + (f.kind === 'war' ? '⚔ WAR FRONT' : '☠ PIRATE FRONT') + '</b> <span class="dim">· ' + esc(f.sys) + '</span>' +
      frontBar(f) + '<div class="note">' + (f.kind === 'war'
        ? 'The ' + esc(FAC[f.a].name) + ' hold this sector against the ' + esc(FAC[f.b].name) + '. Fleets fight here constantly and stray fire is a risk. Destroy ships or supply a side to tip the balance.'
        : 'Raiders keep hitting this sector and its patrols push back. Kill pirates or supply the defenders to hold it.') + '</div></div>';
  }

  /**
   * Populate the current system with NPC combatants if it contains a front.
   *
   * War fronts get 2-3 warships for each side; skirmish fronts get 3-4 pirates (flagged front) and 2
   * defender warships of side a. All have 2-5 hit points and are non-hostile to the player by
   * default. Called when the local system is generated.
   */
  function spawnFront() {
    const f = frontAt(L.sys); if (!f) return;
    const n = f.kind === 'war' ? rint(2, 3) : rint(2, 3);
    if (f.kind === 'war') {
      for (let i = 0; i < n; i++) {
        [['a', f.a], ['b', f.b]].forEach(([side, fid]) => {
          const w = addNpc('warship', pick(shipsIn(['Light Warship', 'Medium Warship', 'Heavy Warship'])), randomCell(5), { fside: side, fac: fid, hp: rint(3, 5), hostile: false });
          w.hostile = false;
        });
      }
    } else {
      for (let i = 0; i < n + 1; i++) addNpc('pirate', pickWarship(), randomCell(8), { front: true, hp: rint(2, 4) });
      for (let i = 0; i < 2; i++) addNpc('warship', pick(shipsIn(['Light Warship', 'Medium Warship'])), randomCell(5), { fside: 'a', fac: f.a, hp: rint(3, 5), hostile: false });
    }
  }

  /**
   * Which side of a front an NPC fights for.
   *
   * @param n - NPC
   * @returns 'b' for pirates, otherwise the NPC's fside ('a' or 'b'), possibly undefined
   */
  const sideOf = (n) => (n.kind === 'pirate' ? 'b' : n.fside);

  /**
   * Shift the front balance when a front combatant dies.
   *
   * A dead side-a ship pushes ctl down, a side-b ship pushes it up; a player kill counts 7, an NPC
   * kill 2.5. Then calls frontResolve.
   *
   * @param n - the destroyed NPC
   * @param byPlayer - true if the player destroyed it
   */
  function frontKill(n, byPlayer) {
    const f = frontAt(L.sys); if (!f) return;
    const side = sideOf(n); if (!side) return;
    frontShift(f, (side === 'a' ? -1 : 1) * (byPlayer ? 7 : 2.5));
    frontResolve(f);
  }

  /**
   * Run one tick of NPC-vs-NPC fighting in a front system.
   *
   * Fighters are warships and front pirates. Each seeks the nearest foe of the other side within 12
   * cells; warships close in, shoot (addShot) at range 2 and hit 55% of the time for 1 hp, killing
   * via removeNpc and frontKill. Hostile ships chasing the player break off to pursue them instead.
   * Shots near the player can trigger strayFire. Every 14 ticks each side below 3 ships may receive
   * a reinforcement at a jump point at least 5 cells from the player.
   */
  function frontNpcTurn() {
    const f = frontAt(L.sys); if (!f) return;
    const me = S.pos;
    // // who counts as a fighter, then step each one
    const fighter = (q) => q.kind === 'warship' || (q.kind === 'pirate' && q.front);
    // // pick a target and move toward the player or the nearest enemy
    L.npcs.slice().forEach((n) => {
      if (!fighter(n) || (enc && enc.npc === n) || !L.npcs.includes(n)) return;
      const mine = sideOf(n);
      const foes = L.npcs.filter((q) => fighter(q) && sideOf(q) !== mine && !(enc && enc.npc === q));
      const prey = nearestOf(n, foes, 12);
      // // ships hunting the player ignore the battle unless a foe is very close
      const chasing = n.hostile && n.cool <= 0 && cheb(n, me) <= 9 && !S.docked;
      if (n.kind === 'warship' && chasing) { if (cheb(n, me) > 0) stepToward(n, me.x, me.y); return; }
      if (n.kind === 'pirate' && chasing) { if (!prey || cheb(n, prey) > 2) return; }
      // // no target: warships patrol to random cells every other tick
      if (!prey) {
        if (n.kind !== 'warship' || S.ticks % 2) return;
        if (!n.dest || (n.x === n.dest.x && n.y === n.dest.y)) n.dest = randomCell(0);
        stepToward(n, n.dest.x, n.dest.y); return;
      }
      if (cheb(n, prey) > 2) { if (n.kind === 'warship') stepToward(n, prey.x, prey.y); return; }
      // // shoot; 55% chance of a hit that may destroy the target
      addShot(n, prey);
      if (S.pos && !S.docked && cheb(n, me) <= 2 && rand() < 0.2) strayFire();
      if (rand() < 0.55) {
        prey.hp = (prey.hp === undefined ? 3 : prey.hp) - 1;
        if (prey.hp <= 0) {
          if (cheb(prey, me) <= SCAN_RANGE) sfx('boom2', { vol: 0.45 });
          removeNpc(prey, 'is destroyed in the fighting');
          frontKill(prey, false);
        }
      }
    });
    // reinforcements arrive through the jump points
    // // reinforcements arrive through the jump points
    if (S.ticks % 14 === 0 && L.jumps.length) {
      const count = (s) => L.npcs.filter((q) => fighter(q) && sideOf(q) === s).length;
      ['a', 'b'].forEach((s) => {
        if (count(s) < 3 && rand() < 0.5) {
          const j = pick(L.jumps); if (cheb(j, me) <= 4) return;
          if (f.kind === 'war' || s === 'a') addNpc('warship', pick(shipsIn(['Light Warship', 'Medium Warship', 'Heavy Warship'])), { x: j.x, y: j.y }, { fside: s, fac: s === 'a' ? f.a : f.b, hp: rint(3, 5), hostile: false });
          else addNpc('pirate', pickWarship(), { x: j.x, y: j.y }, { front: true, hp: rint(2, 4) });
        }
      });
    }
  }

  /**
   * Hit the player's ship with stray battle fire.
   *
   * Removes about 1.2% of max hull (reduced slightly by luck, minimum 1, never below 1 hull),
   * toasts, plays a sound, and 30% of the time damages a random deck room by 6-16 hp.
   */
  function strayFire() {
    const d = Math.max(1, Math.round(hullMax() * 0.012 * (1 - 0.02 * skill('luck'))));
    S.hull = Math.max(1, S.hull - d);
    toast('Stray fire from the battle clips your hull (−' + d + ').'); sfx('thud', { vol: 0.4 });
    if (rand() < 0.3) { const ids = deckLayout().rooms; const r = pick(ids); rs(r.id).hp = Math.max(0, rs(r.id).hp - rint(6, 16)); }
  }

  /**
   * Sell supplies to one side of the front at the current port (data-act=supply, data-side a or b).
   *
   * Requires being docked in a front system. Uses the held goods among Medical, Equipment, Metal,
   * Industrial, Electronics, Food and Plastic with the largest stock, selling up to 10 t at 130% of
   * local price (plus a trading bonus). Reduces S.cargo and S.paid proportionally, pays credits,
   * shifts the front toward the chosen side, raises that faction's reputation and lowers the
   * other's, awards XP, resolves the front, saves and renders.
   *
   * @param side - 'a' or 'b'
   */
  function supplyFront(side) {
    const f = frontAt(S.system); if (!f || !S.docked) return;
    const goods = ['Medical', 'Equipment', 'Metal', 'Industrial', 'Electronics', 'Food', 'Plastic'].filter((c) => (S.cargo[c] || 0) > 0 && COMS[c]);
    if (!goods.length) { sfx('deny'); return toast('You have no suitable supplies aboard (Medical, Equipment, Metal, Industrial, Electronics, Food, Plastic).'); }
    goods.sort((a, b) => (S.cargo[b] || 0) - (S.cargo[a] || 0));
    const com = goods[0], n = Math.min(S.cargo[com], 10);
    const avg = (S.paid[com] || 0) / S.cargo[com];
    const pay = Math.round(price(com) * 1.3 * n * (1 + 0.006 * skill('trading')));
    S.cargo[com] -= n; S.paid[com] = Math.max(0, (S.paid[com] || 0) - avg * n); if (S.cargo[com] <= 0) { delete S.cargo[com]; delete S.paid[com]; }
    S.credits += pay; sfx('coin');
    const fid = side === 'a' ? f.a : f.b;
    frontShift(f, (side === 'a' ? 1 : -1) * (3 + n * 0.8));
    repChange(fid, 3 + n * 0.3, 'supplies', true); repChange(side === 'a' ? f.b : f.a, -2, '', true);
    gainXp(n * 3, 'front supply');
    addLog('Supplied ' + n + ' t of ' + com + ' to the ' + FAC[fid].name + ' war effort: ' + cr(pay) + '.');
    toast('Delivered ' + n + ' t of ' + com + ' for ' + cr(pay) + '.');
    frontResolve(f); save(); renderAll();
  }

  /**
   * Build the bar's front-supply contract for this planet and 4-day period, or null.
   *
   * Chooses among the nearest (within 5 jumps) fronts with planets, a side, and a destination planet
   * using seeded randomness keyed to planet and day/4, so the offer is stable between visits. Cargo
   * is 8-30 t of Equipment; reward scales with tonnage, distance, jumps and trading skill. The
   * returned mission has a front field {sys, side} and the id 0 is replaced on acceptance.
   *
   * @returns mission object or null if no valid front or the side is pirate
   */
  function frontOffer() {
    if (!S.fronts || !S.fronts.length) return null;
    const reach = jumpsFrom(S.system, 5);
    const cand = S.fronts.filter((f) => reach[f.sys] != null && SYS[f.sys].planets.length).sort((x, y) => reach[x.sys] - reach[y.sys]);
    if (!cand.length) return null;
    const seed = S.planet + '|' + Math.floor(S.day / 4) + '|front';
    const f = cand[Math.floor(seeded(seed, 'f') * Math.min(3, cand.length))];
    const side = seeded(seed, 's') < 0.5 ? 'a' : 'b', fid = side === 'a' ? f.a : f.b;
    if (!FAC[fid] || fid === 'pirate') return null;
    const planet = seededPick(SYS[f.sys].planets, seed, 'pl');
    const rd = routeDistance(S.system, f.sys);
    const tons = clamp(8 + Math.floor(seeded(seed, 't') * 22), 8, Math.max(8, Math.min(30, cargoCap())));
    const reward = Math.round((tons * 85 + rd.d * tons * 0.8 + 2600 * rd.j) * (1 + 0.03 * skill('trading')) * 1.5);
    return { id: 0, type: 'cargo', giver: FAC[fid].name + ' quartermaster', role: 'trader', fac: fid, from: { sys: S.system, planet: S.planet }, state: 'active',
      title: 'Front supply: ' + tons + ' t to ' + f.sys, com: 'Equipment', tons, hold: tons, reward, deadline: S.day + Math.ceil(rd.days * 1.7) + 4, to: { sys: f.sys, planet },
      front: { sys: f.sys, side }, desc: 'Run ' + tons + ' t of war supplies to ' + planet + ' (' + f.sys + '), ' + rd.j + ' jump' + (rd.j > 1 ? 's' : '') + ', for the ' + FAC[fid].name + '. Fleets are fighting there. Delivery pushes the front your way.' };
  }

  /**
   * Accept the bar's front contract (data-act=acceptfront).
   *
   * Checks it is not already taken (S.bar.fronttaken), the contract limit and free hold space, then
   * assigns a mission id, adds it to S.missions, saves and renders.
   */
  function acceptFront() {
    const m = frontOffer(); if (!m) return;
    const key = S.planet + '|' + Math.floor(S.day / 4);
    if (S.bar.fronttaken === key) return toast('That contract is already taken.');
    if (S.missions.length >= MAX_MISSIONS) { sfx('deny'); return toast('You can only hold ' + MAX_MISSIONS + ' contracts at once.'); }
    if (m.hold > cargoFree()) { sfx('deny'); return toast('You need ' + m.hold + ' t of free hold for this job.'); }
    m.id = S.mid++; S.missions.push(m); S.bar.fronttaken = key;
    sfx('accept'); addLog('Accepted: ' + m.title + ' (' + cr(m.reward) + ').'); toast('Contract accepted.'); save(); renderAll();
  }

  /**
   * Apply a completed front supply mission to the front balance.
   *
   * Shifts the front 14 points toward the mission's chosen side and resolves it. Does nothing for
   * missions without a front field.
   *
   * @param m - the completed mission
   */
  function frontMissionDone(m) {
    if (!m.front) return;
    const f = frontAt(m.front.sys);
    if (f) { frontShift(f, (m.front.side === 'a' ? 1 : -1) * 14); frontResolve(f); }
  }

  /**
   * Build the bar's 'Front command' box showing the current supply contract.
   *
   * Emits data-act=acceptfront via abtn unless the contract has been taken.
   *
   * @returns HTML string, or '' if no offer
   */
  function barFrontHTML() {
    const m = frontOffer(); if (!m) return '';
    const taken = S.bar.fronttaken === S.planet + '|' + Math.floor(S.day / 4);
    return '<div class="box frontbox"><b style="color:#ff8a5d">⚔ Front command</b> <span class="dim">· ' + esc(m.giver) + '</span><div class="offer"><div class="otitle">' + esc(m.title) + '</div><div class="odesc">' + esc(m.desc) + '</div>' +
      '<div class="note">Pay ' + cr(m.reward) + ' · due day ' + m.deadline + ' · ' + m.hold + ' t of hold</div>' + (taken ? '<span class="note">Taken.</span>' : abtn('go', 'acceptfront', {}, 'Accept')) + '</div></div>';
  }

  /**
   * Build the port panel for a front system: front status box plus the Supply the front box.
   *
   * Emits data-act=supply with data-side 'a' and 'b' (the pirate side button is disabled).
   *
   * @returns HTML string, or '' if the current system has no front
   */
  function frontPortHTML() {
    const f = frontAt(S.system); if (!f) return '';
    return frontBox(f) + '<div class="box"><b>Supply the front</b><div class="note">Sell up to 10 t of Medical, Equipment, Metal, Industrial, Electronics, Food or Plastic to a side at 130% of the local price. It tips the balance and earns their goodwill.</div><div class="pill-row" style="margin:6px 0 0">' +
      abtn('go', 'supply', { side: 'a' }, 'Supply ' + esc(FAC[f.a].name)) + abtn('amberbtn', 'supply', { side: 'b' }, 'Supply ' + esc(FAC[f.b].name), f.b === 'pirate') + '</div></div>';
  }

  // ======================================================================
  // 12. CREW, THE DECK, MORALE AND UPKEEP
  // Crew members, the top-down ship deck, damage and repair, hiring, morale,
  // capital-ship manning, random failures and auto-management.
  // ======================================================================

  // ---------- Crew constants ----------

  /**
   * Crew role definitions from content data (label, blurb, fav room types, and so on), keyed by role
   * id such as engineer, medic, marine.
   *
   * Alongside it TRAIT holds crew traits (wage multiplier, note) and RTYPE holds deck room types
   * (label, power flag, crew capacity).
   */
  const CROLE = C.CREW_ROLES, TRAIT = C.TRAITS, RTYPE = C.ROOM_TYPES;
  /**
   * Size class of a ship by hull points: 1 (<500), 2 (<1400), 3 (<3000), 4 (<6500), 5 above.
   *
   * Drives deck layout and crew capacity.
   *
   * @param nm - ship name key in SHIPS (unknown defaults to hull 400)
   * @returns integer 1-5
   */
  const shipSize = (nm) => { const h = (SHIPS[nm] || {}).hull || 400; return h < 500 ? 1 : h < 1400 ? 2 : h < 3000 ? 3 : h < 6500 ? 4 : 5; };
  /**
   * Maximum crew the current ship can carry (bunks).
   *
   * Base is 1 + size class + crew rating / 6, clamped to 2-16. For ships with a minimum crew
   * (capital ships) it is raised to that minimum plus 50%, up to 80.
   *
   * @returns integer
   */
  const crewCap = () => { const base = clamp(1 + shipSize(S.ship) + Math.floor(((ship().crew) || 0) / 6), 2, 16), m = minCrew(); return m ? Math.min(80, Math.max(base, m + Math.ceil(m * 0.5))) : base; };

  // ---------- Deck layout ----------

  /** Cache of computed deck layouts keyed by ship name and slot counts; used by deckLayout. */
  const layoutCache = {};

  /**
   * Compute the top-down ship deck: the rooms and their rectangles.
   *
   * Rooms depend on ship size and installed slot counts: a centre column (bridge, system rooms,
   * quarters, medbay, reactor, cargo, engine) and side columns (shield, weapons, utilities, plating)
   * alternated left and right. Rectangles are fractions 0-1 of the deck with a small gap. Each room
   * has an id, type, optional slot [slotType, index], and x/y/w/h. Cached in layoutCache.
   *
   * @returns {rooms, size, byId}
   */
  function deckLayout() {
    const cnt = {}; SLOT_TYPES.forEach((t) => { cnt[t] = S.slots[t].length; });
    const key = S.ship + '|' + SLOT_TYPES.map((t) => cnt[t]).join('');
    if (layoutCache[key]) return layoutCache[key];
    const size = shipSize(S.ship);
    // // centre column: bridge, system rooms, crew and core rooms by ship size
    const center = [{ id: 'br', type: 'bridge' }];
    for (let i = 0; i < cnt.system; i++) center.push({ id: 's' + i, type: 'sys', slot: ['system', i] });
    if (size >= 2) center.push({ id: 'q0', type: 'quarters' });
    if (size >= 3) center.push({ id: 'm0', type: 'medbay' });
    center.push({ id: 'rx', type: 'reactor' });
    if (size >= 2) center.push({ id: 'cg', type: 'cargo' });
    center.push({ id: 'e0', type: 'engine', slot: ['engine', 0] });
    // // side rooms: shield, weapons, utilities and plating, split alternately left and right
    const side = [{ id: 'sh0', type: 'shield', slot: ['shield', 0] }];
    for (let i = 0; i < cnt.weapon; i++) side.push({ id: 'w' + i, type: 'weapon', slot: ['weapon', i] });
    for (let i = 0; i < cnt.utility; i++) side.push({ id: 'u' + i, type: 'util', slot: ['utility', i] });
    for (let i = 0; i < cnt.plating; i++) side.push({ id: 'p' + i, type: 'armor', slot: ['plating', i] });
    const left = side.filter((_, i) => i % 2 === 0), right = side.filter((_, i) => i % 2 === 1);
    // // lay out three columns of equal-height rooms
    const rooms = [], g = 0.012;
    const col = (list, x0, x1) => list.forEach((r, i) => {
      const h = 1 / list.length;
      rooms.push(Object.assign({}, r, { x: x0 + g, y: i * h + g, w: x1 - x0 - 2 * g, h: h - 2 * g }));
    });
    col(left, 0.0, 0.31); col(center, 0.31, 0.69); col(right, 0.69, 1.0);
    return (layoutCache[key] = { rooms, size, byId: Object.fromEntries(rooms.map((r) => [r.id, r])) });
  }

  /**
   * Starting power level for a room type: 1 if it uses power, else 0.
   *
   * @param type - room type key
   */
  const defaultPw = (type) => (RTYPE[type].power ? 1 : 0);

  /**
   * Make S.deck consistent with the current ship layout and return it.
   *
   * Resets the deck when the ship changed, adds default state ({hp: 100, pw, br: 0}) for new rooms,
   * deletes state for rooms that no longer exist, resets the captain post if missing, and clears
   * invalid crew posts. S.deck is {ship, r: {roomId: {hp, pw, br}}, cap}, where hp is 0-100
   * integrity, pw is power level 0-3 and br is breach count 0-3.
   *
   * @returns S.deck
   */
  function ensureDeck() {
    const lay = deckLayout();
    if (!S.deck || S.deck.ship !== S.ship) S.deck = { ship: S.ship, r: {}, cap: 'br' };
    lay.rooms.forEach((rm) => { if (!S.deck.r[rm.id]) S.deck.r[rm.id] = { hp: 100, pw: defaultPw(rm.type), br: 0 }; });
    Object.keys(S.deck.r).forEach((id) => { if (!lay.byId[id]) delete S.deck.r[id]; });
    if (!lay.byId[S.deck.cap]) S.deck.cap = 'br';
    (S.crew || []).forEach((c) => { if (c.post && !lay.byId[c.post]) c.post = null; });
    return S.deck;
  }

  /**
   * Runtime state ({hp, pw, br}) of a deck room by id; creates the deck if needed.
   *
   * @param id - room id
   * @returns state object or undefined
   */
  const rs = (id) => ensureDeck().r[id];

  // ---------- Crew posts and room bonuses ----------

  /**
   * Crew effectiveness multiplier from health: 0 below 30 hp, 0.5 below 60, else 1.
   *
   * @param c - crew member
   */
  const healthyMul = (c) => (c.hp < 30 ? 0 : c.hp < 60 ? 0.5 : 1);

  /**
   * Who is staffing a room.
   *
   * @param roomId - room id
   * @returns {crew: crew members posted there, cap: true if the captain is stationed there}
   */
  function occupants(roomId) {
    const D = ensureDeck(), out = (S.crew || []).filter((c) => c.post === roomId);
    return { crew: out, cap: D.cap === roomId };
  }

  /**
   * Efficiency bonus a room gets from its staff, as a fraction capped at 0.6.
   *
   * Each posted crew member adds 0.08 + 0.045 per level when the room type is a favourite of their
   * role (0.03 otherwise), scaled by health. The captain adds 0.06 + 0.02 per relevant skill
   * (gunnery for weapons, piloting or tactics for bridge, piloting for engine, diplomacy for
   * quarters and medbay, engineering otherwise).
   *
   * @param rm - room from deckLayout
   * @returns bonus, 0-0.6
   */
  function crewBonus(rm) {
    const o = occupants(rm.id), fav = (r) => CROLE[r.role].fav.includes(rm.type);
    let b = 0;
    o.crew.forEach((c) => { b += (fav(c) ? 0.08 + 0.045 * c.lvl + (c.trait === 'greedy' ? 0.02 : 0) : 0.03) * healthyMul(c); });
    if (o.cap) {
      const sk = rm.type === 'weapon' ? skill('gunnery') : rm.type === 'bridge' ? Math.max(skill('piloting'), skill('tactics')) :
        rm.type === 'engine' ? skill('piloting') : rm.type === 'quarters' || rm.type === 'medbay' ? skill('diplomacy') : skill('engineering');
      b += 0.06 + 0.02 * sk;
    }
    return Math.min(0.6, b);
  }

  /**
   * All deck rooms of one type.
   *
   * @param type - room type such as 'weapon', 'engine', 'shield'
   */
  const roomsOf = (type) => deckLayout().rooms.filter((r) => r.type === type);

  /**
   * Total power currently allocated to engine, weapon and shield rooms (sum of their pw levels).
   */
  function powerDraw() { let t = 0; roomsOf('engine').concat(roomsOf('weapon'), roomsOf('shield')).forEach((r) => { t += rs(r.id).pw; }); return t; }

  /**
   * Reactor output: the power the ship can supply to its rooms.
   *
   * Base scales with the number of power-using rooms and ship size, scaled by reactor condition (hp,
   * breaches, crew bonus) and by installed power parts (partSum2('power')). Minimum 1.
   *
   * @returns integer power units
   */
  function powerCap() {
    const lay = deckLayout(), nPow = lay.rooms.filter((r) => RTYPE[r.type].power).length;
    const rx = lay.byId.rx, st = rs('rx');
    const e = (st.hp / 100) * (1 - 0.2 * st.br) * (1 + crewBonus(rx) * 0.5);
    return Math.max(1, Math.floor((nPow + 2 + lay.size) * (0.4 + 0.6 * Math.min(1.3, e)) + partSum2('power')));
  }

  /**
   * Power shortfall factor: capacity / draw when draw exceeds capacity, otherwise 1. Multiplies
   * effectiveness of powered rooms.
   */
  const brownout = () => { const d = powerDraw(), c = powerCap(); return d > c ? c / d : 1; };
  /**
   * Effectiveness multiplier by power level 0-3 for a powered room (0 off, 1 normal, 1.25, 1.45).
   */
  const PW_F = [0, 1, 1.25, 1.45];

  /**
   * Overall efficiency multiplier of a room.
   *
   * Product of integrity (hp/100), breach penalty (20% per breach), power factor (PW_F and brownout,
   * powered rooms only), crew bonus, and the capital-ship manning multiplier. Used by groupEff and
   * combat.
   *
   * @param rm - room from deckLayout
   * @returns number, 1 is nominal
   */
  function roomEff(rm) {
    const st = rs(rm.id);
    const pwF = RTYPE[rm.type].power ? PW_F[st.pw] * brownout() : 1;
    return Math.max(0, (st.hp / 100) * (1 - 0.2 * st.br) * pwF * (1 + crewBonus(rm)) * manningMul());
  }

  /**
   * Mean efficiency of all rooms of a type.
   *
   * Returns 1 if there is no state or no rooms. With filledOnly, empty equipment slots are ignored.
   *
   * @param type - room type
   * @param filledOnly - skip rooms whose slot has no installed item
   * @returns average roomEff
   */
  function groupEff(type, filledOnly) {
    if (!S || !S.crew || !S.slots) return 1;
    let rooms = roomsOf(type);
    if (filledOnly) rooms = rooms.filter((r) => !r.slot || S.slots[r.slot[0]][r.slot[1]]);
    if (!rooms.length) return 1;
    return rooms.reduce((t, r) => t + roomEff(r), 0) / rooms.length;
  }

  /** Crew members fit for duty (hp of 30 or more). */
  const crewHealthy = () => (S.crew || []).filter((c) => c.hp >= 30);

  /**
   * Boarding and defence strength of the crew.
   *
   * Each healthy crew member adds 0.6 + 0.15 per level, marines add a further 1 + 0.25 per level,
   * plus crewArms() for gear. Returns 0 before the state exists.
   */
  const crewStrength = () => (S && S.crew ? crewHealthy().reduce((t, c) => t + 0.6 + 0.15 * c.lvl + (c.role === 'marine' ? 1 + 0.25 * c.lvl : 0), 0) + crewArms() : 0);

  /**
   * Fraction of crew still fit, counting the captain as one fit person.
   *
   * @returns 0-1
   */
  const crewFrac = () => { const all = (S.crew || []).length + 1, ok = crewHealthy().length + 1; return ok / all; };

  /**
   * Efficiency of the ship's key systems derived from the deck.
   *
   * @returns {weapons, shield, engine, bridge, armor}, each a groupEff value (1 is nominal)
   */
  const deckFx = () => ({
    weapons: groupEff('weapon', true), shield: groupEff('shield'), engine: groupEff('engine'),
    bridge: groupEff('bridge'), armor: groupEff('armor', true)
  });

  /**
   * Copy deck efficiency into the player's combat system gauges.
   *
   * In a battle encounter sets enc.bt.meSys.weapons and engines from deckFx and crew from crewFrac,
   * each as integer percent 0-100. No-op outside battle.
   */
  function syncMeSys() {
    if (!enc || !enc.bt) return;
    const f = deckFx(), m = enc.bt.meSys;
    m.weapons = clamp(Math.round(f.weapons * 100), 0, 100);
    m.engines = clamp(Math.round(f.engine * 100), 0, 100);
    m.crew = clamp(Math.round(crewFrac() * 100), 0, 100);
  }

  // ---------- Damage, breaches and repair ----------

  /**
   * Add a hull breach to a room (max 3).
   *
   * @param roomId - room id
   * @param note - unused
   * @returns message text such as 'Hull breach in the engine!', or '' if the room is unknown
   */
  function deckBreach(roomId, note) {
    const st = rs(roomId); if (!st) return '';
    st.br = Math.min(3, st.br + 1);
    return 'Hull breach in the ' + RTYPE[deckLayout().byId[roomId].type].label.toLowerCase() + '!';
  }

  /**
   * Damage everyone posted in a room, killing those reduced to 0 hp.
   *
   * Each loses about amount * 0.6-1.4 hp. Dead crew are removed from S.crew and logged.
   *
   * @param roomId - room id
   * @param amount - base damage
   * @returns text appended to combat messages (deaths, badly hurt)
   */
  function hurtCrew(roomId, amount) {
    let msg = '';
    (S.crew || []).slice().forEach((c) => {
      if (c.post !== roomId) return;
      c.hp -= Math.round(amount * (0.6 + 0.8 * rand()));
      if (c.hp <= 0) { msg += ' ' + c.name + ' is lost.'; addLog(c.name + ' (' + CROLE[c.role].label + ') was killed.'); S.crew = S.crew.filter((x) => x !== c); }
      else if (c.hp < 30) msg += ' ' + c.name + ' is badly hurt.';
    });
    return msg;
  }

  /**
   * Apply an enemy hit that got past shields to a deck room.
   *
   * The targeted area (weapons, engines, crew, hull or any) narrows the candidate rooms; armour
   * rooms are skipped half the time on a generic hit. Damage to the room scales with the
   * remaining-hit fraction and engineering skill (3-60 hp). May add a breach and hurt posted crew.
   * Calls syncMeSys.
   *
   * @param rest - damage that got through
   * @param area - 'weapons' | 'engines' | 'crew' | 'hull' or other
   * @returns combat log text
   */
  function deckHit(rest, area) {
    const lay = deckLayout(), D = ensureDeck(), frac = rest / hullMax();
    const types = area === 'weapons' ? ['weapon'] : area === 'engines' ? ['engine'] : area === 'crew' ? ['quarters', 'medbay', 'bridge'] : null;
    let pool = types ? lay.rooms.filter((r) => types.includes(r.type)) : lay.rooms.filter((r) => r.type !== 'armor' || rand() < 0.5);
    if (!pool.length) pool = lay.rooms;
    const room = pick(pool.concat(pool.filter((r) => r.type === 'reactor' ? false : true)));
    const st = D.r[room.id];
    const dmg = clamp(frac * 260 * (area === 'hull' ? 0.65 : 1) * (0.6 + 0.8 * rand()) * (1 - 0.03 * skill('engineering')), 3, 60);
    st.hp = Math.max(0, st.hp - dmg);
    let msg = RTYPE[room.type].label + ' takes damage (' + Math.round(st.hp) + '%).';
    if (rand() < clamp(0.08 + frac * 2.4, 0, 0.65)) msg = deckBreach(room.id) + ' ' + msg;
    msg += hurtCrew(room.id, clamp(frac * 220, 4, 30));
    syncMeSys();
    return msg;
  }

  /**
   * The room most in need of repair (score = missing hp + 40 per breach), or null if all are intact.
   */
  const worstRoom = () => {
    const lay = deckLayout(), D = ensureDeck();
    let best = null, bs = 0;
    lay.rooms.forEach((r) => { const st = D.r[r.id], s = (100 - st.hp) + st.br * 40; if (s > bs) { bs = s; best = r; } });
    return best;
  };

  /**
   * Restore hit points to a room, capped at 100.
   *
   * @param id - room id
   * @param hp - amount to add
   */
  function repairRoom(id, hp) { const st = rs(id); if (!st) return; st.hp = Math.min(100, st.hp + hp); }

  /**
   * Remove one breach from a room.
   *
   * @param id - room id
   * @returns true if a breach was patched
   */
  function patchRoom(id) { const st = rs(id); if (st && st.br > 0) { st.br--; return true; } return false; }

  /** True if any deck room has less than full hp or a breach. */
  const damaged = () => deckLayout().rooms.some((r) => { const st = rs(r.id); return st.hp < 100 || st.br > 0; });

  /**
   * Damage-control strength: 1 + tool bonus + 12% per engineering skill + 12% per level of each fit
   * engineer.
   *
   * Multiplies repair amounts and patch chances.
   *
   * @param id - room id (unused)
   */
  function hands(id) { return 1 + gTool('hands') + 0.12 * skill('engineering') + (S.crew || []).filter((c) => c.role === 'engineer' && c.hp >= 30).reduce((t, c) => t + 0.12 * c.lvl, 0); }

  /**
   * Manual deck repair or breach patch on one room (UI click on the deck).
   *
   * Patching succeeds with chance 55% * hands, clamped 25-97%. Repair restores 22 * hands hp.
   * Rejected with a toast when there is nothing to fix. During a pirate battle it takes a combat
   * turn (afterAction); in other encounters it is ignored; otherwise it advances 1 tick, saves and
   * renders.
   *
   * @param id - room id
   * @param patch - true to patch a breach, false to repair hp
   */
  function doRepair(id, patch) {
    if (enc && enc.type !== 'pirate') return;
    const st = rs(id); if (!st) return;
    if (patch) {
      if (st.br <= 0) return toast('No breach to patch here.');
      const ok = rand() < clamp(0.55 * hands(id), 0.25, 0.97);
      if (ok) { patchRoom(id); toast('Breach patched.'); sfx('clink'); } else toast('The patch will not hold. Try again.');
    } else {
      if (st.hp >= 100) return toast('Already in good repair.');
      repairRoom(id, 22 * hands(id)); sfx('clink');
    }
    if (enc && enc.type === 'pirate') { syncMeSys(); afterAction(); return; }
    advance(1); save(); renderAll();
  }

  /**
   * Change a room's power level by one step (UI click).
   *
   * Clamped 0-3. Raising is refused with a toast if total draw would exceed powerCap. Saves and
   * re-renders the panel.
   *
   * @param id - room id (must be a powered type)
   * @param d - +1 or -1
   */
  function setPower(id, d) {
    const st = rs(id), rm = deckLayout().byId[id];
    if (!st || !RTYPE[rm.type].power) return;
    const v = clamp(st.pw + d, 0, 3);
    if (v === st.pw) return;
    if (d > 0 && powerDraw() + 1 > powerCap()) { sfx('deny'); return toast('The reactor is maxed out: take power from another system first.'); }
    st.pw = v; sfx('ui'); save(); renderPanel();
  }

  /**
   * Power presets: functions mapping a room to its target power level for balanced, offense (weapons
   * 2), defense (shields 3) and evasion (engines 3). Used by applyPreset.
   */
  const PRESETS = {
    balanced: (r) => 1,
    offense: (r) => (r.type === 'weapon' ? 2 : r.type === 'engine' ? 1 : 1),
    defense: (r) => (r.type === 'shield' ? 3 : 1),
    evasion: (r) => (r.type === 'engine' ? 3 : 1)
  };

  /**
   * Redistribute reactor power using a preset.
   *
   * Resets all powered rooms to 1, then gives extra power round-robin to rooms the preset wants
   * raised until it reaches the preset level or the reactor limit.
   *
   * @param name - key of PRESETS
   * @param quiet - if true, skip sound, save and re-render
   */
  function applyPreset(name, quiet) {
    const f = PRESETS[name]; if (!f) return;
    const lay = deckLayout(), D = ensureDeck();
    lay.rooms.filter((r) => RTYPE[r.type].power).forEach((r) => { D.r[r.id].pw = 1; });
    // hand out extra power up to the reactor limit, round-robin among rooms that want more
    const want = lay.rooms.filter((r) => RTYPE[r.type].power && f(r) > 1);
    let guard = 40;
    while (guard-- > 0 && powerDraw() < powerCap()) {
      let any = false;
      want.forEach((r) => { if (D.r[r.id].pw < f(r) && powerDraw() < powerCap()) { D.r[r.id].pw++; any = true; } });
      if (!any) break;
    }
    if (!quiet) { sfx('ui'); save(); renderPanel(); }
  }

  /**
   * Battle action: divert power to a system type (weapons, shields or engines).
   *
   * Raises the lowest-powered room of that type by one level (max 3). If the reactor is at capacity,
   * takes one level from the highest-powered other room. Logs, syncs, plays a sound and ends the
   * turn via afterAction.
   *
   * @param kind - 'weapons' | 'shields' | 'engines'
   */
  function btPower(kind) {
    if (!btReady()) return;
    const map = { weapons: 'weapon', shields: 'shield', engines: 'engine' }, type = map[kind];
    const lay = deckLayout(), D = ensureDeck();
    const mine = lay.rooms.filter((r) => r.type === type).sort((a, b) => D.r[a.id].pw - D.r[b.id].pw)[0];
    if (!mine) return;
    if (D.r[mine.id].pw >= 3) { logB('That system is already at full power.'); return renderModal(); }
    if (powerDraw() >= powerCap()) {
      const donors = lay.rooms.filter((r) => RTYPE[r.type].power && r.type !== type && D.r[r.id].pw > 1).sort((a, b) => D.r[b.id].pw - D.r[a.id].pw);
      if (!donors.length) { logB('No spare power to divert.'); return renderModal(); }
      D.r[donors[0].id].pw--;
    }
    D.r[mine.id].pw++;
    logB('Power diverted to ' + RTYPE[type].label.toLowerCase() + 's.');
    syncMeSys(); sfx('pulse', { vol: 0.4 });
    afterAction();
  }

  /**
   * Battle action: fix the most damaged room (breach first, otherwise repair 22 * hands hp).
   *
   * Ends the battle turn via afterAction.
   */
  function btDamageControl() {
    if (!btReady()) return;
    const r = worstRoom();
    if (!r) { logB('Nothing needs repair.'); return renderModal(); }
    const st = rs(r.id);
    if (st.br > 0) { const ok = rand() < clamp(0.55 * hands(r.id), 0.25, 0.97); if (ok) patchRoom(r.id); logB(ok ? 'Damage control seals the ' + RTYPE[r.type].label.toLowerCase() + ' breach.' : 'The breach patch fails.'); }
    else { repairRoom(r.id, 22 * hands(r.id)); logB('Crews restore the ' + RTYPE[r.type].label.toLowerCase() + '.'); }
    syncMeSys(); sfx('clink', { vol: 0.5 });
    afterAction();
  }

  // ---------- Per-turn and per-day upkeep ----------

  /**
   * Per-tick deck upkeep while travelling or in encounters.
   *
   * Breaches slowly drain hull (down to 15% of max) when not docked, and a cargo hold breach vents 1
   * t of cargo every 6 ticks. Fit engineers repair their post or the worst room and sometimes seal
   * breaches; fit medics heal the crew (faster in quarters or medbay).
   */
  function deckTick() {
    if (!S.crew || S.docked) { /* docked: crews work on the ship for free in dock services, nothing leaks */ }
    const lay = deckLayout(), D = ensureDeck();
    // // breaches leak hull and cargo while underway
    let br = 0; lay.rooms.forEach((r) => { br += D.r[r.id].br; });
    if (br > 0 && !S.docked) {
      const floor = hullMax() * 0.15;
      if (S.hull > floor) S.hull = Math.max(floor, S.hull - hullMax() * 0.0025 * br);
      if (D.r.cg && D.r.cg.br > 0 && S.ticks % 6 === 0) {
        const have = Object.keys(S.cargo).filter((c) => S.cargo[c] > 0);
        if (have.length) { const c = pick(have); S.cargo[c] -= 1; if (S.cargo[c] <= 0) { delete S.cargo[c]; delete S.paid[c]; } toast('Cargo vents through the hold breach (-1 t ' + c + ').'); }
      }
    }
    // // engineers repair, medics heal
    (S.crew || []).forEach((c) => {
      if (c.hp < 30) return;
      if (c.role === 'engineer') {
        const post = c.post && D.r[c.post] && (D.r[c.post].hp < 100 || D.r[c.post].br) ? c.post : (worstRoom() || {}).id;
        if (post) {
          repairRoom(post, 1.2 + 0.5 * c.lvl);
          if (D.r[post].br > 0 && rand() < 0.07 + 0.035 * c.lvl) { patchRoom(post); toast(c.name + ' seals a breach in the ' + RTYPE[lay.byId[post].type].label.toLowerCase() + '.'); }
        }
      }
      if (c.role === 'medic') (S.crew || []).forEach((o) => { if (o.hp < 100) o.hp = Math.min(100, o.hp + (c.post === 'm0' || c.post === 'q0' ? 3.5 : 1.5) * (0.6 + 0.2 * c.lvl)); });
    });
  }

  /**
   * Daily crew effects over days of travel or rest.
   *
   * Engineers repair every room and may remove breaches, all crew recover health (more with medics),
   * then wages and morale are processed via payWages.
   *
   * @param days - whole days elapsed
   */
  function crewDays(days) {
    if (!S.crew) return;
    const lay = deckLayout(), D = ensureDeck();
    const eng = S.crew.filter((c) => c.role === 'engineer' && c.hp >= 30), med = S.crew.filter((c) => c.role === 'medic' && c.hp >= 30);
    lay.rooms.forEach((r) => {
      const st = D.r[r.id];
      eng.forEach((c) => { st.hp = Math.min(100, st.hp + 9 * c.lvl * days); if (st.br > 0 && rand() < 0.45 * days) st.br--; });
    });
    S.crew.forEach((c) => { if (c.hp < 100) c.hp = Math.min(100, c.hp + days * (4 + med.reduce((t, m) => t + 4 * m.lvl, 0))); });
    payWages(days);
  }

  /** Daily wage bill in credits (slaves are unpaid). */
  const totalWage = () => (S.crew || []).reduce((t, c) => t + (c.slave ? 0 : c.wage), 0);

  /**
   * Run morale and wage processing for a number of days.
   *
   * Each day runs moraleDay, msgDay and slaveDays, then pays totalWage from S.credits (crew loyalty
   * +2). If the player cannot pay, loyalty drops (6 for loyal crew, 16 otherwise), morale takes a
   * loss, and crew whose loyalty reaches 0 quit.
   *
   * @param days - whole days
   */
  function payWages(days) {
    for (let i = 0; i < days; i++) { moraleDay(); msgDay(); }
    if (!S.crew || !S.crew.length) return;
    for (let d = 0; d < days; d++) {
      slaveDays(1);
      const w = totalWage();
      if (S.credits >= w) { S.credits -= w; S.crew.forEach((c) => { if (!c.slave) c.loy = Math.min(100, c.loy + 2); }); }
      else {
        S.crew.forEach((c) => { if (!c.slave) c.loy -= c.trait === 'loyal' ? 6 : 16; });
        toast('You cannot make payroll: your crew are restless.'); moraleLoss(5);
        S.crew.filter((c) => c.loy <= 0 && !c.slave).forEach((c) => { addLog(c.name + ' quit over unpaid wages.'); toast(c.name + ' quits over unpaid wages.'); });
        S.crew = S.crew.filter((c) => c.loy > 0 || c.slave);
      }
    }
  }

  // ---------- Hiring and dismissing ----------

  /**
   * Create a crew member record and assign a new id (S.cid).
   *
   * Fields: id, name, role, lvl (1-5), trait, hp 100, post null, loy 80, wage (given, or 22 * lvl +
   * 10 scaled by trait and 20% off when cheap). Does not add to S.crew.
   *
   * @param o - {name, role, lvl, trait, wage, cheap}
   * @returns crew object
   */
  function newCrew(o) {
    const trait = o.trait || 'steady', lvl = clamp(o.lvl, 1, 5);
    return { id: S.cid = (S.cid || 0) + 1, name: o.name, role: o.role, lvl, trait, hp: 100, post: null, loy: 80,
      wage: isNum(o.wage) ? o.wage : Math.round((22 * lvl + 10) * TRAIT[trait].wage * (o.cheap ? 0.8 : 1)) };
  }

  /**
   * The crew available for hire at the current bar.
   *
   * Seeded by planet and day/4 so the list is stable for 4 days: 1-3 recruits (3 more when a capital
   * ship is short of minimum crew), with random role, level, trait, name. Wage and signing fee (10
   * days of wage) are reduced by diplomacy. Those already hired (S.bar.hired) are excluded.
   *
   * @returns array of {rid, name, role, lvl, trait, wage, fee}
   */
  function barRecruits() {
    const key = S.planet + '|' + Math.floor(S.day / 4) + '|crew';
    const n = 1 + Math.floor(seeded(key, 'n') * 3) + (minCrew() && (S.crew || []).length + 1 < minCrew() ? 3 : 0);
    const roles = Object.keys(CROLE), traits = Object.keys(TRAIT), f = sysFaction(S.system);
    const out = [];
    for (let i = 0; i < n; i++) {
      const seed = key + '|' + i;
      let lvl = 1 + Math.floor(Math.pow(seeded(seed, 'l'), 1.6) * 4);
      const trait = seededPick(traits, seed, 't');
      if (trait === 'veteran') lvl = Math.min(5, lvl + 1);
      const c = { rid: 'r' + i, name: seededPick(C.FIRST, seed, 'fn') + ' ' + seededPick(C.LAST, seed, 'ln'), role: seededPick(roles, seed, 'r'), lvl, trait };
      c.wage = Math.round((22 * lvl + 10) * TRAIT[trait].wage * Math.max(0.75, 1 - 0.03 * skill('diplomacy')));
      c.fee = Math.round(c.wage * 10 * Math.max(0.35, 1 - 0.08 * skill('diplomacy')));
      out.push(c);
    }
    return out.filter((r) => !(S.bar.hired && S.bar.hired[r.rid]));
  }

  /**
   * Hire a recruit from the bar (data-act=hire).
   *
   * Refuses with a toast when there is no free bunk, local reputation is -30 or worse, or the fee
   * cannot be paid. Otherwise deducts the fee, adds the crew member, records S.bar.hired, logs,
   * saves and renders.
   *
   * @param rid - recruit id from barRecruits
   */
  function hireCrew(rid) {
    const c = barRecruits().find((x) => x.rid === rid); if (!c) return;
    if ((S.crew || []).length >= crewCap()) { sfx('deny'); return toast('No free bunks on the ' + S.ship + ' (' + crewCap() + ').'); }
    const f = sysFaction(S.system);
    if (f && rep(f) <= -30) { sfx('deny'); return toast('Nobody here will sign on with you.'); }
    if (S.credits < c.fee) { sfx('deny'); return toast('You cannot cover the signing fee.'); }
    S.credits -= c.fee;
    S.crew.push(newCrew(c));
    S.bar.hired = S.bar.hired || {}; S.bar.hired[rid] = true;
    addLog('Hired ' + c.name + ' (' + CROLE[c.role].label + ' ' + c.lvl + ').');
    sfx('accept'); save(); renderAll();
  }

  /**
   * Dismiss a crew member by id (UI action); logs, toasts, saves and renders.
   *
   * @param id - crew id
   */
  function dismissCrew(id) {
    const c = S.crew.find((x) => x.id === +id); if (!c) return;
    S.crew = S.crew.filter((x) => x !== c);
    addLog('Let ' + c.name + ' go.'); toast(c.name + ' leaves the crew.'); save(); renderAll();
  }

  /**
   * Post a crew member (or the captain, id 'cap') to a room, or clear their post if already there.
   *
   * Refuses with a toast if the room cannot be staffed or its stations are full. Saves and renders.
   *
   * @param id - crew id or 'cap'
   * @param room - room id
   */
  function assignPost(id, room) {
    const D = ensureDeck(), rm = deckLayout().byId[room];
    if (!rm) return;
    const cap = RTYPE[rm.type].cap, o = occupants(room);
    const full = (id === 'cap' ? 0 : o.crew.length + (o.cap ? 1 : 0)) >= cap && !(id !== 'cap' && o.crew.some((c) => c.id === +id));
    if (id === 'cap') { if (cap <= 0) return toast('Nobody can staff that.'); D.cap = room; }
    else {
      const c = S.crew.find((x) => x.id === +id); if (!c) return;
      if (c.post === room) { c.post = null; }
      else {
        if (cap <= 0) return toast('Nobody can staff that.');
        if (o.crew.length + (o.cap ? 1 : 0) >= cap) { sfx('deny'); return toast('That station is full.'); }
        c.post = room;
      }
    }
    sfx('ui'); save(); renderAll();
  }

  /**
   * Remove a crew member or the captain from their post; saves and renders.
   *
   * @param id - crew id or 'cap'
   */
  function unassign(id) {
    if (id === 'cap') { ensureDeck().cap = null; } else { const c = S.crew.find((x) => x.id === +id); if (c) c.post = null; }
    save(); renderAll();
  }

  // ---------- Bar: crew for hire ----------

  /**
   * Build the 'Crew for hire' bar section.
   *
   * Emits data-act=hire with data-id (recruit id); the button is disabled when the player cannot
   * afford the fee or has no free bunk.
   *
   * @returns HTML string
   */
  function recruitsHTML() {
    const rs0 = barRecruits();
    let h = '<h3 class="sec">Crew for hire <span class="dim">(' + S.crew.length + ' / ' + crewCap() + ' bunks)</span></h3>';
    if (!rs0.length) return h + '<div class="note">Nobody here is looking for a berth right now.</div>';
    rs0.forEach((c) => {
      h += '<div class="patron"><div class="phead"><b>' + esc(c.name) + '</b> <span class="dim">' + CROLE[c.role].label + ' · level ' + c.lvl + ' · ' + TRAIT[c.trait].label + '</span></div>' +
        '<div class="sub">' + esc(CROLE[c.role].blurb) + ' ' + esc(TRAIT[c.trait].note) + '</div>' +
        '<div class="buy"><span class="sub">Fee ' + cr(c.fee) + ' · wage ' + cr(c.wage) + '/day</span> ' + '<button class="btn go" data-act="hire" data-id="' + c.rid + '"' + (S.credits < c.fee || S.crew.length >= crewCap() ? ' disabled' : '') + '>Hire</button></div></div>';
    });
    return h;
  }

  // ---------- Morale and mutiny ----------

  /** Default crew morale (0-100) when S.mor is unset. */
  const MOR_DEF = 70;
  /** Current crew morale, 0-100 (S.mor, or MOR_DEF). */
  const morale = () => (isNum(S.mor) ? S.mor : MOR_DEF);
  /**
   * Record a success: raises the decaying S.mWin counter (cap 25) and morale by 0.6 per point.
   *
   * @param n - strength of the success
   */
  const moraleWin = (n) => { S.mWin = Math.min(25, (S.mWin || 0) + n); S.mor = clamp(morale() + n * 0.6, 0, 100); };
  /**
   * Record a setback: raises the decaying S.mLoss counter (cap 30) and lowers morale by 0.6 per
   * point.
   *
   * @param n - strength of the setback
   */
  const moraleLoss = (n) => { S.mLoss = Math.min(30, (S.mLoss || 0) + n); S.mor = clamp(morale() - n * 0.6, 0, 100); };
  /** Crew members who are not slaves (the ones whose morale matters). */
  const crewNonSlave = () => (S.crew || []).filter((c) => !c.slave);

  /**
   * List the things pulling morale toward its target.
   *
   * @returns array of [label, points]; starts at Baseline 50, adds wages, food, spice, recent
   * wins/losses, slaves aboard, hull damage and the captain's diplomacy, with zero entries removed
   */
  function moraleFactors() {
    const f = [], w = totalWage(), sl = slaveCount(), marines = crewNonSlave().filter((c) => c.role === 'marine').length;
    f.push(['Baseline', 50]);
    if (w > 0) f.push([S.credits >= w * 3 ? 'Wages secure' : S.credits < w ? 'Cannot meet payroll' : 'Wages tight', S.credits >= w * 3 ? 8 : S.credits < w ? -12 : 0]);
    if ((S.mFeast || 0) > 0) f.push(['Fine food and drink', 16]);
    if ((S.mSpice || 0) > 0) f.push(['Spice in their veins', 14]);
    else if ((S.mHab || 0) > 30) f.push(['Craving spice', -Math.round(S.mHab / 6)]);
    if ((S.mWin || 0) >= 1) f.push(['Recent successes', Math.round(S.mWin)]);
    if ((S.mLoss || 0) >= 1) f.push(['Recent setbacks', -Math.round(S.mLoss)]);
    if (sl) f.push(['Slaves aboard (' + sl + ')', -Math.min(34, Math.max(0, Math.round(4 * sl - 1.5 * marines)))]);
    if (hullFrac() < 0.35) f.push(['Battered ship', -8]);
    if (skill('diplomacy')) f.push(['Captain’s manner', Math.round(1.5 * skill('diplomacy'))]);
    return f.filter((x) => x[1] !== 0);
  }

  /** Morale value the crew drifts toward: the sum of moraleFactors, clamped 0-100. */
  const moraleTarget = () => clamp(moraleFactors().reduce((t, x) => t + x[1], 0), 0, 100);
  /**
   * Word describing a morale value: Devoted (80+), Content (60+), Uneasy (40+), Sullen (25+), On the
   * edge.
   *
   * @param m - morale 0-100
   */
  const moraleTag = (m) => (m >= 80 ? 'Devoted' : m >= 60 ? 'Content' : m >= 40 ? 'Uneasy' : m >= 25 ? 'Sullen' : 'On the edge');

  /**
   * Daily morale update.
   *
   * Decays the feast, spice, craving and win/loss counters, moves S.mor up to 3 points toward
   * moraleTarget, and opens a crew petition message when morale first falls below 40. Below 25 with
   * 2+ crew it builds S.mutDays and may set S.mutPending, which starts a mutiny elsewhere. With no
   * non-slave crew it just resets S.mutDays.
   */
  function moraleDay() {
    if (!crewNonSlave().length) { S.mutDays = 0; return; }
    // // decay temporary boosts and counters
    S.mFeast = Math.max(0, (S.mFeast || 0) - 1); S.mSpice = Math.max(0, (S.mSpice || 0) - 1);
    if (!(S.mSpice > 0)) S.mHab = Math.max(0, (S.mHab || 0) - 1);
    S.mWin = (S.mWin || 0) * 0.9; S.mLoss = (S.mLoss || 0) * 0.9;
    // // drift toward target; petition on dropping below 40
    const before = morale();
    S.mor = clamp(before + clamp(moraleTarget() - before, -3, 3), 0, 100);
    if (before >= 40 && S.mor < 40 && !(S.msgs || []).some((m) => m.state === 'open' && m.offer && m.offer.type === 'petition')) crewPetition();
    // // very low morale: growing chance of mutiny
    if (S.mor < 25 && crewNonSlave().length >= 2) {
      S.mutDays = (S.mutDays || 0) + 1;
      const chance = (25 - S.mor) / 100 * 0.5 + 0.02 * Math.min(S.mutDays, 10);
      if (S.mutDays >= 2 && rand() < chance) S.mutPending = true;
    } else S.mutDays = Math.max(0, (S.mutDays || 0) - 1);
  }

  /**
   * Spend Luxury Goods or Food on a crew banquet to raise morale.
   *
   * UI action 'feast'. Prefers 1 t of Luxury Goods (sets S.mFeast = 6 days of the 'Fine food and
   * drink' morale factor, +10 morale now). Otherwise uses 2 t of Food (S.mFeast at least 3 days, +4
   * morale). Removes emptied cargo and S.paid entries. With neither, only toasts the requirement.
   * Saves and re-renders on success.
   */
  function feast() {
    if ((S.cargo['Luxury Goods'] || 0) >= 1) { S.cargo['Luxury Goods']--; if (S.cargo['Luxury Goods'] <= 0) { delete S.cargo['Luxury Goods']; delete S.paid['Luxury Goods']; } S.mFeast = 6; S.mor = clamp(morale() + 10, 0, 100); toast('A proper banquet. The crew sing in the mess.'); }
    else if ((S.cargo.Food || 0) >= 2) { S.cargo.Food -= 2; if (S.cargo.Food <= 0) { delete S.cargo.Food; delete S.paid.Food; } S.mFeast = Math.max(S.mFeast || 0, 3); S.mor = clamp(morale() + 4, 0, 100); toast('Double rations. Spirits lift a little.'); }
    else return toast('You need 1 t of Luxury Goods or 2 t of Food.');
    sfx('good'); save(); renderAll();
  }

  /**
   * Issue one dose of a carried drug to the whole crew as a morale boost.
   *
   * UI action 'spice'. Consumes 1 unit of the drug from inventory. Sets S.mSpice (days of 'Spice in
   * their veins') to at least 3 + 2*law, adds morale 4 + 4*law, and raises crew habit S.mHab by 10 +
   * 5*law (capped at 100), where law is the drug's legality tier. A law >= 2 drug issued while
   * docked in a lawful system may trigger a customs sting. Saves and re-renders.
   * @param id - key into DRUG (string)
   */
  function issueSpice(id) {
    const d = DRUG[id]; if (!d || invN('drug', id) < 1) return;
    addInv('drug', id, -1);
    S.mSpice = Math.max(S.mSpice || 0, 3 + 2 * d.law); S.mor = clamp(morale() + 4 + 4 * d.law, 0, 100); S.mHab = Math.min(100, (S.mHab || 0) + 10 + 5 * d.law);
    if (d.law >= 2 && isLawful(S.system) && S.docked) sting(d.law);
    toast('Spice goes round the mess. The crew relax.'); sfx('good'); save(); renderAll();
  }

  /**
   * Pay the crew a one-off bonus for +8 morale.
   *
   * UI action 'bonuspay'. Cost is 2x the daily payroll plus 100 cr per non-slave crew member.
   * Refused if a bonus was paid within the last 5 days (S.mBonus holds the day) or credits are
   * short. Saves and re-renders.
   */
  function bonusPay() {
    const c = Math.round(totalWage() * 2 + 100 * crewNonSlave().length);
    if (S.day - (S.mBonus || -99) < 5) return toast('You paid a bonus recently.');
    if (S.credits < c) return toast('Not enough credits.');
    S.credits -= c; S.mBonus = S.day; S.mor = clamp(morale() + 8, 0, 100); toast('Bonus paid: ' + cr(c) + '.'); sfx('coin'); save(); renderAll();
  }

  /**
   * Build the crew-morale box for the crew panel.
   *
   * Returns '' when there are no crew and no slaves. Shows the morale bar, the target it trends
   * toward, a mutiny warning below 25, the list of morale factors, and buttons with data-act values
   * 'feast', 'bonuspay' and 'spice' (data-id = drug id, one per drug in S.drug with stock).
   * @returns HTML string
   */
  function moraleHTML() {
    if (!crewNonSlave().length && !slaveCount()) return '';
    const m = Math.round(morale()), col = m >= 60 ? '#7be08a' : m >= 40 ? '#ffd25a' : '#ff6b6b';
    let h = '<div class="box"><b>Crew morale</b> <span class="dim">' + moraleTag(m) + '</span>' + mbarH(m, col) + '<div class="note">Trending toward ' + Math.round(moraleTarget()) + '. ' + (m < 25 ? '<span class="bad">Mutiny is close.</span>' : slaveCount() ? 'Slaves aboard weigh on everyone.' : '') + '</div>';
    h += '<div class="mfac">' + moraleFactors().map((x) => '<span class="' + (x[1] > 0 ? 'good' : 'bad') + '">' + (x[1] > 0 ? '+' : '') + x[1] + ' ' + esc(x[0]) + '</span>').join(' · ') + '</div>';
    const drugs = Object.keys(S.drug || {}).filter((id) => S.drug[id] > 0 && DRUG[id]);
    h += '<div class="actions" style="margin:6px 0 0"><button class="btn sm go" data-act="feast">Serve a feast</button><button class="btn sm" data-act="bonuspay">Bonus pay</button>' +
      drugs.map((id) => '<button class="btn sm amberbtn" data-act="spice" data-id="' + id + '" title="Issue a dose to the crew">Issue ' + esc(DRUG[id].name) + ' (' + S.drug[id] + ')</button>').join('') + '</div></div>';
    return h;
  }

  /**
   * Start a mutiny brawl if one has been flagged and the player is free to fight.
   *
   * S.mutPending is set by the daily morale update. Does nothing while an encounter is active (the
   * flag is kept). Otherwise clears the flag; with fewer than 2 non-slave crew it does nothing
   * further. Else the lowest-loyalty third of the crew (1 to 4 people) become foes in an ambushing
   * brawl with mutiny: true; their crew ids are stored as foe.cid. Resolution is handled by
   * mutinyEnd, mutinySettled or a payoff.
   * @returns true if a mutiny encounter started
   */
  function checkMutiny() {
    if (!S.mutPending || enc) return false;
    S.mutPending = false;
    const crew = crewNonSlave(); if (crew.length < 2) return false;
    const n = clamp(Math.ceil(crew.length / 3), 1, 4), lead = crew.slice().sort((a, b) => a.loy - b.loy).slice(0, n);
    sfx('alarm', { vol: 0.6 });
    startBrawl({ title: 'Mutiny!', msg: 'The crew has had enough. ' + lead[0].name + ' and ' + (n > 1 ? (n - 1) + ' others' : 'the rest') + ' storm the bridge. Win the fight, talk them down or pay them off, or lose the ship.', foes: lead.map((c) => ({ name: c.name, hp: rint(32, 46) + 4 * c.lvl, atk: 1, cid: c.id })), ambush: true, mutiny: true });
    return true;
  }

  /**
   * Finish a mutiny brawl as won or lost.
   *
   * Marks the current encounter done (enc.outcome = res), passes 8 hours. On a win the ringleaders
   * (foe.cid) are removed from S.crew, morale resets to 45, mutiny counters (S.mutDays, S.mLoss)
   * clear and command XP is awarded. On a loss the player suffers the 'mutiny' ruin outcome
   * (relocated, loses the ship's contents per ruin()). Logs the result.
   * @param res - 'won' or anything else for a loss
   */
  function mutinyEnd(res) {
    const e = enc; e.done = true; e.outcome = res;
    const ids = e.foes.map((f) => f.cid);
    passTime(8);
    if (res === 'won') {
      S.crew = S.crew.filter((c) => !ids.includes(c.id));
      S.mor = 45; S.mutDays = 0; S.mLoss = 0; gainXp(22, 'command');
      e.result = 'The ringleaders are down. You put them off at the next port and the rest fall in line. Control is yours, for now. (' + ids.length + ' crew gone; morale 45)';
      sfx('good');
    } else {
      e.result = ruin('mutiny', { relocate: true }) + ' The crew keeps what they took.';
      sfx('deny');
    }
    addLog('Mutiny: ' + e.result);
  }

  /** Credits needed to pay off a mutiny: 5x daily payroll, minimum 600. */
  const mutinyPrice = () => Math.round(Math.max(600, totalWage() * 5));

  /**
   * Close the mutiny encounter after the crew is talked down or paid off.
   *
   * Sets enc.outcome = 'talked', morale to at least 45, clears S.mutDays and S.mLoss, passes 4
   * hours, logs and saves.
   * @param text - result text shown to the player
   */
  function mutinySettled(text) {
    const e = enc; e.done = true; e.outcome = 'talked'; e.result = text + ' (morale 45)';
    S.mor = Math.max(morale(), 45); S.mutDays = 0; S.mLoss = 0; passTime(4); addLog('Mutiny settled: ' + text); sfx('good'); save();
  }

  // ---------- Capital ships: minimum crew, manning, wear ----------

  /**
   * Minimum hands a capital ship needs to run properly.
   *
   * Returns 22% of the hull's crew capacity (rounded up) for ships with crew >= 9, otherwise 0 (no
   * requirement).
   */
  const minCrew = () => { const c = (ship() && ship().crew) || 0; return c >= 9 ? Math.ceil(c * 0.22) : 0; };
  /**
   * Fraction (0..1) of the required crew currently available.
   *
   * Counts healthy crew plus the captain against minCrew(). Returns 1 when the ship has no
   * requirement.
   */
  const manning = () => { const m = minCrew(); return m ? clamp((crewHealthy().length + 1) / m, 0, 1) : 1; };
  /**
   * Station efficiency multiplier from crew level: 0.35 at no crew up to 1.0 when fully manned. 1
   * for ships with no requirement.
   */
  const manningMul = () => (minCrew() ? 0.35 + 0.65 * manning() : 1);
  /**
   * Daily dock upkeep in credits for size-4+ hulls (ship cost x 0.000025), else 0. Charged by
   * wearDays.
   */
  const upkeep = () => (shipSize(S.ship) >= 4 ? Math.round(ship().cost * 0.000025) : 0);

  /**
   * Refuse departure when the ship is under half manned.
   *
   * Called before launching or jumping. Toasts how many hands are needed and plays a deny sound.
   * @returns true if the player is blocked (manning() < 0.5)
   */
  function manningBlock() {
    if (manning() >= 0.5) return false;
    toast('Skeleton crew: the ' + S.ship + ' needs at least ' + Math.ceil(minCrew() * 0.5) + ' hands to leave dock (you have ' + (crewHealthy().length + 1) + '). Sign some on at the bar.');
    sfx('deny'); return true;
  }

  /**
   * Role pool used when signing on generic deckhands; roles are picked least-represented first.
   * Engineer and gunner appear twice so they are favoured.
   */
  const HAND_ROLES = ['engineer', 'gunner', 'pilot', 'marine', 'medic', 'engineer', 'gunner'];

  /**
   * Sign on up to n cheap level-1 deckhands at a spaceport.
   *
   * UI action 'hands' (from crewReqHTML). Only works while docked. Limited by free bunks,
   * affordability (320 cr signing fee each) and local reputation (refused at -30 or lower with the
   * system's faction). Each hand gets the role that is currently rarest in S.crew, a random name and
   * trait, and a cheap wage. Deducts credits, logs, saves and re-renders.
   * @param n - number of hands requested (int)
   */
  function hireHands(n) {
    if (!S.docked) return;
    const room = crewCap() - S.crew.length;
    n = Math.min(n, room);
    if (n <= 0) { sfx('deny'); return toast('No free bunks.'); }
    const f = sysFaction(S.system); if (f && rep(f) <= -30) { sfx('deny'); return toast('Nobody here will sign on with you.'); }
    const fee = 320;
    n = Math.min(n, Math.floor(S.credits / fee));
    if (n <= 0) { sfx('deny'); return toast('You cannot cover the signing fees (' + cr(fee) + ' each).'); }
    for (let i = 0; i < n; i++) {
      const have = {}; S.crew.forEach((c) => { have[c.role] = (have[c.role] || 0) + 1; });
      const role = HAND_ROLES.slice().sort((a, b) => (have[a] || 0) - (have[b] || 0))[0];
      S.crew.push(newCrew({ name: pick(C.FIRST) + ' ' + pick(C.LAST), role, lvl: 1, trait: pick(Object.keys(TRAIT)), cheap: true }));
    }
    S.credits -= fee * n; addLog('Signed on ' + n + ' deckhands.'); sfx('accept'); save(); renderAll();
  }

  /**
   * Apply daily wear and dock upkeep to a large ship's deck rooms.
   *
   * Only for size 4+ ships with crew data. Each non-armour room loses integrity (never below 30)
   * scaled by ship size, under-manning (worse when short-handed) and the number of healthy engineers
   * (up to about -48%). Then charges upkeep(): if credits can't cover it they drop to 0 and every
   * room loses 3 hp per day (floor 25). Called from the daily time-advance logic.
   * @param days - number of elapsed days
   */
  function wearDays(days) {
    const sz = shipSize(S.ship); if (sz < 4 || !S.crew) return;
    const D = ensureDeck(), lay = deckLayout(), eng = S.crew.filter((c) => c.role === 'engineer' && c.hp >= 30).length;
    const w = 0.9 * (sz - 3) * (1.7 - manning()) * days * Math.max(0.25, 1 - 0.12 * eng);
    lay.rooms.forEach((r) => { if (r.type !== 'armor') D.r[r.id].hp = Math.max(30, D.r[r.id].hp - w * (0.5 + rand())); });
    const u = upkeep() * days;
    if (u > 0) { if (S.credits >= u) S.credits -= u; else { S.credits = 0; lay.rooms.forEach((r) => { D.r[r.id].hp = Math.max(25, D.r[r.id].hp - 3 * days); }); } }
  }

  // ---------- Random failures and crew accidents ----------

  /**
   * Average deck damage across rooms, 0 (pristine) upward.
   *
   * Per room: missing integrity as a fraction plus 0.3 per breach level. Used to scale incident
   * probability.
   */
  const wearIndex = () => { const D = ensureDeck(), ids = Object.keys(D.r); let t = 0; ids.forEach((i) => { t += (100 - D.r[i].hp) / 100 + 0.3 * D.r[i].br; }); return ids.length ? t / ids.length : 0; };

  /**
   * Probability of a random ship incident for one roll.
   *
   * Base 5% per day or 0.35% per travel tick, multiplied up by wear and under-manning and down by
   * engineering skill and healthy engineers (max 4 counted). Larger ships have a slightly higher
   * chance. Auto-repair reduces it by 15%.
   * @param perDay - true for the daily roll, false for the per-tick roll
   * @returns probability 0..1
   */
  function incidentChance(perDay) {
    const sz = shipSize(S.ship), eng = (S.crew || []).filter((c) => c.role === 'engineer' && c.hp >= 30).length;
    let p = (perDay ? 0.05 : 0.0035) * (1 + 1.4 * wearIndex()) * (1.7 - 0.7 * manning()) * (1 - 0.03 * skill('engineering')) * (1 - 0.07 * Math.min(4, eng)) * (1 + 0.08 * (sz - 2));
    if (S.auto && S.auto.on && S.auto.repair) p *= 0.85;
    return p;
  }

  /**
   * Pick a random entry of C.INCIDENTS by weight.
   *
   * Crew-only incidents (injury, sick, scuffle) are excluded with no crew and cargo shift is
   * excluded with an empty hold.
   */
  function pickIncident() {
    const hasCrew = (S.crew || []).length > 0, hasCargo = Object.keys(S.cargo).length > 0;
    const pool = C.INCIDENTS.filter((i) => (hasCrew || !['injury', 'sick', 'scuffle'].includes(i.id)) && (hasCargo || i.id !== 'shift'));
    let t = pool.reduce((a, i) => a + i.w, 0), r = rand() * t;
    for (const i of pool) { r -= i.w; if (r <= 0) return i; }
    return pool[0];
  }

  /**
   * Alias of hurtCrew: injure crew stationed in a room and return the narration text.
   * @param roomId - deck room id
   * @param a - damage amount
   */
  const hurtAt = (roomId, a) => hurtCrew(roomId, a);
  /**
   * Lower-case display label of a deck room's type (for example 'reactor'), looked up from the
   * current deck layout.
   * @param id - deck room id
   */
  const roomLbl = (id) => RTYPE[deckLayout().byId[id].type].label.toLowerCase();

  /**
   * Build an incident object of the given kind for the current ship.
   *
   * Picks the affected room or crew member and writes the description and the choice list opts ({k,
   * l}). Incidents without options (shift, sick, scuffle) are resolved instantly by instantIncident.
   * Marks inc.severe at random (60% for surge/coolant/fire/air/injury, 25% for misfire/flicker);
   * only severe incidents with options give the player a choice. Drops inc.room if it is not in the
   * layout.
   * @param kind - entry of C.INCIDENTS ({id, name, w})
   * @returns incident {id, title, room, crew, opts, text, severe}
   */
  function makeIncident(kind) {
    const lay = deckLayout();
    const pickRoom = (types) => { const l = types ? lay.rooms.filter((r) => types.includes(r.type)) : lay.rooms.filter((r) => r.type !== 'armor'); return pick(l.length ? l : lay.rooms); };
    const inc = { id: kind.id, title: kind.name, room: null, crew: null, opts: [], text: '', severe: false };
    switch (kind.id) {
      case 'surge': inc.room = 'rx'; inc.text = 'A power surge ripples through the reactor housing. Warning lights flare across the ship.';
        inc.opts = [{ k: 'scram', l: 'Scram the reactor (safe, cuts power)' }, { k: 'ride', l: 'Ride it out (risky)' }, { k: 'divert', l: 'Dump the surge into the shields' }]; break;
      case 'coolant': inc.room = pickRoom(['engine', 'weapon', 'shield', 'reactor']).id; inc.text = 'A coolant line ruptures in the ' + roomLbl(inc.room) + '. Steam and a rising temperature alarm.';
        inc.opts = [{ k: 'shutdown', l: 'Shut the line down (safe)' }, { k: 'fight', l: 'Patch it under pressure (risky)' }, { k: 'kit', l: 'Use a repair kit' }]; break;
      case 'fire': inc.room = pickRoom().id; inc.text = 'Fire breaks out in the ' + roomLbl(inc.room) + '.';
        inc.opts = [{ k: 'vent', l: 'Vent the compartment (safe, crew inside hurt)' }, { k: 'fight', l: 'Fight it with the crew (risky)' }, { k: 'kit', l: 'Use a repair kit' }]; break;
      case 'misfire': inc.room = (lay.rooms.find((r) => r.type === 'engine') || {}).id; inc.text = 'The main drive misfires and shudders the whole hull.';
        inc.opts = [{ k: 'fight', l: 'Recalibrate under load (risky)' }, { k: 'kit', l: 'Use a repair kit' }, { k: 'shutdown', l: 'Cut power to the engine' }]; break;
      case 'flicker': inc.room = (lay.rooms.find((r) => r.type === 'shield') || {}).id; inc.text = 'The shield core stutters and drops out for a few seconds.';
        inc.opts = [{ k: 'fight', l: 'Hot-swap the emitters (risky)' }, { k: 'kit', l: 'Use a repair kit' }, { k: 'shutdown', l: 'Cycle the core off and on' }]; break;
      case 'shift': inc.text = 'Cargo straps snap in the hold and crates slam into the bulkhead.'; break;
      case 'air': inc.room = 'q0' in (S.deck ? S.deck.r : {}) ? 'q0' : 'br'; inc.text = 'The life-support scrubbers fault. The air is turning thick.';
        inc.opts = [{ k: 'scrub', l: 'Burn emergency oxygen (-fuel)' }, { k: 'evac', l: 'Seal off and evacuate the section' }, { k: 'medkit', l: 'Use a medkit on the crew' }]; break;
      case 'injury': { const c = pick(S.crew); inc.crew = c.id; inc.room = c.post || null; inc.text = c.name + ' (' + CROLE[c.role].label + ') is hurt in a workplace accident.';
        inc.opts = [{ k: 'medic', l: 'Get them to the medbay' }, { k: 'medkit', l: 'Use a medkit' }, { k: 'walk', l: 'Tell them to walk it off' }]; break; }
      case 'sick': inc.text = 'A fever sweeps through the crew quarters.'; break;
      case 'scuffle': inc.text = 'A fight breaks out in the mess.'; break;
    }
    inc.severe = ['surge', 'coolant', 'fire', 'air', 'injury'].includes(kind.id) ? rand() < 0.6 : false;
    if (inc.id === 'misfire' || inc.id === 'flicker') inc.severe = rand() < 0.25;
    if (inc.room && !lay.byId[inc.room]) inc.room = null;
    return inc;
  }

  /**
   * Apply a chosen option to an incident and return the outcome text.
   *
   * Damages or repairs deck rooms (D.r[...].hp, .pw, .br), may breach the hull, hurt crew, burn fuel
   * or consume repair kits and medkits. Success of 'fight' options depends on hands() (50% + 9% per
   * hand, 30-92%). Damage is reduced by engineering skill. A missing kit or medkit falls back to
   * 'fight' (or 'evac' / 'walk'). Does not save or render; callers do.
   * @param inc - incident from makeIncident
   * @param optK - chosen option key (scram, ride, divert, vent, fight, kit, shutdown, scrub, evac,
   * medkit, medic, walk)
   * @returns narration string
   */
  function incidentOutcome(inc, optK) {
    const lay = deckLayout(), D = ensureDeck();
    const st = inc.room ? D.r[inc.room] : null;
    const eng = (S.crew || []).filter((c) => c.role === 'engineer' && c.hp >= 30).length;
    // success chance for risky 'fight' options, and damage roller with engineering skill reduction
    const hr = clamp(0.5 + 0.09 * hands(), 0.3, 0.92);
    const dmg = (a, b) => Math.round(rint(a, b) * (1 - 0.03 * skill('engineering')));
    let t = '';
    // fall back when the required consumable is missing
    if (optK === 'kit' && !invN('item', 'repairkit')) optK = 'fight';
    if (optK === 'medkit' && !invN('item', 'medkit')) optK = inc.id === 'air' ? 'evac' : 'walk';
    const room = inc.room ? roomLbl(inc.room) : 'ship';
    // one case per incident + option combination
    switch (inc.id + ':' + optK) {
      case 'surge:scram': D.r.rx.hp = Math.max(0, D.r.rx.hp - dmg(4, 9)); lay.rooms.forEach((r) => { if (RTYPE[r.type].power && D.r[r.id].pw > 1) D.r[r.id].pw--; }); t = 'You scram the reactor. Systems brown out for a moment, but nothing blows.'; break;
      case 'surge:ride': D.r.rx.hp = Math.max(0, D.r.rx.hp - dmg(18, 32)); if (rand() < 0.35) t = deckBreach('rx') + ' '; t += 'The surge peaks and fades. The reactor housing is scorched.' + hurtAt('rx', 14); break;
      case 'surge:divert': { const sh = lay.rooms.find((r) => r.type === 'shield'); if (sh) D.r[sh.id].hp = Math.max(0, D.r[sh.id].hp - dmg(14, 26)); D.r.rx.hp = Math.max(0, D.r.rx.hp - dmg(3, 8)); t = 'The surge is dumped into the shield emitters: they absorb it, and burn out partly.'; break; }
      case 'fire:vent': st.hp = Math.max(0, st.hp - dmg(8, 14)); t = 'You vent the ' + room + ' to vacuum. The fire dies at once.' + hurtAt(inc.room, 16); break;
      case 'fire:fight': case 'coolant:fight': case 'misfire:fight': case 'flicker:fight':
        if (rand() < hr) { st.hp = Math.max(0, st.hp - dmg(3, 8)); t = 'The crew gets it under control. Minor damage in the ' + room + '.'; }
        else { st.hp = Math.max(0, st.hp - dmg(18, 32)); t = deckBreach(inc.room) + ' The attempt fails and the ' + room + ' takes a beating.' + hurtAt(inc.room, 16); }
        break;
      case 'fire:kit': case 'coolant:kit': case 'misfire:kit': case 'flicker:kit': {
        addInv('item', 'repairkit', -1); st.hp = Math.min(100, st.hp - dmg(2, 6) + 12); t = 'A repair kit smothers the problem in the ' + room + '.'; break; }
      case 'coolant:shutdown': case 'misfire:shutdown': case 'flicker:shutdown':
        { const pw = RTYPE[lay.byId[inc.room].type].power; if (pw) st.pw = 0; st.hp = Math.max(0, st.hp - dmg(4, 9)); t = pw ? 'You cut power to the ' + room + ' until it can be restored. Re-power it from the Deck tab.' : 'You isolate the damaged line in the ' + room + '.'; } break;
      // life-support options
      case 'air:scrub': S.fuel = Math.max(0, S.fuel - 6); t = 'Emergency oxygen burned (−6 fuel). The air clears.'; break;
      case 'air:evac': st && (st.hp = Math.max(0, st.hp - dmg(5, 10))); (S.crew || []).forEach((c) => { c.hp = Math.max(8, c.hp - rint(2, 8)); }); t = 'The section is sealed. Everyone coughs but lives.'; break;
      case 'air:medkit': addInv('item', 'medkit', -1); (S.crew || []).forEach((c) => { c.hp = Math.min(100, c.hp + 10); }); t = 'Medkits and masks get everyone through.'; break;
      // injury: treat or ignore; ignoring can kill the crewman and costs loyalty
      case 'injury:medic': case 'injury:medkit': case 'injury:walk': {
        const c = S.crew.find((x) => x.id === inc.crew); if (!c) { t = 'The injured crewman has left.'; break; }
        const med = S.crew.some((x) => x.role === 'medic' && x.hp >= 30);
        if (optK === 'medkit') { addInv('item', 'medkit', -1); c.hp = clamp(c.hp - rint(5, 15) + 25, 20, 100); t = 'A medkit stabilises ' + c.name + '.'; }
        else if (optK === 'medic') { c.hp = clamp(c.hp - rint(10, 28) + (med ? 20 : 0), 5, 100); t = c.name + (med ? ' is treated by your medic.' : ' lies in the medbay with no one to tend them.'); }
        else { c.hp -= rint(25, 60); if (c.hp <= 0) { t = c.name + ' collapses and does not get up.'; addLog(c.name + ' died from an accident.'); S.crew = S.crew.filter((x) => x !== c); } else t = c.name + ' limps on, badly hurt.'; if (c.loy) c.loy = Math.max(1, c.loy - 8); }
        break; }
      default: t = 'The problem passes.';
    }
    return t || 'The problem passes.';
  }

  /**
   * Resolve an incident that offers no choice, or a non-severe machinery fault, and return the text.
   *
   * Handles cargo shift (lose 1-3 t of one cargo), sickness (hurts up to 3 crew, less with a medic)
   * and scuffle (hurts two crew, lowers loyalty). Other incidents apply their mildest option via
   * incidentOutcome (surge: ride, others: fight).
   * @param inc - incident from makeIncident
   * @returns narration string
   */
  function instantIncident(inc) {
    const D = ensureDeck();
    if (inc.id === 'shift') {
      const have = Object.keys(S.cargo); const c = pick(have); const n = Math.min(S.cargo[c], rint(1, 3));
      S.cargo[c] -= n; if (S.cargo[c] <= 0) { delete S.cargo[c]; delete S.paid[c]; } if (D.r.cg) D.r.cg.hp = Math.max(0, D.r.cg.hp - 8);
      return n + ' t of ' + c + ' is crushed or lost.';
    }
    if (inc.id === 'sick') {
      const med = S.crew.some((c) => c.role === 'medic' && c.hp >= 30), vict = S.crew.slice().sort(() => rand() - 0.5).slice(0, 3);
      vict.forEach((c) => { c.hp = Math.max(10, c.hp - (med ? 8 : 20)); });
      return vict.map((c) => c.name).join(', ') + ' come down sick' + (med ? ' (your medic limits it).' : '.');
    }
    if (inc.id === 'scuffle') {
      const two = S.crew.slice().sort(() => rand() - 0.5).slice(0, 2);
      two.forEach((c) => { c.hp = Math.max(10, c.hp - rint(5, 18)); c.loy = Math.max(1, c.loy - (c.trait === 'hothead' ? 4 : 8)); });
      return two.length > 1 ? two[0].name + ' and ' + two[1].name + ' come to blows. Loyalty suffers.' : two[0].name + ' picks a fight with a bulkhead.';
    }
    // non-severe machinery: apply the mildest option
    const pre = { surge: 'ride', coolant: 'fight', fire: 'fight', misfire: 'fight', flicker: 'fight' }[inc.id];
    return incidentOutcome(inc, pre);
  }

  /**
   * Choose an option for a severe incident on behalf of the crew (auto-management or while a player
   * choice is not offered).
   *
   * Prefers repair kit or medkit if in stock, medic for injuries, divert (with an engineer) or scram
   * for surges, scrub oxygen if fuel allows, fight if engineers or enough hands exist, else the
   * first safe option.
   * @param inc - incident with opts
   * @returns option key
   */
  function autoChoose(inc) {
    const ks = inc.opts.map((o) => o.k);
    if (ks.includes('kit') && invN('item', 'repairkit')) return 'kit';
    if (ks.includes('medkit') && invN('item', 'medkit')) return 'medkit';
    const eng = (S.crew || []).filter((c) => c.role === 'engineer' && c.hp >= 30).length;
    if (inc.id === 'injury') return 'medic';
    if (inc.id === 'surge') return eng >= 1 ? 'divert' : 'scram';
    if (inc.id === 'air') return invN('item', 'fuelcell') || S.fuel > 25 ? 'scrub' : 'evac';
    if (ks.includes('fight') && eng + (hands() > 2 ? 1 : 0) >= 1) return 'fight';
    return ks.find((k) => ['vent', 'shutdown', 'scram'].includes(k)) || ks[0];
  }

  /**
   * Roll and run one random ship incident while in flight.
   *
   * No effect when docked or without crew data. A severe incident with options, when interactive and
   * auto-management is off, opens an 'incident' encounter modal (see incidentHTML / incidentAct).
   * Otherwise it is resolved immediately (auto choice or instant), logged and toasted, and the deck
   * state is synced.
   * @param interactive - true to allow the player a choice (tick rolls), false for daily rolls
   */
  function runIncident(interactive) {
    if (S.docked || !S.crew) return;
    const inc = makeIncident(pickIncident());
    sfx('alarm', { vol: 0.35 });
    if (inc.opts.length && inc.severe && interactive && !(S.auto && S.auto.on)) {
      startEncounter({ type: 'incident', inc, done: false, result: '', title: inc.title });
      return;
    }
    let text;
    if (inc.opts.length && inc.severe) { const k = autoChoose(inc); text = incidentOutcome(inc, k); }
    else text = instantIncident(inc);
    addLog('Incident: ' + inc.title + '. ' + text);
    toast(inc.title + ': ' + text);
    syncMeSys();
  }

  /**
   * Build the incident encounter modal.
   *
   * While unresolved, emits one button per option with data-act='inx' and data-k = option key
   * (kit/medkit buttons show stock and are disabled without stock). Once resolved shows the result
   * and a 'encclose' Continue button.
   * @returns HTML string
   */
  function incidentHTML() {
    const e = enc, inc = e.inc;
    let h = '<h2>⚠ ' + esc(inc.title) + '</h2><p>' + esc(inc.text) + '</p>';
    if (!e.done) {
      h += '<div class="actions" style="flex-direction:column;align-items:stretch">' + inc.opts.map((o) => {
        const dis = (o.k === 'kit' && !invN('item', 'repairkit')) || (o.k === 'medkit' && !invN('item', 'medkit'));
        return abtn(o.k === 'kit' || o.k === 'medkit' ? 'go' : '', 'inx', { k: o.k }, o.l + (o.k === 'kit' ? ' (' + invN('item', 'repairkit') + ')' : o.k === 'medkit' ? ' (' + invN('item', 'medkit') + ')' : ''), dis);
      }).join('') + '</div><div class="note">Turn on Auto-management (Deck tab or Shift+A) and the crew will handle these for you.</div>';
    } else h += '<div class="combatlog" style="color:var(--text)">' + esc(e.result) + '</div><div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    return h;
  }

  /**
   * Handle a click on an incident option (action 'inx').
   *
   * Resolves the encounter via incidentOutcome, stores enc.result, marks it done, logs, saves and
   * refreshes the modal and stats.
   * @param k - option key
   */
  function incidentAct(k) {
    const e = enc; if (!e || e.type !== 'incident' || e.done) return;
    e.result = incidentOutcome(e.inc, k); e.done = true;
    addLog('Incident: ' + e.inc.title + '. ' + e.result); save(); renderModal(); renderStats();
  }

  /**
   * Per-tick chance of a ship incident while flying. Skipped when docked, in an encounter or without
   * crew data, and at least 12 ticks must pass since S.lastInc.
   */
  function incidentTick() {
    if (S.docked || enc || !S.crew) return;
    if (S.ticks - (S.lastInc || 0) < 12) return;
    if (rand() < incidentChance(false)) { S.lastInc = S.ticks; runIncident(true); }
  }

  /**
   * Roll for ship incidents over elapsed days (at most 6 rolls), resolving each non-interactively.
   * @param days - days elapsed
   */
  function incidentDays(days) {
    for (let i = 0; i < Math.min(days, 6); i++) if (rand() < incidentChance(true)) { runIncident(false); }
  }

  /**
   * Count down temporary drug buffs by one tick; removes expired S.buff entries and toasts when one
   * wears off.
   */
  function chemTick() {
    Object.keys(S.buff || {}).forEach((k) => { if (S.buff[k] > 0) { S.buff[k]--; if (S.buff[k] === 0) { delete S.buff[k]; toast(DRUG[k].name + ' wears off.'); } } });
  }

  /**
   * Daily drug-addiction decay.
   *
   * Addiction levels (S.addict[k].lvl) drop by 4 per day if the last dose was 2 or more days ago,
   * and are deleted at 0. Toasts a warning while withdrawing().
   * @param days - days elapsed
   */
  function chemDays(days) {
    Object.keys(S.addict || {}).forEach((k) => {
      const A = S.addict[k];
      if (S.day - A.last >= 2) A.lvl = Math.max(0, A.lvl - 4 * days);
      if (A.lvl <= 0) delete S.addict[k];
    });
    if (withdrawing() && days > 0) toast('Withdrawal: your hands shake. Skills are down until you dose or detox.');
  }

  // ---------- Auto-management ----------

  /**
   * Auto-management switches as [key, label] pairs, shown as chips in autoPanelHTML. Keys are fields
   * of S.auto (the master 'on' switch is separate).
   */
  const AUTO_KEYS = [['power', 'Power'], ['crew', 'Crew posts'], ['repair', 'Repairs'], ['med', 'Medical'], ['items', 'Supplies'], ['craft', 'Auto-craft'], ['port', 'Refit on landing']];

  /**
   * Toggle auto-management or one of its sub-switches (UI action 'autotoggle').
   *
   * With k = 'on' flips the master switch, otherwise flips S.auto[k]. When the master is on, runs
   * one autoManage('toggle') pass immediately. Saves and re-renders.
   * @param k - 'on' or a key from AUTO_KEYS
   */
  function toggleAuto(k) {
    if (k === 'on') S.auto.on = !S.auto.on; else if (k in S.auto) S.auto[k] = !S.auto[k];
    sfx('ui'); if (S.auto.on) autoManage('toggle'); save(); renderAll();
  }

  /**
   * Relative priority of staffing each room type, used by autoCrewPosts. Higher means crew are
   * assigned there first; armour is 0 (never staffed).
   */
  const ROOM_NEED = { reactor: 1.2, weapon: 1.0, engine: 0.9, shield: 0.9, bridge: 0.85, medbay: 0.5, quarters: 0.3, sys: 0.5, util: 0.4, cargo: 0.3, armor: 0 };

  /**
   * Auto-assign idle crew and the captain to deck stations.
   *
   * Idle healthy crew (highest level first) pick the room with the best score: role suitability
   * (CROLE fav 1.7x vs 0.45x) times room need, divided by how crowded it is. Need rises with room
   * damage, breaches, injured crew (medbay) and combat (weapons). Empty module slots count little.
   * The captain goes to the bridge, or to a manned gun if gunnery is the best skill and a fight is
   * hot.
   * @param hot - true when combat is happening or imminent
   * @returns true if any assignment changed
   */
  function autoCrewPosts(hot) {
    const lay = deckLayout(), D = ensureDeck();
    const injured = (S.crew || []).some((c) => c.hp < 70);
    // how badly a room needs a person
    const need = (rm) => {
      let n = ROOM_NEED[rm.type] || 0;
      if (rm.type === 'weapon' && (hot || S.slots.weapon[rm.slot[1]])) n *= hot ? 1.5 : 1;
      if (rm.slot && !S.slots[rm.slot[0]][rm.slot[1]] && rm.type !== 'bridge') n *= 0.2;
      if (rm.type === 'medbay' && injured) n *= 2.2;
      const st = D.r[rm.id]; n *= 1 + (100 - st.hp) / 100 + st.br * 0.4;
      return n;
    };
    // assign each idle crew member to the best-scoring room with free capacity
    const idle = (S.crew || []).filter((c) => !c.post && c.hp >= 30).sort((a, b) => b.lvl - a.lvl);
    let changed = false;
    idle.forEach((c) => {
      let best = null, bs = 0;
      lay.rooms.forEach((rm) => {
        const cap = RTYPE[rm.type].cap; if (!cap) return;
        const occ = occupants(rm.id).crew.length; if (occ >= cap) return;
        const s = (CROLE[c.role].fav.includes(rm.type) ? 1.7 : 0.45) * need(rm) / (1 + occ * 0.7);
        if (s > bs) { bs = s; best = rm; }
      });
      if (best) { c.post = best.id; changed = true; }
    });
    // captain: guns in a fight if gunnery leads, otherwise the bridge
    const want = hot && skill('gunnery') > Math.max(skill('piloting'), skill('tactics')) ? (lay.rooms.find((r) => r.type === 'weapon' && S.slots.weapon[r.slot[1]]) || lay.byId.br).id : 'br';
    if (D.cap !== want && lay.byId[want]) { D.cap = want; changed = true; }
    return changed;
  }

  /**
   * Signature of the last power preset autoPower applied (name, power cap, ship). Prevents
   * re-applying the same preset every tick.
   */
  let lastPresetSig = '';

  /**
   * Pick and apply a power preset for the situation.
   *
   * In pirate battles chooses 'defense', 'offense' or 'evasion' from hull fractions, enemy hull and
   * weapon state and range; when otherwise hot, offense if hull is above 60% else defense; otherwise
   * 'balanced'. Skips if the signature is unchanged and the draw fits the cap.
   * @param ctx - calling context string (unused here)
   * @param hot - true when a fight is near
   * @returns true if a preset was applied
   */
  function autoPower(ctx, hot) {
    let name = 'balanced';
    const hf = hullFrac();
    if (enc && enc.type === 'pirate' && enc.enemy) {
      const E = enc.enemy;
      name = hf < 0.4 ? 'defense' : (E.hull < E.hullMax * 0.4 || E.sys.weapons < 40) ? 'offense' : E.hull > S.hull * 1.5 ? 'defense' : 'offense';
      if (enc.bt && enc.bt.range >= 4 && hf < 0.5) name = 'evasion';
    } else if (hot) name = hf > 0.6 ? 'offense' : 'defense';
    const sig = name + '|' + powerCap() + '|' + S.ship;
    if (sig === lastPresetSig && powerDraw() <= powerCap()) return false;
    lastPresetSig = sig;
    applyPreset(name, true);
    return true;
  }

  /**
   * Auto damage control while in flight.
   *
   * Uses plating when hull is under 30%, a repair kit on a badly damaged or breached worst room, and
   * on alternate ticks (every tick in battle) spends spare parts to patch breaches or parts plus
   * metal to repair integrity. Does nothing when docked or damage is mild.
   * @param ctx - 'battle' for every-tick action
   * @returns true if something was used
   */
  function autoRepairs(ctx) {
    if (S.docked) return false;
    const r = worstRoom(), hf = hullFrac();
    if (hf < 0.3 && invN('item', 'plating')) return useItem('plating', 'auto');
    if (!r) return false;
    const st = rs(r.id), sev = (100 - st.hp) + st.br * 40;
    if (sev < 25) return false;
    if ((st.hp < 45 || st.br >= 2) && invN('item', 'repairkit')) return useItem('repairkit', 'auto');
    if (S.ticks % 2 && ctx !== 'battle') return false;
    if (st.br > 0 && invN('mat', 'parts') >= 1) { addInv('mat', 'parts', -1); patchRoom(r.id); return true; }
    if (st.hp < 85 && invN('mat', 'parts') >= 1 && invN('mat', 'metal') >= 1) { addInv('mat', 'parts', -1); addInv('mat', 'metal', -1); repairRoom(r.id, 16 * hands(r.id)); return true; }
    return false;
  }

  /**
   * Use a medkit automatically when crew are hurt (below 55 hp) and no medic can handle it, or two
   * or more are hurt, or anyone is below 30.
   * @returns true if a medkit was used
   */
  function autoMedical() {
    const hurt = (S.crew || []).filter((c) => c.hp < 55).length;
    if (!hurt) return false;
    const medic = S.crew.some((c) => c.role === 'medic' && c.hp >= 30);
    if (invN('item', 'medkit') && (!medic || hurt >= 2 || S.crew.some((c) => c.hp < 30))) return useItem('medkit', 'auto');
    return false;
  }

  /**
   * Burn a fuel cell when fuel is under 22% of capacity, in flight and away from a star.
   * @returns true if used
   */
  function autoSupplies() {
    if (!S.docked && S.fuel < fuelCap() * 0.22 && invN('item', 'fuelcell') && !nearStar()) return useItem('fuelcell', 'auto');
    return false;
  }

  /**
   * While docked, craft repair kits (target 2), medkits (1) and fuel cells (2) until stock is met or
   * crafting fails (max 3 per item).
   * @returns true if anything was crafted
   */
  function autoCraftStock() {
    if (!S.docked) return false;
    const want = [['repairkit', 'r-repairkit', 2], ['medkit', 'r-medkit', 1], ['fuelcell', 'r-fuelcell', 2]];
    let did = false;
    want.forEach(([it, rid, n]) => {
      let guard = 3;
      while (guard-- > 0 && invN('item', it) < n) { if (!craft(rid, 'auto')) break; did = true; }
    });
    return did;
  }

  /**
   * Run all enabled auto-management routines once.
   *
   * Called on toggle, on dock, during ticks and from autoBattle. Does nothing if auto is off or the
   * player is dead. Runs crew posts, power presets (undocked only), repairs, medical, supplies,
   * crafting (not in battle) and the port refit (on docking). 'Hot' means a battle or a hostile NPC
   * within 8 cells ready to fire.
   * @param ctx - 'battle', 'dock', 'toggle' or a tick label
   * @returns true if any routine changed something
   */
  function autoManage(ctx) {
    if (!S || !S.auto || !S.auto.on || S.dead) return;
    const A = S.auto;
    const hot = ctx === 'battle' || (!S.docked && L && L.npcs.some((n) => n.hostile && n.cool <= 0 && cheb(n, S.pos) <= 8));
    let ch = false;
    if (A.crew) ch = autoCrewPosts(hot) || ch;
    if (A.power && !S.docked) ch = autoPower(ctx, hot) || ch;
    if (A.repair) ch = autoRepairs(ctx) || ch;
    if (A.med) ch = autoMedical() || ch;
    if (A.items) ch = autoSupplies() || ch;
    if (A.craft && ctx !== 'battle') ch = autoCraftStock() || ch;
    if (A.port && ctx === 'dock' && S.docked) ch = autoPortService() || ch;
    if (ch && ctx === 'battle') { syncMeSys(); }
    return ch;
  }

  /**
   * Auto-management refit on landing: buys full hull repair (and resets all deck rooms to 100% with
   * no breaches) and tops up fuel as far as credits allow.
   *
   * Logs and toasts what was bought and saves.
   * @returns true if anything was bought
   */
  function autoPortService() {
    const done = [];
    const rc = repairCost();
    if (rc > 0 && rc <= S.credits) {
      S.credits -= rc; S.hull = hullMax();
      Object.values(ensureDeck().r).forEach((st) => { st.hp = 100; st.br = 0; });
      done.push('repairs ' + cr(rc));
    }
    const need = fuelCap() - S.fuel, n = Math.min(need, Math.floor(S.credits / REFUEL_PRICE));
    if (n > 0) { S.credits -= n * REFUEL_PRICE; S.fuel += n; done.push(n + ' fuel ' + cr(n * REFUEL_PRICE)); }
    if (!done.length) return false;
    addLog('Auto-management refit: ' + done.join(', ') + '.'); toast('Auto-refit: ' + done.join(', ') + '.'); sfx('coin', { vol: 0.4 });
    save(); return true;
  }

  /**
   * Auto-management hook for each battle turn.
   *
   * Runs autoManage('battle') and, with Supplies enabled and an EMP in stock, fires it when the
   * enemy is much stronger or hull is under 40% and range is 2 or less: enemy weapons and engines
   * drop to 0 for 3 turns (enc.bt.emp).
   */
  function autoBattle() {
    if (!btReady()) return;
    autoManage('battle');
    // an EMP when the fight is going badly
    const E = enc.enemy;
    if (S.auto.on && S.auto.items && invN('item', 'emp') && !(enc.bt.emp > 0) && (E.hull > S.hull * 1.25 || hullFrac() < 0.4) && enc.bt.range <= 2) {
      E.sys.weapons = 0; E.sys.engines = 0; enc.bt.emp = 3; addInv('item', 'emp', -1); logB('Auto-management fires an EMP charge: ' + E.name + ' goes dark.');
    }
  }

  /**
   * Count down an active EMP on the enemy each battle turn; when it ends enemy weapons and engines
   * return to at least 55%.
   */
  function battleEmpTick() {
    const bt = enc.bt; if (!(bt.emp > 0)) return;
    bt.emp--;
    if (bt.emp === 0) { const E = enc.enemy; E.sys.weapons = Math.max(E.sys.weapons, 55); E.sys.engines = Math.max(E.sys.engines, 55); logB('The enemy systems flicker back online.'); }
  }

  /**
   * Build the Auto-management box at the top of the Deck tab. Emits data-act='autotoggle' with
   * data-k = 'on' or a key from AUTO_KEYS.
   * @returns HTML string
   */
  function autoPanelHTML() {
    const A = S.auto;
    let h = '<div class="box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div><b>Auto-management</b> <span class="dim">· crew handle the ship (Shift+A)</span></div>' +
      abtn(A.on ? 'go' : '', 'autotoggle', { k: 'on' }, A.on ? 'ON' : 'OFF') + '</div>' +
      '<div class="pill-row" style="margin:6px 0 0">' + AUTO_KEYS.map(([k, l]) => '<button class="pchip' + (A[k] ? ' on' : '') + '" data-act="autotoggle" data-k="' + k + '" title="Toggle ' + l + '">' + l + '</button>').join('') + '</div>' +
      '<div class="note">When on: idle crew take the best posts, power follows the situation (offense, defence or evasion), damage control spends spare parts and kits where they matter most, crew are healed, fuel cells are burned when you run low, and workshops restock kits when you dock. Ship failures resolve themselves with the safest choice. The presets above still work any time.</div></div>';
    return h;
  }

  // ---------- The deck screen ----------

  /**
   * Id of the deck room currently selected on the Deck tab (default 'br'). Set by clicking the deck
   * canvas.
   */
  let deckSel = null, deckRects = [];
  /** Hex colour per deck room type, used for room outlines and titles on the deck canvas. */
  const ROOM_COL = { bridge: '#5aa9ff', reactor: '#ffd25a', engine: '#ff9a4d', weapon: '#ff6b6b', shield: '#4de3ff', sys: '#c08bff', util: '#7be08a', armor: '#8ea0c0', quarters: '#9bd0ff', medbay: '#ff8fb8', cargo: '#c9b27a' };
  /** Short upper-case room label per type, drawn on the deck canvas. */
  const ROOM_SHORT = { bridge: 'BRIDGE', reactor: 'REACTOR', engine: 'ENGINES', weapon: 'GUN', shield: 'SHIELD', sys: 'SYSTEMS', util: 'UTILITY', armor: 'ARMOUR', quarters: 'QUARTERS', medbay: 'MEDBAY', cargo: 'CARGO' };
  /**
   * Display name of a deck room: the type label, plus a 1-based number when the ship has several
   * slots of that kind.
   * @param rm - room from the deck layout
   */
  const roomName = (rm) => RTYPE[rm.type].label + (rm.slot && S.slots[rm.slot[0]].length > 1 ? ' ' + (rm.slot[1] + 1) : '');
  /**
   * Installed part (PART entry) in a room's slot, or null if the room has no slot or the slot is
   * empty.
   * @param rm - room from the deck layout
   */
  const roomPart = (rm) => (rm.slot ? PART[S.slots[rm.slot[0]][rm.slot[1]]] || null : null);
  /**
   * HTML for a small horizontal meter.
   * @param v - fill percentage (0..100, clamped)
   * @param col - CSS colour
   * @returns HTML string
   */
  const mbarH = (v, col) => '<span class="mbar"><i style="width:' + clamp(v, 0, 100) + '%;background:' + col + '"></i></span>';
  /** Colour for an integrity percentage: green above 66, amber above 33, otherwise red. */
  const hpCol = (v) => (v > 66 ? '#7be08a' : v > 33 ? '#ffb84d' : '#ff5d5d');

  /**
   * Build the Deck tab: header (reactor draw, brownout, power plan buttons), auto panel, crew
   * requirement, the canvas, selected room detail and crew roster.
   *
   * Emits data-act='dkpreset' (data-k = balanced/offense/defense/evasion). Shows the port header
   * when docked. Falls back to selecting the bridge if deckSel is invalid. The canvas is painted
   * separately by drawDeck.
   * @returns HTML string
   */
  function deckHTML() {
    const lay = deckLayout(), D = ensureDeck();
    const draw = powerDraw(), capP = powerCap(), brown = brownout();
    let h = !S.docked ? '' : portHeader();
    h += '<div class="box deckhead"><div><b>' + esc(S.ship) + '</b> <span class="dim">· deck plan · ' + lay.rooms.length + ' stations</span></div>' +
      '<div class="pwrow"><span>Reactor ' + draw + ' / ' + capP + (brown < 1 ? ' <b class="bad">BROWNOUT</b>' : '') + '</span>' + mbarH(100 * draw / Math.max(1, capP), brown < 1 ? '#ff5d5d' : '#ffd25a') + '</div>' +
      '<div class="pill-row" style="margin:6px 0 0"><span class="dim" style="align-self:center">Power plan:</span>' +
      ['balanced', 'offense', 'defense', 'evasion'].map((k) => abtn('sm', 'dkpreset', { k }, k[0].toUpperCase() + k.slice(1))).join('') + '</div>' +
      '<div class="note">Crew ' + S.crew.length + ' / ' + crewCap() + ' bunks · payroll ' + cr(totalWage()) + ' per day.' + (damaged() ? ' <span class="bad">Damage aboard.</span>' : '') + '</div></div>';
    h += autoPanelHTML() + crewReqHTML();
    h += '<div class="deckwrap"><canvas id="deckcv" aria-label="Top-down ship deck plan. Click a station."></canvas></div>';
    if (!deckSel || !lay.byId[deckSel]) deckSel = 'br';
    h += deckDetailHTML(lay.byId[deckSel]);
    h += rosterHTML();
    return h;
  }

  /**
   * Build the card for one selected room.
   *
   * Shows efficiency, integrity, breach level, power controls, description, repair and patch
   * buttons, the slot part, and station crew. Emits data-act values 'dkpower' (id, d = +/-1),
   * 'dkrepair', 'dkpatch', 'slotsel' (data-type, data-idx; only while docked), 'dkunassign' and
   * 'dkassign' (id, room; id 'cap' for the captain).
   * @param rm - room from the deck layout
   * @returns HTML string
   */
  function deckDetailHTML(rm) {
    const st = rs(rm.id), T = RTYPE[rm.type], eff = roomEff(rm), part = roomPart(rm);
    let h = '<div class="box roomcard"><div class="rtitle"><b style="color:' + ROOM_COL[rm.type] + '">' + esc(roomName(rm)) + '</b>' +
      '<span class="dim"> · efficiency ' + Math.round(eff * 100) + '%</span></div>';
    h += '<div class="rrow"><span>Integrity</span>' + mbarH(st.hp, hpCol(st.hp)) + '<b>' + Math.round(st.hp) + '%</b></div>';
    if (st.br > 0) h += '<div class="rrow"><span class="bad">Hull breach</span><b class="bad">' + '▮'.repeat(st.br) + '▯'.repeat(3 - st.br) + '</b><span class="dim">leaks hull and cuts output</span></div>';
    // power level controls (0-3)
    if (T.power) {
      h += '<div class="rrow"><span>Power</span><span class="pwctl">' + abtn('sm', 'dkpower', { id: rm.id, d: -1 }, '−', st.pw <= 0) +
        '<b class="pwlvl">' + '▮'.repeat(st.pw) + '▯'.repeat(3 - st.pw) + '</b>' + abtn('sm', 'dkpower', { id: rm.id, d: 1 }, '+', st.pw >= 3) + '</span><span class="dim">' + Math.round(PW_F[st.pw] * brownout() * 100) + '% output</span></div>';
    }
    h += '<div class="note">' + esc(roomBlurb(rm)) + '</div>';
    h += '<div class="pill-row" style="margin:8px 0 0">' + abtn('go', 'dkrepair', { id: rm.id }, 'Repair (1 turn)', st.hp >= 100 || !!(enc)) +
      abtn('amberbtn', 'dkpatch', { id: rm.id }, 'Patch breach (1 turn)', st.br <= 0 || !!enc) + '</div>';
    // module slot: shows the fitted part and the picker when open
    if (rm.slot) {
      const on = slotSel && slotSel.type === rm.slot[0] && slotSel.idx === rm.slot[1];
      h += '<div class="slot' + (part ? '' : ' empty') + '" style="margin-top:8px"><div class="sinfo"><div class="sname">' + (part ? esc(part.name) : 'Empty ' + SLOT_LABEL[rm.slot[0]].toLowerCase() + ' slot') + '</div>' +
        (part ? '<div class="sub">' + esc(partFx(part)) + '</div>' : '') + '</div><div class="sbtn"><button class="btn sm' + (on ? ' go' : '') + '" data-act="slotsel" data-type="' + rm.slot[0] + '" data-idx="' + rm.slot[1] + '"' + (S.docked ? '' : ' disabled') + '>' + (on ? 'Close' : part ? 'Modify' : 'Fit') + '</button></div></div>';
      if (on) h += slotPickerHTML(rm.slot[0], rm.slot[1]);
      if (!S.docked) h += '<div class="note">Land at an outfitter to swap parts.</div>';
    }
    // station crew list and assignment buttons
    if (T.cap > 0) {
      const o = occupants(rm.id);
      h += '<div class="plabel">Station crew <span class="dim">(' + (o.crew.length + (o.cap ? 1 : 0)) + ' / ' + T.cap + ')</span></div>';
      if (o.cap) h += '<div class="crewline"><span>⚑ ' + esc(S.cap.name) + ' <span class="dim">captain</span></span>' + abtn('sm', 'dkunassign', { id: 'cap' }, 'Relieve') + '</div>';
      o.crew.forEach((c) => { h += '<div class="crewline"><span>' + esc(c.name) + ' <span class="dim">' + CROLE[c.role].label + ' ' + c.lvl + (CROLE[c.role].fav.includes(rm.type) ? ' · suited' : '') + '</span></span>' + abtn('sm', 'dkunassign', { id: c.id }, 'Relieve') + '</div>'; });
      // offer unassigned crew and the captain when a post is free
      const free = (o.crew.length + (o.cap ? 1 : 0)) < T.cap;
      if (free) {
        let any = false;
        if (!o.cap) { h += '<div class="crewline"><span>⚑ ' + esc(S.cap.name) + ' <span class="dim">captain' + (ensureDeck().cap ? ' (at ' + esc(roomName(deckLayout().byId[ensureDeck().cap])) + ')' : '') + '</span></span>' + abtn('sm go', 'dkassign', { id: 'cap', room: rm.id }, 'Take station') + '</div>'; any = true; }
        S.crew.filter((c) => c.post !== rm.id).forEach((c) => {
          any = true;
          h += '<div class="crewline"><span>' + esc(c.name) + ' <span class="dim">' + CROLE[c.role].label + ' ' + c.lvl + (c.post ? ' · at ' + esc(roomName(deckLayout().byId[c.post])) : ' · idle') + (CROLE[c.role].fav.includes(rm.type) ? ' · suited' : '') + '</span></span>' + abtn('sm go', 'dkassign', { id: c.id, room: rm.id }, 'Assign') + '</div>';
        });
        if (!any) h += '<div class="note">No one else to assign. Hire crew at a spaceport bar.</div>';
      }
    }
    return h + '</div>';
  }

  /**
   * One-sentence description of what a room type does, shown in the room card.
   * @param rm - room from the deck layout
   */
  function roomBlurb(rm) {
    return ({
      bridge: 'Command. Pilots and officers here sharpen evasion and manoeuvres.',
      reactor: 'Feeds the whole ship. Damage here shrinks the power budget; engineers keep it humming.',
      engine: 'Thrust and evasion. More power means more speed.',
      weapon: 'A turret station. Power and a gunner raise damage.',
      shield: 'Shield capacity scales with this core.',
      sys: 'A systems rack (the part in it works regardless).',
      util: 'A utility bay. Part effects work regardless; keep it intact.',
      armor: 'Plating: its damage reduction weakens as the plating is damaged.',
      quarters: 'Bunks. Medics here heal the crew faster.',
      medbay: 'Heals injured crew quickly when staffed by a medic.',
      cargo: 'The hold. A breach here vents cargo into space.'
    })[rm.type];
  }

  /**
   * Build the crew roster at the bottom of the Deck tab: captain, then each crew member with role,
   * trait, wage or slave unrest, health, post and a 'dkdismiss' button (data-act='dkdismiss',
   * data-id = crew id).
   * @returns HTML string
   */
  function rosterHTML() {
    let h = '<h3 class="sec">Crew <span class="dim">(' + S.crew.length + ' / ' + crewCap() + ')</span></h3>';
    const D = ensureDeck(), lay = deckLayout();
    h += '<div class="crewcard"><div><b>⚑ ' + esc(S.cap.name) + '</b> <span class="dim">captain · ' + (D.cap ? esc(roomName(lay.byId[D.cap])) : 'idle') + '</span></div></div>';
    if (!S.crew.length) h += '<div class="note">You fly alone. Spaceport bars have crew for hire; rescued survivors and derelict finds may also sign on.</div>';
    S.crew.forEach((c) => {
      h += '<div class="crewcard"><div><b>' + esc(c.name) + '</b> <span class="dim">' + CROLE[c.role].label + ' ' + c.lvl + ' · ' + TRAIT[c.trait].label + (c.slave ? ' · <span class="bad">slave (unrest ' + Math.round(100 - c.loy) + '%)</span>' : ' · ' + cr(c.wage) + '/day') + '</span>' +
        '<div class="rrow"><span>Health</span>' + mbarH(c.hp, hpCol(c.hp)) + '<span class="dim">' + (c.post ? 'at ' + esc(roomName(lay.byId[c.post])) : 'idle') + '</span></div></div>' +
        '<div>' + abtn('sm danger', 'dkdismiss', { id: c.id }, 'Dismiss') + '</div></div>';
    });
    return h;
  }

  /**
   * Paint the top-down deck plan on the #deckcv canvas.
   *
   * Runs only on the deck tab. Sizes the canvas for the device pixel ratio, draws the hull outline
   * and engine glow, then each room (tinted by efficiency, damage fill, flashing breach marker,
   * label, part name, power pips and crew dots). Fills deckRects with each room's screen rectangle
   * for click hit testing. Redrawn by a 160 ms timer for animation.
   */
  function drawDeck() {
    // size the canvas for the pixel ratio
    const cv = $('#deckcv'); if (!cv || tab !== 'deck' || !S) return;
    const r = cv.getBoundingClientRect(), W = r.width, H = r.height, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const lay = deckLayout(), D = ensureDeck();
    const rh = H * 0.74, rw = Math.min(W * 0.9, rh * (0.55 + 0.06 * lay.size)), x0 = (W - rw) / 2, y0 = H * 0.15;
    // hull shape
    // hull outline
    const hx = x0 - 10, hw = rw + 20;
    ctx.beginPath();
    ctx.moveTo(W / 2, 4);
    ctx.bezierCurveTo(W / 2 + hw * 0.32, y0 * 0.55, hx + hw, y0 * 0.75, hx + hw, y0 + 14);
    ctx.lineTo(hx + hw, y0 + rh - 6);
    ctx.lineTo(hx + hw - 18, y0 + rh + H * 0.1);
    ctx.lineTo(hx + 18, y0 + rh + H * 0.1);
    ctx.lineTo(hx, y0 + rh - 6);
    ctx.lineTo(hx, y0 + 14);
    ctx.bezierCurveTo(hx, y0 * 0.75, W / 2 - hw * 0.32, y0 * 0.55, W / 2, 4);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#162238'); g.addColorStop(1, '#0a1220');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(77,227,255,.55)'; ctx.lineWidth = 2; ctx.stroke();
    // engine glow
    const eg = ctx.createRadialGradient(W / 2, y0 + rh + H * 0.1, 2, W / 2, y0 + rh + H * 0.1, 40);
    eg.addColorStop(0, 'rgba(255,170,80,.55)'); eg.addColorStop(1, 'rgba(255,170,80,0)');
    ctx.fillStyle = eg; ctx.fillRect(W / 2 - 50, y0 + rh, 100, H * 0.14);
    const phase = (Date.now() / 600) % 1;
    deckRects = [];
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // draw each room and record its hit rectangle
    lay.rooms.forEach((rm) => {
      const st = D.r[rm.id], x = x0 + rm.x * rw, y = y0 + rm.y * rh, w = rm.w * rw, hh = rm.h * rh;
      deckRects.push({ id: rm.id, x, y, w, h: hh });
      const T = RTYPE[rm.type], col = ROOM_COL[rm.type], off = T.power && st.pw === 0;
      const eff = roomEff(rm);
      ctx.fillStyle = off ? '#101624' : 'rgba(' + hexRgb(col) + ',' + (0.1 + 0.16 * Math.min(1, eff)) + ')';
      rr(ctx, x, y, w, hh, 6); ctx.fill();
      ctx.lineWidth = deckSel === rm.id ? 3 : 1.5;
      ctx.strokeStyle = deckSel === rm.id ? '#ffd25a' : st.hp <= 0 ? '#555' : st.hp < 35 ? '#ff5d5d' : st.hp < 70 ? '#ffb84d' : col;
      rr(ctx, x, y, w, hh, 6); ctx.stroke();
      // red tint for missing integrity, then breach marker
      if (st.hp < 100) { ctx.fillStyle = 'rgba(255,60,60,.16)'; rr(ctx, x, y + hh * st.hp / 100, w, hh * (1 - st.hp / 100), 6); ctx.fill(); }
      if (st.br > 0) {                                   // breach: flashing jagged tear
        ctx.strokeStyle = 'rgba(255,70,50,' + (0.5 + 0.5 * Math.sin(phase * 6.283)) + ')'; ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let k = 0; k < 5; k++) { const px = x + w * (0.2 + 0.15 * k), py = y + hh * (k % 2 ? 0.25 : 0.7); if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
        ctx.stroke();
        ctx.fillStyle = '#ff5d5d'; ctx.font = 'bold 10px ui-monospace, monospace'; ctx.fillText('BREACH ' + st.br, x + w / 2, y + 10);
      }
      ctx.fillStyle = off ? '#667' : '#dfe9ff'; ctx.font = '600 ' + clamp(Math.min(w / 9, 11), 8, 11) + 'px ui-monospace, monospace';
      const part = roomPart(rm);
      ctx.fillText(ROOM_SHORT[rm.type] + (rm.slot && S.slots[rm.slot[0]].length > 1 ? ' ' + (rm.slot[1] + 1) : ''), x + w / 2, y + hh / 2 - (hh > 40 ? 8 : 0));
      if (hh > 40) { ctx.fillStyle = part ? '#9fb4d6' : '#566'; ctx.font = '9px ui-monospace, monospace'; ctx.fillText(part ? part.name.slice(0, Math.max(8, Math.floor(w / 6))) : rm.slot ? 'empty' : '', x + w / 2, y + hh / 2 + 5); }
      if (T.power) {                                     // power pips
        for (let k = 0; k < 3; k++) { ctx.fillStyle = k < st.pw ? '#ffd25a' : 'rgba(255,255,255,.12)'; ctx.fillRect(x + 5 + k * 9, y + hh - 9, 7, 5); }
      }
      // captain flag and crew initials, coloured by health
      // crew markers
      const o = occupants(rm.id); let cx = x + w - 10;
      const dots = []; if (o.cap) dots.push({ ch: '⚑', c: '#ffd25a' });
      o.crew.forEach((c) => dots.push({ ch: c.name[0], c: c.hp < 30 ? '#ff5d5d' : c.hp < 60 ? '#ffb84d' : '#7be08a' }));
      dots.forEach((d) => { ctx.fillStyle = '#0a1220'; ctx.beginPath(); ctx.arc(cx, y + hh - 11, 8, 0, 6.2832); ctx.fill(); ctx.strokeStyle = d.c; ctx.lineWidth = 1.5; ctx.stroke(); ctx.fillStyle = d.c; ctx.font = 'bold 9px ui-monospace, monospace'; ctx.fillText(d.ch, cx, y + hh - 11); cx -= 19; });
    });
  }

  /**
   * Trace a rounded-rectangle path on a canvas context (does not fill or stroke).
   * @param ctx - 2D context
   * @param x - left
   * @param y - top
   * @param w - width
   * @param h - height
   * @param r - corner radius (clamped to half the smaller side)
   */
  function rr(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  /**
   * Convert '#rrggbb' to a 'r,g,b' string for use inside rgba().
   * @param hex - colour with leading #
   */
  function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255); }

  /**
   * Handle clicks on the deck canvas: select the room under the pointer (deckSel), close any open
   * slot picker and re-render the panel.
   */
  document.addEventListener('pointerup', (e) => {
    if (!e.target || e.target.id !== 'deckcv') return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const hit = deckRects.find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
    if (hit) { deckSel = hit.id; slotSel = null; sfx('ui', { vol: 0.4 }); renderPanel(); }
  });

  /**
   * Redraw the deck canvas every 160 ms while the Deck tab is visible and the page is not hidden.
   */
  setInterval(() => { if (tab === 'deck' && S && !document.hidden && $('#deckcv')) drawDeck(); }, 160);

  /**
   * Build the crew-requirement box for large ships (empty string when minCrew() is 0).
   *
   * Shows manning bar, status text, upkeep, and while docked the 'hands' buttons (data-act='hands',
   * data-n = 1, 5 or 10).
   * @returns HTML string
   */
  function crewReqHTML() {
    const m = minCrew(); if (!m) return '';
    const have = crewHealthy().length + 1, mp = manning();
    return '<div class="box"><b>Crew requirement</b> <span class="dim">· ' + esc(S.ship) + ' needs ' + m + ' hands to run properly</span>' +
      '<div class="rrow"><span>Manning</span>' + mbarH(mp * 100, mp >= 1 ? '#7be08a' : mp >= 0.5 ? '#ffb84d' : '#ff5d5d') + '<b>' + have + ' / ' + m + '</b></div>' +
      '<div class="note">' + (mp >= 1 ? 'Fully manned.' : mp >= 0.5 ? 'Under-crewed: every station runs at ' + Math.round(manningMul() * 100) + '% and breakdowns are more likely.' : '<span class="bad">Skeleton crew: you cannot leave dock or jump until you have at least ' + Math.ceil(m * 0.5) + ' hands.</span>') +
      ' Large hulls wear down each day unless engineers keep up' + (upkeep() ? '; dock upkeep is ' + cr(upkeep()) + '/day' : '') + '.</div>' +
      (S.docked ? '<div class="pill-row" style="margin:6px 0 0">' + abtn('go', 'hands', { n: 1 }, 'Sign on 1 deckhand') + abtn('go', 'hands', { n: 5 }, 'Sign on 5') + abtn('go', 'hands', { n: 10 }, 'Sign on 10') + '<span class="dim" style="align-self:center">320 cr each, level 1, wages 30-40/day</span></div>' : '') + '</div>';
  }

  // ======================================================================
  // 13. PEOPLE AND MESSAGES
  // Named friends and rivals, and the message inbox.
  // ======================================================================

  // ---------- People: friends and rivals ----------

  /**
   * Days remaining before a person recovers from a fight and will fight again, or 0.
   * @param p - patron/person with name
   */
  const personCool = (p) => { const q = S.people && S.people[pkey(p)]; return q && q.cool > S.day ? q.cool - S.day : 0; };
  /**
   * Key identifying a person in S.people: 'system|planet|name' of the current location.
   * @param p - person with a name
   */
  const pkey = (p) => S.system + '|' + S.planet + '|' + p.name;
  /**
   * Relationship score (-100..100) with a person, 0 if unknown.
   * @param p - person
   */
  const personRel = (p) => { const q = S.people && S.people[pkey(p)]; return q ? q.rel : 0; };

  /**
   * Change relationship with a person, creating their S.people record if needed.
   *
   * Clamps to -100..100. Keeps at most 60 records, forgetting those with the smallest absolute
   * relation.
   * @param p - person
   * @param d - relationship delta
   * @returns the new relationship value
   */
  function bumpRel(p, d) {
    S.people = S.people || {};
    let q = S.people[pkey(p)];
    if (!q) q = S.people[pkey(p)] = { name: p.name, role: p.role, fac: p.fac, sys: S.system, planet: S.planet, rel: 0, seed: String(p.seed).split('|').slice(0, 2).join('|'), dead: false };
    q.rel = clamp(q.rel + d, -100, 100);
    const keys = Object.keys(S.people);
    if (keys.length > 60) {                              // forget the least memorable
      keys.sort((a, b) => Math.abs(S.people[a].rel) - Math.abs(S.people[b].rel));
      for (let i = 0; i < keys.length - 60; i++) delete S.people[keys[i]];
    }
    return q.rel;
  }

  /**
   * Label for a relationship score: Close friend (60+), Friend (30+), Friendly (10+), Unfriendly
   * (-8), Rival (-25), Enemy (-50), else ''.
   */
  const relTag = (r) => (r >= 60 ? 'Close friend' : r >= 30 ? 'Friend' : r >= 10 ? 'Friendly' : r <= -50 ? 'Enemy' : r <= -25 ? 'Rival' : r <= -8 ? 'Unfriendly' : '');
  /**
   * CSS class for a relationship score: 'is-friend' at 30+, 'is-foe' at -25 or lower, else ''.
   */
  const relMood = (r) => (r >= 30 ? 'is-friend' : r <= -25 ? 'is-foe' : '');

  /**
   * Handle a bar-patron social action (UI action from the bar panel).
   *
   * Each action may be used once per patron per night (S.bar.soc flags) and appends a line to the
   * patron's chat log (max 3 lines). Actions: steal (delegates to pickpocket), befriend (skill-based
   * chance to raise relation), provoke (may start a brawl; has a cooldown after a fight), spar
   * (starts a friendly or hostile fist fight unless recently brawled or on cooldown), favor (needs
   * relation 30+, 14-day cooldown; gives fuel, credits or a market tip).
   * @param pid - patron id
   * @param how - 'steal', 'befriend', 'provoke', 'spar' or 'favor'
   */
  function barSocial(pid, how) {
    const p = barPatrons().find((x) => x.id === +pid); if (!p) return;
    S.bar.soc = S.bar.soc || {};
    const lines = S.bar.chat[p.id] = S.bar.chat[p.id] || [];
    const used = (k) => S.bar.soc[p.id + k];
    const say = (t) => { lines.push(t); if (lines.length > 3) lines.shift(); };
    const r0 = personRel(p);
    // delegate theft to pickpocket
    if (how === 'steal') return pickpocket(pid);
    // befriend: one try per night, chance from diplomacy skill and current relation
    if (how === 'befriend') {
      if (used('b')) return toast('You have already tried this tonight.');
      S.bar.soc[p.id + 'b'] = true;
      const chance = clamp(0.4 + 0.055 * skill('diplomacy') + 0.01 * r0 + (isPath('envoy') ? 0.1 : 0), 0.1, 0.92);
      if (rand() < chance) { const r = bumpRel(p, rint(10, 18)); say('“You’re all right, ' + S.cap.name + '. Stay in touch.”'); toast(p.name + ' warms to you.'); sfx('good'); gainXp(2, 'friend'); }
      else { bumpRel(p, -3); say('“Hm. Not tonight.”'); sfx('deny'); }
    // provoke: relation drops, 65% chance of a brawl
    } else if (how === 'provoke') {
      if (S.bar.soc[p.id + 'p']) return;
      if (personCool(p)) return toast(p.name + ' is nursing bruises. Come back in ' + personCool(p) + ' days.');
      S.bar.soc[p.id + 'p'] = true;
      bumpRel(p, -rint(14, 22));
      sfx('deny');
      if (rand() < 0.65) { saveSoon(); return startBrawl({ title: 'Bar fight!', msg: p.name + ' takes a swing at you.', foes: mkFoes(p, personRel(p) <= -40 ? 2 : 1), pkey: pkey(p), started: true }); }
      say('“Watch yourself.” ' + p.name + ' glares but backs off.');
    // spar: always a brawl, friendly if relation is 15+
    } else if (how === 'spar') {
      bumpRel(p, 0);
      if (personCool(p)) return toast(p.name + ' is nursing bruises. Come back in ' + personCool(p) + ' days.');
      if (brawlRecent() >= 4) return toast('You are too banged up and too notorious to start another fight.');
      saveSoon();
      return startBrawl({ title: r0 >= 15 ? 'Friendly spar' : 'Fistfight', msg: r0 >= 15 ? p.name + ' grins and squares up.' : 'You challenge ' + p.name + ' to a fistfight.', foes: mkFoes(p, 1), pkey: pkey(p), friendly: r0 >= 15, started: true });
    // favor: random reward from a friend
    } else if (how === 'favor') {
      if (used('f')) return toast('You already asked for a favor.');
      if (r0 < 30) return toast('You are not close enough to ask for favors.');
      { const fq = S.people && S.people[pkey(p)]; if (fq && fq.fav > S.day) return toast(p.name + ' helped you recently. Give it ' + (fq.fav - S.day) + ' more days.'); if (fq) fq.fav = S.day + 14; }
      S.bar.soc[p.id + 'f'] = true;
      const r = rand();
      if (r < 0.34) { S.fuel = Math.min(fuelCap(), S.fuel + 25); say('“Topped your tanks, on me.” (+25 fuel)'); }
      else if (r < 0.67) { const c = rint(300, 1400); S.credits += c; say('“Pay me back never.” (+' + cr(c) + ')'); }
      else { const t = pick(SYS[S.system].links), com = pick(Object.keys(SYS[t].trade)); const prices = {}; Object.keys(SYS[t].trade).forEach((c) => { prices[c] = priceAt(t, c, S.day); }); S.seen[t] = { day: S.day, prices, rumor: true }; say('“Insider tip: ' + com + ' sells high in ' + t + ' right now.”'); }
      sfx('good');
    }
    // persist and refresh after any action that did not return early
    save(); renderPanel(); renderStats();
  }

  /** Save immediately (named for use before starting a brawl); currently just calls save(). */
  const saveSoon = () => save();

  /**
   * Build brawl opponents for a person.
   *
   * The first foe is the person; extra foes get random names. n extra foes with a 20% chance of one
   * more. HP is 30-46, plus 8 in pirate space and 6 for hotheads. Each foe may carry a gun with
   * probability gunP.
   * @param p - person being fought
   * @param n - base number of foes
   * @param gunP - optional chance a foe has a gun (default 0.6 pirate space, 0.4 unlawful, 0.14
   * lawful)
   * @returns array of {name, hp, atk, gun}
   */
  function mkFoes(p, n, gunP) {
    const f = sysFaction(S.system), tough = f === 'pirate' ? 8 : 0, out = [];
    if (gunP === undefined) gunP = f === 'pirate' ? 0.6 : !isLawful(S.system) ? 0.4 : 0.14;
    for (let i = 0; i < n + (rand() < 0.2 ? 1 : 0); i++) out.push({ name: i === 0 ? p.name : pick(C.FIRST) + ' ' + pick(C.LAST), hp: rint(30, 46) + tough + (i === 0 && /hothead/.test(p.role) ? 6 : 0), atk: 1, gun: rand() < gunP });
    return out;
  }

  // ---------- Messages inbox ----------

  /** Display names for message kinds (S.msgs[i].kind). */
  const MSG_KIND = { friend: 'Friend', gov: 'Government', enemy: 'Enemy', crew: 'Crew', info: 'News' };
  /**
   * Count of messages that are unread or still awaiting an answer (state 'open'); drives the tab
   * badge.
   */
  const unreadMsgs = () => (S.msgs || []).filter((m) => !m.read || m.state === 'open').length;

  /**
   * Add a message to the inbox.
   *
   * Assigns id, day, unread flag and state ('open' if it carries an offer, else 'info'); offers get
   * an expiry day (default 8 days). Newest first, at most 40 kept. Plays a sound, toasts and
   * refreshes tabs.
   * @param m - message {from, kind, subject, body, offer?, exp?}
   */
  function addMsg(m) {
    S.msgs = S.msgs || [];
    m.id = S.msgId = (S.msgId || 0) + 1; m.day = S.day; m.read = false; m.state = m.offer ? 'open' : 'info';
    if (m.offer) m.exp = S.day + (m.exp || 8);
    S.msgs.unshift(m); if (S.msgs.length > 40) S.msgs.length = 40;
    sfx('ui', { vol: 0.5 }); toast('✉ New message from ' + m.from + '.'); try { renderTabs(); } catch (e) { /* ui not ready */ }
  }

  /**
   * Create a throwaway patron object so offerFor0 can generate a mission for a message.
   * @param role - key of C.ROLES
   * @param fac - faction id
   * @param name - sender name
   */
  function pseudoPatron(role, fac, name) { return { id: -1 - Math.floor(rand() * 1e6), seed: 'm|' + S.day + '|' + Math.floor(rand() * 1e6), role, fac, name }; }

  /**
   * Build a message carrying a job offer made from a generated mission.
   *
   * Tries up to 6 times to generate a mission through offerFor0. Applies a reward multiplier and
   * records the pickup location for missions that need cargo space. Returns the message to pass to
   * addMsg, or null.
   * @param from - sender name
   * @param role - preferred role key, or falsy for random
   * @param fac - faction id
   * @param subject - subject line
   * @param intro - opening text
   * @param kindFilter - optional list of allowed role kinds
   * @param bonus - reward multiplier (default 1)
   * @returns message object or null
   */
  function msgMission(from, role, fac, subject, intro, kindFilter, bonus) {
    for (let i = 0; i < 6; i++) {
      const roles = Object.keys(C.ROLES).filter((r) => C.ROLES[r].kind !== 'rumor' && (!kindFilter || kindFilter.includes(C.ROLES[r].kind)));
      const p = pseudoPatron(role && C.ROLES[role] ? role : pick(roles), fac, from);
      const m = offerFor0(p); if (!m) continue;
      m.reward = Math.round(m.reward * (bonus || 1)); m.giver = from;
      const at = m.hold ? { sys: S.system, planet: S.planet } : null;
      return { from, kind: null, fac, subject, body: intro + ' ' + m.desc + ' Pay ' + cr(m.reward) + ', due day ' + m.deadline + '.' + (at ? ' Cargo or passengers are collected at ' + at.planet + ' (' + at.sys + ').' : ''), offer: { type: 'mission', m, at }, exp: 7, _lag: S.day };
    }
    return null;
  }

  /**
   * Send a petition message from the crew asking for a bonus (2x payroll plus 100 cr per head),
   * expiring in 6 days. Accepted via msgAct 'petition'.
   */
  function crewPetition() {
    const c = Math.round(totalWage() * 2 + 100 * crewNonSlave().length);
    addMsg({ from: 'The crew', kind: 'crew', subject: 'Petition: shore leave and a bonus', body: 'We have been working hard and the mood below decks is sour. A bonus of ' + cr(c) + ' and a few days of leave would go a long way, Captain.', offer: { type: 'petition', amt: c }, exp: 6 });
  }

  /**
   * Daily inbox update.
   *
   * Runs underworld daily logic, expires lapsed offers, pays back due loans, and with a 24% chance
   * (and fewer than 5 open offers) sends one new message: a government contract, a friend's request
   * or tip, or an enemy demand (warrant notice, tribute, raider protection).
   */
  function msgDay() {
    S.msgs = S.msgs || [];
    uwDay();
    // expire old offers
    S.msgs.forEach((m) => { if (m.state === 'open' && S.day > m.exp) { m.state = 'expired'; m.result = 'The offer lapsed.'; } });
    // repay due loans
    (S.loans || []).forEach((l) => { if (!l.done && S.day >= l.day) { l.done = true; S.credits += l.amt; addMsg({ from: l.name, kind: 'friend', fac: null, subject: 'Paid back', body: '“Thanks for the loan, Captain. Here is ' + cr(l.amt) + ' with a little extra for the trouble.”' }); } });
    S.loans = (S.loans || []).filter((l) => !l.done);
    // chance of a new message today
    if (S.msgs.filter((m) => m.state === 'open').length >= 5 || rand() > 0.24) return;
    const people = Object.values(S.people || {}).filter((q) => !q.dead);
    const friends = people.filter((q) => q.rel >= 30), foes = people.filter((q) => q.rel <= -25);
    const govs = C.FACTIONS.filter((f) => f.id !== 'pirate' && rep(f.id) >= 30);
    const r = rand();
    // government contract from a faction that likes you
    if (r < 0.34 && govs.length) {
      const f = pick(govs), who = (FAC[f.id].name.split(' ')[0]) + ' Command';
      const x = msgMission(who, pick(['officer', 'broker', 'scout']), f.id, f.name + ': contract offer', 'You have been recommended for work.', null, 1.12);
      if (x) { x.kind = 'gov'; addMsg(x); }
    // friend: loan, fuel request, job or market tip
    } else if (r < 0.62 && friends.length) {
      const q = pick(friends), q0 = Object.keys(S.people).find((k) => S.people[k] === q), t = rand();
      if (t < 0.34 && S.credits > 4000) {
        const amt = rint(500, Math.min(3000, Math.floor(S.credits * 0.25)));
        addMsg({ from: q.name, kind: 'friend', subject: 'Could you lend me a hand?', body: '“Captain, I am short this month. Could you wire me ' + cr(amt) + '? I will pay it back with interest, I swear.”', offer: { type: 'loan', amt, who: q0 }, exp: 6 });
      } else if (t < 0.55) {
        addMsg({ from: q.name, kind: 'friend', subject: 'Running on fumes', body: '“I am stuck near ' + q.sys + ' with a dry tank. Could you spare 20 fuel next time you pass?”', offer: { type: 'fuel', amt: 20, who: q0 }, exp: 8 });
      } else if (t < 0.8) {
        const x = msgMission(q.name, null, q.fac, 'A job, if you want it', '“I thought of you for this one.”', null, 1.15);
        if (x) { x.kind = 'friend'; addMsg(x); }
      } else {
        const sys = pick(SYS[S.system].links), com = pick(Object.keys(SYS[sys].trade)), prices = {};
        Object.keys(SYS[sys].trade).forEach((c) => { prices[c] = priceAt(sys, c, S.day); });
        S.seen[sys] = { day: S.day, prices, rumor: true };
        addMsg({ from: q.name, kind: 'friend', subject: 'Market tip', body: '“' + com + ' is fetching ' + cr(prices[com]) + '/t in ' + sys + ' right now. Thought you should know.”' });
      }
    // enemy: warrant notice, tribute demand or raider protection offer
    } else if (r < 0.86 && (foes.length || rep('pirate') <= -15 || S.wanted > 0)) {
      if (S.wanted > 0 && isLawful(S.system) && rand() < 0.5) {
        const f = localFac() || 'independent', amt = fineAmount();
        addMsg({ from: (FAC[f] ? FAC[f].name : 'Port') + ' Authority', kind: 'enemy', subject: 'Warrant notice', body: 'Your registry carries an open warrant. Settle ' + cr(amt) + ' now and we will lift it a notch. Ignore this and we will not be so polite.', offer: { type: 'warrant', amt }, exp: 5 });
      } else if (foes.length && rand() < 0.6) {
        const q = pick(foes), q0 = Object.keys(S.people).find((k) => S.people[k] === q), amt = Math.min(Math.round(S.credits * 0.08) + 400, 6000);
        addMsg({ from: q.name, kind: 'enemy', subject: 'You owe me', body: '“You have made enemies, Captain. Send ' + cr(amt) + ' and we can forget the whole thing. Or do not, and see what finds you on the docks.”', offer: { type: 'tribute', amt, who: q0 }, exp: 6 });
      } else if (rep('pirate') <= -15) {
        const amt = Math.max(2000, Math.round(S.credits * 0.06));
        addMsg({ from: 'Raider Syndicate', kind: 'enemy', subject: 'Protection offer', body: 'The lanes are dangerous, Captain. For ' + cr(amt) + ' our ships will leave you alone for twelve days. Think of it as insurance.', offer: { type: 'protect', amt }, exp: 6 });
      }
    }
  }

  /**
   * Accept or decline the offer in a message (UI action from the messages panel).
   *
   * Only works on open messages. Handles offer types mission (adds a contract to S.missions, may
   * require docking at the pickup and free hold), loan (lend with 15% interest repaid within 8-16
   * days), fuel (send fuel), tribute (pay an enemy), protect (pay pirates for 12 days of safety,
   * sets S.protect), warrant (pay a fine, lowers S.wanted), petition (crew bonus). Declining usually
   * costs relation, reputation or morale. Sets message state/result, saves and re-renders;
   * shortfalls only toast and leave the offer open.
   * @param id - message id
   * @param how - 'acc' to accept, anything else declines
   */
  function msgAct(id, how) {
    // look up the open offer; done() closes it and refreshes
    const m = (S.msgs || []).find((x) => x.id === +id); if (!m || m.state !== 'open' || !m.offer) return;
    const o = m.offer, acc = how === 'acc', q = o.who && S.people ? S.people[o.who] : null;
    const done = (res, st) => { m.state = st || (acc ? 'accepted' : 'denied'); m.result = res; save(); renderAll(); };
    // job offer
    if (o.type === 'mission') {
      if (!acc) return done('You declined the job.');
      if (S.missions.length >= MAX_MISSIONS) return toast('You can only hold ' + MAX_MISSIONS + ' contracts at once.');
      if (o.m.hold && !(S.docked && o.at && S.system === o.at.sys && S.planet === o.at.planet)) return toast('Dock at ' + (o.at ? o.at.planet + ' (' + o.at.sys + ')' : 'the pickup') + ' to take this job.');
      if (o.m.hold > cargoFree()) return toast('You need ' + o.m.hold + ' t of free hold.');
      const mm = JSON.parse(JSON.stringify(o.m)); mm.id = S.mid++; mm.day0 = S.day; mm.deadline += Math.max(0, S.day - m.day); S.missions.push(mm);
      sfx('accept'); addLog('Accepted by message: ' + mm.title + ' (' + cr(mm.reward) + ').'); return done('Contract accepted: ' + mm.title + '.');
    }
    // loan request from a friend
    if (o.type === 'loan') {
      if (!acc) { if (q) q.rel = clamp(q.rel - 4, -100, 100); return done('You said no.'); }
      if (S.credits < o.amt) return toast('Not enough credits.');
      S.credits -= o.amt; S.loans = S.loans || []; S.loans.push({ name: m.from, amt: Math.round(o.amt * 1.15), day: S.day + rint(8, 16) }); if (q) q.rel = clamp(q.rel + 12, -100, 100);
      sfx('coin'); return done('You wired ' + cr(o.amt) + '. They will repay with interest.');
    }
    if (o.type === 'fuel') {
      if (!acc) { if (q) q.rel = clamp(q.rel - 3, -100, 100); return done('You could not help.'); }
      if (S.fuel < o.amt + jumpFuel()) return toast('You cannot spare that much fuel.');
      S.fuel -= o.amt; if (q) q.rel = clamp(q.rel + 8, -100, 100); sfx('good'); return done('You sent ' + o.amt + ' fuel by drone.');
    }
    // enemy demands payment
    if (o.type === 'tribute') {
      if (!acc) { if (q) q.rel = clamp(q.rel - 15, -100, 100); return done('You refused. Expect trouble at the docks.'); }
      if (S.credits < o.amt) return toast('Not enough credits.');
      S.credits -= o.amt; if (q) q.rel = clamp(q.rel + 10, -100, 100); sfx('deny'); return done('You paid ' + cr(o.amt) + '. They say the matter is closed.');
    }
    if (o.type === 'protect') {
      if (!acc) { repChange('pirate', -4, 'refused protection', true); return done('You refused the protection offer.'); }
      if (S.credits < o.amt) return toast('Not enough credits.');
      S.credits -= o.amt; S.protect = S.day + 12; repChange('pirate', 4, 'paid protection', true); sfx('coin'); return done('Paid. Raiders will leave you alone for twelve days.');
    }
    // authority offers to ease a warrant for a fee
    if (o.type === 'warrant') {
      if (!acc) { const f = localFac(); if (f) repChange(f, -3, 'ignored a warrant', true); return done('You ignored the notice.'); }
      const pay = Math.min(S.credits, o.amt); S.credits -= pay; S.wanted = Math.max(0, S.wanted - 1); sfx('coin'); return done('Paid ' + cr(pay) + '. Your warrant is eased.');
    }
    // crew bonus petition
    if (o.type === 'petition') {
      if (!acc) { S.mor = clamp(morale() - 6, 0, 100); return done('You refused. The mood sours.'); }
      if (S.credits < o.amt) return toast('Not enough credits.');
      S.credits -= o.amt; S.mor = clamp(morale() + 10, 0, 100); S.mBonus = S.day; sfx('good'); return done('Bonus paid. The crew cheer.');
    }
  }

  /**
   * Build the Comms tab: the inbox of messages and their offers.
   * Each message shows sender, kind, day, subject and body. Open messages with an offer get
   * Accept/Grant/Pay/Agree and Decline/Refuse buttons (data-act="msgacc" and "msgdeny", data-id =
   * message id); mission offers also show a feasibility summary. A mission offer with a pickup hold
   * is blocked until the player is docked at the pickup planet. Settled messages show their result
   * text.
   * Side effect: marks every message as read (m.read = true) after rendering.
   * @returns HTML string for the panel
   */
  function msgsHTML() {
    const ms = S.msgs || [];
    let h = '<div class="box"><b>Messages</b> <span class="dim">' + ms.filter((m) => m.state === 'open').length + ' waiting for an answer</span><div class="note">Friends, employers, enemies and your own crew can reach you anywhere. Offers lapse if you wait.</div></div>';
    if (!ms.length) h += '<p class="note">No messages yet. Make friends at bars, earn standing with a faction, or make enemies.</p>';
    ms.forEach((m) => {
      const o = m.offer;
      h += '<div class="msg k-' + m.kind + (m.read ? '' : ' unread') + '"><div class="mhead"><b>' + esc(m.from) + '</b> <span class="mkind">' + MSG_KIND[m.kind] + '</span><span class="dim"> day ' + m.day + '</span></div>' +
        '<div class="msub">' + esc(m.subject) + '</div><div class="mbody">' + esc(m.body) + '</div>';
      if (m.state === 'open' && o) {
        if (o.type === 'mission') h += feasHTML(o.m, o.m.deadline + Math.max(0, S.day - m.day));
        const blocked = o.type === 'mission' && o.m.hold && !(S.docked && o.at && S.system === o.at.sys && S.planet === o.at.planet);
        h += '<div class="actions" style="margin:6px 0 0"><button class="btn go" data-act="msgacc" data-id="' + m.id + '"' + (blocked ? ' title="Dock at the pickup first"' : '') + '>' + (o.type === 'mission' ? 'Accept' : o.type === 'petition' ? 'Grant it' : o.type === 'warrant' || o.type === 'tribute' || o.type === 'protect' ? 'Pay ' + cr(o.amt) : 'Agree') + '</button><button class="btn" data-act="msgdeny" data-id="' + m.id + '">' + (o.type === 'mission' ? 'Decline' : 'Refuse') + '</button>' + (blocked ? '<span class="note">Dock at ' + esc(o.at.planet) + ' (' + esc(o.at.sys) + ') to take this job.</span>' : '') + '<span class="note">expires day ' + m.exp + '</span></div>';
      } else if (m.state !== 'info') h += '<div class="sub ' + (m.state === 'accepted' ? 'good' : 'dim') + '">' + esc(m.result || m.state) + '</div>';
      h += '</div>';
    });
    ms.forEach((m) => { m.read = true; });
    return h;
  }

  /**
   * Validate and normalise the saved message list when loading a save.
   * Drops malformed entries, keeps at most 40, clamps string lengths, and rebuilds each offer (types
   * mission, loan, fuel, tribute, protect, warrant, petition). A mission offer is discarded if its
   * mission or target system is invalid, and an open message left without a valid offer is
   * downgraded to 'info'.
   * @param arr - raw S.msgs value from a save (any)
   * @returns clean array of message objects
   */
  function cleanMsgs(arr) {
    return (Array.isArray(arr) ? arr : []).filter((m) => isObj(m) && typeof m.from === 'string' && typeof m.body === 'string').slice(0, 40).map((m, i) => {
      const o = isObj(m.offer) ? m.offer : null; let offer = null;
      if (o && ['mission', 'loan', 'fuel', 'tribute', 'protect', 'warrant', 'petition'].includes(o.type)) {
        offer = { type: o.type, amt: isNum(o.amt) ? clamp(Math.floor(o.amt), 0, 1e9) : 0, who: typeof o.who === 'string' ? o.who.slice(0, 100) : null };
        if (o.type === 'mission') {
          if (!(isObj(o.m) && typeof o.m.type === 'string' && isObj(o.m.to) && SYS[o.m.to.sys] && isNum(o.m.reward) && isNum(o.m.deadline))) offer = null;
          else { offer.m = o.m; offer.at = isObj(o.at) && SYS[o.at.sys] ? { sys: o.at.sys, planet: String(o.at.planet || '').slice(0, 40) } : null; }
        }
      }
      return { id: isNum(m.id) ? m.id : i + 1, from: m.from.slice(0, 40), kind: MSG_KIND[m.kind] ? m.kind : 'info', subject: String(m.subject || '').slice(0, 80), body: m.body.slice(0, 500), day: isNum(m.day) ? m.day : 0, read: !!m.read,
        state: ['open', 'accepted', 'denied', 'expired', 'info'].includes(m.state) ? (m.state === 'open' && !offer ? 'info' : m.state) : 'info', exp: isNum(m.exp) ? m.exp : 0, result: typeof m.result === 'string' ? m.result.slice(0, 160) : '', offer };
    });
  }

  // ======================================================================
  // 14. INVENTORY: GEAR, ITEMS, DRUGS, MATERIALS, CRAFTING AND CARGO
  // Everything you carry besides ship parts: personal gear, consumables,
  // chemicals, salvage materials, crafting, and the cargo hold.
  // ======================================================================

  // ---------- Item data tables ----------

  /**
   * Crafting/salvage material definitions (C.MATS), keyed by material id. Each has name, desc, w
   * (hold weight per unit), val (base credit value) and optionally contra (illegal). Alias set
   * together with ITEM (C.ITEMS, consumable definitions) and CONV (C.CONVERT, cargo commodity ->
   * materials yielded per ton when scrapped).
   */
  const MAT = C.MATS, ITEM = C.ITEMS, CONV = C.CONVERT;

  /**
   * Lookup table of personal gear definitions by id, built from C.GEAR. Each entry has slot ('side',
   * 'armor' or 'tool'), tier, cost, craft and stat fields such as atk, def, board, hands, med, loot.
   */
  const GEARD = {}; C.GEAR.forEach((g) => { GEARD[g.id] = g; });

  /**
   * Lookup table of chemical (drug) definitions by id, built from C.DRUGS. Fields used: name, desc,
   * base price, law (0 legal, 1 restricted, 2 banned), od (overdose weight), add (addiction gain),
   * dur (buff days), bonus (skill bonuses).
   */
  const DRUG = {}; C.DRUGS.forEach((d) => { DRUG[d.id] = d; });

  /**
   * Render a recipe's material cost as an HTML list like "3 metal, 1 circuits".
   * @param o - map of material id to amount required
   * @param have - when true, entries the player cannot afford (S.mat below the amount) get the 'bad'
   * class
   * @returns HTML string
   */
  const matLine = (o, have) => Object.keys(o).map((k) => '<span class="' + (have && (S.mat[k] || 0) < o[k] ? 'bad' : '') + '">' + o[k] + ' ' + esc(MAT[k].name.toLowerCase()) + '</span>').join(', ');
  /**
   * Return how many units of key k the player holds in inventory table S[m] (e.g. 'mat', 'item',
   * 'drug', 'gearInv'); 0 if absent.
   */
  const invN = (m, k) => (S[m] && S[m][k]) || 0;

  /**
   * Add n (may be negative) of key k to inventory table S[m], creating the table if needed.
   * The count is floored at 0 and the key is deleted when it reaches 0. Does not save or render, and
   * does not check hold capacity.
   * @param m - name of the S table ('mat', 'item', 'drug', 'gearInv')
   * @param k - item id
   * @param n - signed change in units
   */
  function addInv(m, k, n) {
    S[m] = S[m] || {};
    S[m][k] = Math.max(0, (S[m][k] || 0) + n);
    if (S[m][k] <= 0) delete S[m][k];
  }

  /**
   * Compute the hold weight (tons) used by personal inventory.
   * Materials and items use their per-unit weight w; drugs weigh 0.01 each and spare gear 0.05 each.
   * Rounded up to a whole ton (with a tiny epsilon to avoid float overshoot). Returns 0 if there is
   * no game state. Added to cargo and contract tonnage by cargoUsed().
   * @returns tons (integer)
   */
  function invWeight() {
    if (!S) return 0;
    let t = 0;
    Object.keys(S.mat || {}).forEach((k) => { t += MAT[k].w * S.mat[k]; });
    Object.keys(S.item || {}).forEach((k) => { t += ITEM[k].w * S.item[k]; });
    Object.keys(S.drug || {}).forEach((k) => { t += 0.01 * S.drug[k]; });
    Object.keys(S.gearInv || {}).forEach((k) => { t += 0.05 * S.gearInv[k]; });
    return Math.ceil(t - 1e-9);
  }

  // ---------- Personal gear ----------

  /**
   * Return the GEARD definition equipped in slot ('side', 'armor' or 'tool'), or null if empty.
   */
  const gearAt = (slot) => GEARD[(S.gear || {})[slot]] || null;
  /** Attack value of the equipped sidearm (0 if none). Used for brawl strike strength. */
  const gAtk = () => (gearAt('side') || {}).atk || 0;
  /** Defence value of the equipped armour (0 if none). Reduces brawl damage. */
  const gDef = () => (gearAt('armor') || {}).def || 0;
  /**
   * Return the named bonus (e.g. 'med', 'loot', 'craft') from the equipped tool, or 0.
   * @param k - stat field name on the tool definition
   */
  const gTool = (k) => (gearAt('tool') || {})[k] || 0;

  /**
   * Compute the boarding-strength bonus from armed crew.
   * Takes the spare sidearms in S.gearInv, sorts them strongest first and arms as many healthy crew
   * as can be equipped (2 plus 2 per Armoury Locker part, capped by healthy crew count). Each weapon
   * contributes 6% of its attack value.
   * @returns bonus added to boarding strength (number)
   */
  function crewArms() {
    const spare = [];
    Object.keys(S.gearInv || {}).forEach((id) => { if (GEARD[id].slot === 'side') for (let i = 0; i < S.gearInv[id]; i++) spare.push(GEARD[id].atk); });
    spare.sort((a, b) => b - a);
    const n = Math.min(crewHealthy().length, 2 + 2 * partSum('arm'));
    return spare.slice(0, n).reduce((t, a) => t + a * 0.06, 0);
  }

  /**
   * Explain why a gear item cannot be bought here, or return '' if it can.
   * Crafted-only gear is never for sale. Tier 3 gear needs Friendly standing (rep 15) with the local
   * faction unless the system is lawless; tier 2 gear is refused if standing is below -10.
   * @param g - gear definition
   * @returns reason string, or '' when buyable
   */
  function gearLocked(g) {
    if (g.craft) return 'cannot be bought';
    const f = localFac(), r = f ? rep(f) : 0, lawless = !isLawful(S.system);
    if (g.tier === 3 && !lawless && r < 15) return 'needs Friendly standing with ' + (f ? FAC[f].name : 'the locals');
    if (g.tier === 2 && r < -10) return 'locals will not sell to you';
    return '';
  }

  /**
   * Purchase price of gear g in credits: base cost reduced by the player's reputation discount
   * (repMod()).
   */
  const gearPrice = (g) => Math.round(g.cost * (1 - repMod()));
  /**
   * Sell value of gear g in credits: 40% of cost, or for uncosted (crafted) gear a value derived
   * from its atk and def stats.
   */
  const gearValue = (g) => Math.round(g.cost ? g.cost * 0.4 : ((g.atk || 0) * 1200 + (g.def || 0) * 2500) * 0.15);

  /**
   * Buy one gear item at the current port (UI action).
   * Requires being docked. Checks gearLocked, a deterministic per-planet stock roll by tier (tier 1
   * always, tier 2 75%, tier 3 50%), and credits. Equips it if the slot is empty, otherwise puts it
   * in S.gearInv. If the hold would overflow, the purchase is refunded and undone. Saves and
   * re-renders on success.
   * @param id - gear id
   */
  function buyGear(id) {
    const g = GEARD[id]; if (!g || !S.docked || g.craft) return;
    if (gearLocked(g)) { sfx('deny'); return toast('Not for sale to you: ' + gearLocked(g) + '.'); }
    if (hash(S.planet + '|gear|' + id) > (g.tier === 1 ? 1 : g.tier === 2 ? 0.75 : 0.5)) return toast('Not in stock here.');
    const p = gearPrice(g);
    if (p > S.credits) { sfx('deny'); return toast('Not enough credits.'); }
    S.credits -= p; sfx('coin');
    if (!S.gear[g.slot]) S.gear[g.slot] = id; else addInv('gearInv', id, 1);
    if (cargoUsed() > cargoCap()) { S.credits += p; if (S.gear[g.slot] === id && !invN('gearInv', id)) S.gear[g.slot] = null; else addInv('gearInv', id, -1); return toast('Your hold is full.'); }
    save(); renderAll();
  }

  /**
   * Equip a spare gear item from S.gearInv, swapping any item already in that slot back into the
   * spare list. Saves and re-renders.
   * @param id - gear id
   */
  function equipGear(id) {
    const g = GEARD[id]; if (!g || !invN('gearInv', id)) return;
    const old = S.gear[g.slot];
    addInv('gearInv', id, -1); S.gear[g.slot] = id;
    if (old) addInv('gearInv', old, 1);
    sfx('ui'); save(); renderAll();
  }

  /**
   * Move the item in an equipment slot back to spare gear (S.gearInv). Saves and re-renders.
   * @param slot - 'side', 'armor' or 'tool'
   */
  function unequipGear(slot) {
    const id = S.gear[slot]; if (!id) return;
    S.gear[slot] = null; addInv('gearInv', id, 1); sfx('ui'); save(); renderAll();
  }

  /**
   * Sell one spare gear item for gearValue() credits. Requires being docked. Saves and re-renders.
   * @param id - gear id
   */
  function sellGear(id) {
    const g = GEARD[id]; if (!g || !S.docked || !invN('gearInv', id)) return;
    addInv('gearInv', id, -1); S.credits += gearValue(g); sfx('coin'); save(); renderAll();
  }

  /**
   * Build the Gear tab: equipped gear, spare gear, supplies, chemicals, materials and the workshop.
   * Emits data-act values: gunequip (slot), gequip and gsell (id), iuse (id), duse (id), detox,
   * mbreak (com, n), mdis (i), craft (id). Recipes are grouped by category, show material costs,
   * required Engineering and success chance (green >= 75%, amber >= 50%), and the Craft button is
   * disabled when ingredients, skill or workshop access are missing.
   * @returns HTML string
   */
  function gearHTML() {
    let h = S.docked ? portHeader() : '';
    // equipped slots with stats summary
    // equipped
    const sl = [['side', 'Sidearm'], ['armor', 'Armour'], ['tool', 'Tool']];
    h += '<h3 class="sec">Personal gear</h3><div class="box">' + sl.map(([k, lab]) => {
      const g = gearAt(k);
      return '<div class="crewline"><span><b>' + lab + ':</b> ' + (g ? esc(g.name) + ' <span class="dim">' + gearFx(g) + '</span>' : '<span class="dim">empty</span>') + '</span>' + (g ? abtn('sm', 'gunequip', { slot: k }, 'Stow') : '') + '</div>';
    }).join('') + '<div class="note">Brawl strike +' + Math.round(gAtk() * 0.8) + ' · brawl damage −' + Math.round(gDef() * 5) + '% · armed crew add +' + crewArms().toFixed(1) + ' to boarding strength' + (partSum('arm') ? ' (Armoury Locker fitted)' : ' (fit an Armoury Locker for more)') + '.</div></div>';
    const spare = Object.keys(S.gearInv || {});
    if (spare.length) {
      h += '<div class="box"><b>Spare gear</b>' + spare.map((id) => { const g = GEARD[id]; return '<div class="crewline"><span>' + esc(g.name) + ' ×' + S.gearInv[id] + ' <span class="dim">' + gearFx(g) + '</span></span><span>' + abtn('sm go', 'gequip', { id }, 'Equip') + (S.docked ? abtn('sm', 'gsell', { id }, 'Sell ' + cr(gearValue(g))) : '') + '</span></div>'; }).join('') + '</div>';
    }
    // consumable items (only kits/fuel cells/plating are usable outside combat)
    // consumables
    h += '<h3 class="sec">Supplies</h3>';
    const its = Object.keys(S.item || {});
    h += '<div class="box">' + (its.length ? its.map((id) => {
      const it = ITEM[id], usable = ['repairkit', 'medkit', 'fuelcell', 'plating'].includes(id);
      return '<div class="crewline"><span><b>' + esc(it.name) + '</b> ×' + S.item[id] + ' <span class="dim">' + esc(it.desc) + '</span></span>' + (usable ? abtn('sm go', 'iuse', { id }, 'Use') : '') + '</div>';
    }).join('') : '<span class="dim">No kits or gadgets. Craft some below.</span>') + '</div>';
    // chemicals: active buffs, withdrawal, dependence, contraband warning
    // drugs
    h += '<h3 class="sec">Chemicals</h3><div class="box">';
    const hasDrugs = Object.keys(S.drug || {}).length;
    const act = Object.keys(S.buff || {}).filter((k) => S.buff[k] > 0).map((k) => DRUG[k].name + ' (' + S.buff[k] + ')');
    if (act.length) h += '<div class="note" style="margin:0 0 6px;color:#9fe">Active: ' + esc(act.join(', ')) + '</div>';
    if (withdrawing()) h += '<div class="note bad" style="margin:0 0 6px">Withdrawal: all skills −2. Dose again or visit a clinic.</div>';
    const ad = Object.keys(S.addict || {});
    if (ad.length) h += '<div class="note" style="margin:0 0 6px">Dependence: ' + ad.map((k) => esc(DRUG[k].name) + ' ' + Math.round(S.addict[k].lvl) + '%').join(', ') + (S.docked ? ' ' + abtn('sm', 'detox', {}, 'Clinic detox') : '') + '</div>';
    h += hasDrugs ? Object.keys(S.drug).map((id) => { const d = DRUG[id]; return '<div class="crewline"><span><b>' + esc(d.name) + '</b> ×' + S.drug[id] + ' <span class="dim">' + (d.law === 2 ? 'banned' : d.law === 1 ? 'restricted' : 'legal') + ' · ' + esc(d.desc) + '</span></span>' + abtn('sm go', 'duse', { id }, 'Use') + '</div>'; }).join('') : '<span class="dim">None aboard.</span>';
    const cb = contraband();
    if (cb.n) h += '<div class="note bad" style="margin-top:6px">Contraband aboard: ' + cb.n + ' unit(s). Lawful customs may search you' + (partSum('stealth') ? ' (your hidden holds cut the odds).' : '.') + '</div>';
    h += '</div>';
    // materials, cargo scrapping and stored-part dismantling
    // materials
    h += '<h3 class="sec">Materials</h3><div class="box">';
    const mk = Object.keys(S.mat || {});
    h += mk.length ? '<div class="pill-row" style="margin:0 0 8px">' + mk.map((k) => '<span class="pchip" title="' + esc(MAT[k].desc) + '">' + esc(MAT[k].name) + ' ×' + S.mat[k] + '</span>').join('') + '</div>' : '<div class="dim" style="margin-bottom:8px">No materials. Salvage wrecks, derelicts and signals, or break down cargo.</div>';
    const conv = Object.keys(CONV).filter((c) => (S.cargo[c] || 0) > 0);
    if (conv.length) h += '<div class="note" style="margin:0 0 4px"><b>Scrap cargo for materials.</b> The cargo is used up and cannot be sold afterwards.</div>' + conv.map((c) => '<div class="crewline"><span><b>' + esc(c) + '</b> ×' + S.cargo[c] + ' t <span class="dim">→ each ton gives ' + Object.keys(CONV[c]).map((k) => CONV[c][k] + ' ' + MAT[k].name.toLowerCase()).join(', ') + '</span></span><span>' + abtn('sm', 'mbreak', { com: c, n: 1 }, 'Scrap 1 t') + abtn('sm danger', 'mbreak', { com: c, n: 'all' }, 'Scrap all ' + S.cargo[c] + ' t') + '</span></div>').join('');
    if (S.stock.length) h += '<div class="note" style="margin:6px 0 4px"><b>Dismantle stored ship parts</b> into materials (the part is lost):</div>' + S.stock.slice(0, 12).map((id, i) => '<div class="crewline"><span>' + esc(PART[id].name) + '</span>' + abtn('sm danger', 'mdis', { i }, 'Dismantle') + '</div>').join('');
    h += '</div>';
    // workshop recipes grouped by category
    // crafting
    h += '<h3 class="sec">Workshop</h3><div class="box"><div class="note" style="margin:0 0 6px">Engineering ' + skill('engineering') + '. Items marked ⚙ need a workshop ashore.</div>';
    const cats = []; C.RECIPES.forEach((r) => { if (!cats.includes(r.cat)) cats.push(r.cat); });
    cats.forEach((cat) => {
      h += '<div class="note" style="margin:8px 0 2px;color:var(--amber)"><b>' + esc(cat) + '</b></div>';
      C.RECIPES.filter((r) => r.cat === cat).forEach((r) => {
        const lackSk = skill('engineering') < r.eng, ok = canCraft(r) && !lackSk && !(r.dock && !S.docked);
        h += '<div class="crewline"><span>' + esc(r.name) + (r.dock ? ' ⚙' : '') + ' <span class="dim">· ' + matLine(r.in, true) + (r.eng ? ' · <span class="' + (lackSk ? 'bad' : '') + '">Eng ' + r.eng + '</span>' : '') + (lackSk ? '' : ' · <span class="' + (craftChance(r) >= 0.75 ? 'good' : craftChance(r) >= 0.5 ? 'amber' : 'bad') + '">' + Math.round(craftChance(r) * 100) + '%</span>') + '</span></span>' + abtn('sm' + (ok ? ' go' : ''), 'craft', { id: r.id }, 'Craft', !ok) + '</div>';
      });
    });
    h += '</div>';
    // armoury
    return h;
  }

  /**
   * Summarise a gear item's bonuses as a comma-separated text (attack, defence, boarding, damage
   * control, healing, salvage).
   * @returns plain text, '' if none
   */
  function gearFx(g) {
    const b = [];
    if (g.atk) b.push('+' + g.atk + ' attack'); if (g.def) b.push('+' + g.def + ' defence'); if (g.board) b.push('+' + Math.round(g.board * 100) + '% boarding');
    if (g.hands) b.push('+' + Math.round(g.hands * 100) + '% damage control'); if (g.med) b.push('+' + Math.round(g.med * 100) + '% healing'); if (g.loot) b.push('+' + Math.round(g.loot * 100) + '% salvage');
    return b.join(', ');
  }

  // ---------- Items ----------

  /**
   * Use a consumable item (repairkit, medkit, fuelcell, plating, emp).
   * Called from the Gear tab, from battle actions, and by auto-management (ctx 'auto'). Returns
   * false without consuming if the item is unavailable or pointless (full hull/fuel, nobody hurt,
   * EMP outside a pirate battle or enemy already jammed). Grenades are not handled here. Effects:
   * repair kit repairs the worst room and 3% hull; medkit +40 hp (scaled by tool 'med') to every
   * crew; fuel cell +35 fuel; plating +25% hull; EMP zeroes enemy weapons and engines and sets
   * enc.bt.emp = 3. In battle it logs to the battle log and ends the turn via afterAction();
   * otherwise it toasts, saves and renders. In 'auto' mode it is silent except for addLog.
   * @param id - item id
   * @param ctx - 'auto' for automatic use, otherwise a UI call
   * @returns true if the item was consumed
   */
  function useItem(id, ctx) {
    if (!invN('item', id) || !ITEM[id]) return false;
    if (id === 'grenade') return false;
    // EMP is only valid in a live ship battle
    const inBattle = enc && enc.type === 'pirate' && enc.bt && !enc.done;
    if (id === 'emp') {
      if (!inBattle) { toast('EMP charges are for ship battles.'); return false; }
      if (enc.bt.emp > 0) { toast('The enemy is already jammed.'); return false; }
    }
    // apply the item's effect (each branch may bail out with false)
    let msg = '';
    if (id === 'repairkit') {
      const r = worstRoom();
      if (!r && hullFrac() >= 1) { if (ctx !== 'auto') toast('Nothing needs repair.'); return false; }
      if (r) { const st = rs(r.id); if (st.br > 0) patchRoom(r.id); repairRoom(r.id, 45 * hands(r.id)); msg = 'Repair kit used on the ' + RTYPE[r.type].label.toLowerCase() + '.'; }
      S.hull = Math.min(hullMax(), S.hull + hullMax() * 0.03);
    } else if (id === 'medkit') {
      if (!(S.crew || []).some((c) => c.hp < 100)) { if (ctx !== 'auto') toast('Nobody is hurt.'); return false; }
      S.crew.forEach((c) => { c.hp = Math.min(100, c.hp + 40 * (1 + gTool('med'))); });
      msg = 'Medkit used: the crew are patched up.';
    } else if (id === 'fuelcell') {
      if (S.fuel >= fuelCap()) { if (ctx !== 'auto') toast('The tank is full.'); return false; }
      S.fuel = Math.min(fuelCap(), S.fuel + 35); msg = 'Fuel cell burned: +35 fuel.';
    } else if (id === 'plating') {
      if (hullFrac() >= 0.98) { if (ctx !== 'auto') toast('Hull is intact.'); return false; }
      S.hull = Math.min(hullMax(), S.hull + hullMax() * 0.25); msg = 'Hull patch kit applied: +25% hull.';
    } else if (id === 'emp') {
      const E = enc.enemy; E.sys.weapons = 0; E.sys.engines = 0; enc.bt.emp = 3; msg = 'EMP detonates: ' + E.name + ' goes dark.';
    }
    // consume the item, then report: battle log, toast or auto-management log
    addInv('item', id, -1);
    if (inBattle) logB(msg); else if (ctx !== 'auto') toast(msg);
    // feedback and follow-up: auto returns early, battle advances the turn, otherwise save and render
    sfx('clink', { vol: 0.5 });
    if (ctx === 'auto') { addLog('Auto-management: ' + msg); return true; }
    if (inBattle) { syncMeSys(); afterAction(); } else { save(); renderAll(); }
    return true;
  }

  // ---------- Drugs (chemicals): effects, withdrawal, trade ----------

  /**
   * Sum the skill bonus for skill id from all currently active drug buffs (S.buff entries with days
   * left).
   * @param id - skill id
   * @returns total bonus (number)
   */
  const drugBonus = (id) => {
    if (!S || !S.buff) return 0;
    let t = 0; Object.keys(S.buff).forEach((d) => { if (S.buff[d] > 0 && DRUG[d] && DRUG[d].bonus) t += DRUG[d].bonus[id] || 0; });
    return t;
  };

  /**
   * Return true if the player is in withdrawal: some addiction at level 40+ with no dose for a day
   * or more and no active buff for that drug.
   */
  function withdrawing() {
    if (!S || !S.addict) return false;
    return Object.keys(S.addict).some((id) => S.addict[id].lvl >= 40 && S.day - S.addict[id].last >= 1 && !(S.buff[id] > 0));
  }

  /** Skill penalty from withdrawal: 2 while withdrawing(), otherwise 0. */
  const withdrawPen = () => (withdrawing() ? 2 : 0);

  /**
   * Take one dose of a chemical (Gear tab 'duse').
   * 'numb' just heals every crew member by 20. Others roll an overdose with probability od * (0.6,
   * or 2.2 if already buffed) * (1 + addiction/60). An overdose costs a day (S.day, S.ticks), clinic
   * fees of 400-1400 credits, clears the buff and raises addiction by 10. Otherwise the buff lasts
   * d.dur and addiction rises by d.add*100 (max 100). Saves and re-renders.
   * @param id - drug id
   */
  function useDrug(id) {
    const d = DRUG[id]; if (!d || !invN('drug', id)) return;
    addInv('drug', id, -1);
    if (id === 'numb') {
      (S.crew || []).forEach((c) => { c.hp = Math.min(100, c.hp + 20); });
      toast('Numb: the crew feel no pain.');
    } else {
      const A = S.addict[id] = S.addict[id] || { lvl: 0, last: S.day };
      const p = d.od * (S.buff[id] > 0 ? 2.2 : 0.6) * (1 + A.lvl / 60);
      if (rand() < p) {
        const fee = Math.min(S.credits, rint(400, 1400));
        S.credits -= fee; S.day += 1; S.ticks += TICKS_PER_DAY; S.buff[id] = 0; A.lvl = Math.min(100, A.lvl + 10);
        addLog('Overdosed on ' + d.name + ': a day lost and ' + cr(fee) + ' in clinic fees.');
        toast('Overdose! You wake a day later, ' + cr(fee) + ' poorer.'); sfx('deny');
      } else {
        S.buff[id] = d.dur; A.lvl = Math.min(100, A.lvl + d.add * 100); A.last = S.day;
        toast(d.name + ' hits. ' + d.desc.split('.')[1].trim() + '.'); sfx('ui');
      }
    }
    save(); renderAll();
  }

  /**
   * Pay the clinic to clear all addictions (Gear tab 'detox'). Costs 400 + 25 per addiction percent
   * of the worst addiction, takes one day (also paying crew wages for it). Saves and re-renders.
   */
  function detox() {
    const lv = Math.max(0, ...Object.keys(S.addict || {}).map((k) => S.addict[k].lvl));
    if (lv <= 0) return toast('You are clean.');
    const c = 400 + Math.round(lv * 25);
    if (c > S.credits) { sfx('deny'); return toast('The clinic wants ' + cr(c) + '.'); }
    S.credits -= c; S.addict = {}; S.day += 1; S.ticks += TICKS_PER_DAY; payWages(1);
    addLog('Clinic detox for ' + cr(c) + '.'); toast('You are clean. A day passes.'); save(); renderAll();
  }

  /**
   * True if a black market is open at the current port: always in lawless systems, and about 35% of
   * lawful ports (deterministic per planet).
   */
  const blackMarket = () => !isLawful(S.system) || hash(S.planet + '|bm') < 0.35;

  /**
   * Base price of a drug in the current system, varying by +-20% on a deterministic roll that
   * changes every 6 days.
   * @param id - drug id
   */
  const drugBase = (id) => DRUG[id].base * (0.8 + 0.4 * hash(S.system + '|' + id + '|' + Math.floor(S.day / 6)));

  /**
   * Current market 'heat' for a trade key: units dealt there, decayed by 15% per day.
   * Heat pushes prices: buying raises the price, selling lowers it. Stored in S.dheat[key] = { n,
   * day }.
   * @param key - heat key (see dkey, or 'm|system|material')
   */
  const heatN = (key) => { const h = S.dheat && S.dheat[key]; return h ? h.n * Math.pow(0.85, Math.max(0, S.day - h.day)) : 0; };

  /**
   * Add n units of heat to key (after decaying existing heat) and prune entries that are negligible
   * (< 0.3) or older than 40 days.
   */
  const heatAdd = (key, n) => { S.dheat = S.dheat || {}; S.dheat[key] = { n: heatN(key) + n, day: S.day }; Object.keys(S.dheat).forEach((k) => { if (S.dheat[k].n < 0.3 || S.day - S.dheat[k].day > 40) delete S.dheat[k]; }); };
  /**
   * Price change per unit of drug heat (1.2%). MHEAT (1%) is the same for material purchases.
   * Raising either makes repeated dealing hit prices harder.
   */
  const DHEAT = 0.012, MHEAT = 0.01;
  /**
   * Build the heat key for a drug in the current system. d is 'b' for buying or 's' for selling, so
   * the two sides have separate heat.
   */
  const dkey = (d, id) => d + '|' + S.system + '|' + id;
  /**
   * Unheated buy price of a drug here: lawful ports mark up 25%, lawless ports discount 15%, more
   * for illegal drugs, reduced by Trading skill.
   */
  const drugBuy0 = (id) => drugBase(id) * (isLawful(S.system) ? 1.25 : 0.85) * (1 + 0.1 * DRUG[id].law) * (1 - 0.006 * skill('trading'));
  /**
   * Unheated sell price of a drug here: illegal drugs sell for 1.7x base in lawful space, otherwise
   * 0.95x; improved by Trading skill.
   */
  const drugSell0 = (id) => drugBase(id) * (isLawful(S.system) ? (DRUG[id].law ? 1.7 : 0.95) : 0.95) * (1 + 0.006 * skill('trading'));
  /** Current single-unit buy price (credits), including heat. */
  const drugBuy = (id) => Math.round(drugBuy0(id) * (1 + DHEAT * heatN(dkey('b', id))));
  /**
   * Current single-unit sell price (credits), including heat, never below 30% of the unheated price.
   */
  const drugSell = (id) => Math.round(drugSell0(id) * Math.max(0.3, 1 - DHEAT * heatN(dkey('s', id))));
  /**
   * Total cost in credits of buying n units, with the price rising per unit as heat builds.
   * @param n - quantity
   */
  const drugBuyTotal = (id, n) => { const h = heatN(dkey('b', id)), p = drugBuy0(id); let t = 0; for (let i = 0; i < n; i++) t += Math.round(p * (1 + DHEAT * (h + i))); return t; };
  /**
   * Total credits received for selling n units, with price falling per unit (floor 30%).
   * @param n - quantity
   */
  const drugSellTotal = (id, n) => { const h = heatN(dkey('s', id)), p = drugSell0(id); let t = 0; for (let i = 0; i < n; i++) t += Math.round(p * Math.max(0.3, 1 - DHEAT * (h + i))); return t; };

  /**
   * Roll for a police sting when dealing drugs in lawful space.
   * Chance is 7% per law level (less with Luck). On a hit: fine of 1500 per law level (capped by
   * credits), +1 wanted level for banned (law 2) goods, a faction rep loss, toast, log and alarm.
   * @param law - drug law level (0 never triggers)
   * @returns true if a sting occurred
   */
  function sting(law, amt) {
    if (!isLawful(S.system) || !law) return false;
    if (rand() > 0.07 * law * (1 - 0.03 * skill('luck'))) return false;
    const fine = Math.min(S.credits, 1500 * law); S.credits -= fine; S.wanted = Math.min(3, S.wanted + (law > 1 ? 1 : 0));
    const f = localFac(); if (f) repChange(f, -5 * law, 'drug sting');
    toast('It was a sting! ' + cr(fine) + ' fine' + (law > 1 ? ' and you are wanted.' : '.')); addLog('Caught in a drug sting at ' + S.planet + ': ' + cr(fine) + '.'); sfx('alarm', { vol: 0.5 });
    return true;
  }

  /**
   * Buy drugs at a black market (UI action).
   * Reduces n to what credits and hold space allow, charges drugBuyTotal, adds heat, then may
   * trigger a sting which confiscates all of that drug. Refunds if the hold ends up overfull. Saves
   * and re-renders.
   * @param id - drug id
   * @param n - quantity requested
   */
  function buyDrug(id, n) {
    const d = DRUG[id]; if (!d || !S.docked || !blackMarket()) return;
    n = Math.min(n, Math.floor(S.credits / Math.max(1, drugBuy(id))));
    while (n > 0 && drugBuyTotal(id, n) > S.credits) n--;
    while (n > 0 && invWeight() + 0.01 * n > cargoFree() + invWeight()) n--;
    if (n <= 0) { sfx('deny'); return toast('Not enough credits or room.'); }
    const cost = drugBuyTotal(id, n);
    S.credits -= cost; addInv('drug', id, n); sfx('coin');
    if (cargoUsed() > cargoCap()) { addInv('drug', id, -n); S.credits += cost; return toast('Your hold is full.'); }
    heatAdd(dkey('b', id), n);
    if (sting(d.law)) { addInv('drug', id, -invN('drug', id)); }
    save(); renderAll();
  }

  /**
   * Sell drugs at a black market (UI action).
   * Pays drugSellTotal, adds sell heat, books profit and trade XP, costs reputation for illegal
   * sales in lawful space, and may trigger a sting. Saves and re-renders.
   * @param id - drug id
   * @param n - quantity or 'all'
   */
  function sellDrug(id, n) {
    const d = DRUG[id]; if (!d || !S.docked || !blackMarket()) return;
    n = Math.min(n === 'all' ? 9999 : n, invN('drug', id)); if (n <= 0) return;
    const total = drugSellTotal(id, n); S.credits += total; addInv('drug', id, -n); sfx('coin'); heatAdd(dkey('s', id), n);
    S.stats.profit += Math.max(0, total - drugBase(id) * n * 0.6);
    gainXp(total / 2500, 'trade');
    if (isLawful(S.system) && d.law) { const f = localFac(); if (f) repChange(f, -1.5 * d.law, '', true); }
    sting(d.law);
    save(); renderAll();
  }

  /**
   * Count illegal goods aboard.
   * law2 = banned drugs + enslaved crew + underworld units (uwUnits); law1 = restricted drugs; forb
   * = 'forbidden' materials.
   * @returns { law2, law1, sl (slaves), uw (underworld units), forb, n (total contraband units) }
   */
  const contraband = () => {
    let law2 = 0, law1 = 0;
    Object.keys(S.drug || {}).forEach((id) => { if (DRUG[id].law === 2) law2 += S.drug[id]; else if (DRUG[id].law === 1) law1 += S.drug[id]; });
    const sl = (S.crew || []).filter((c) => c.slave).length; law2 += sl;
    const uw = uwUnits(); law2 += uw;
    return { law2, law1, sl, uw, forb: invN('mat', 'forbidden'), n: law2 + law1 + invN('mat', 'forbidden') };
  };

  /**
   * Maybe start a customs inspection encounter on arrival in lawful space.
   * Skips if already in an encounter, the system is lawless, or no contraband is aboard. Chance
   * rises with sector depth (0.1-0.5), reduced by stealth parts, Luck and high faction standing, and
   * adjusted by underworld heat and protection. Starts a 'customs' encounter and plays an alarm.
   * @param force - skip the random roll
   * @returns true if an inspection began
   */
  function customsCheck(force) {
    if (enc || !isLawful(S.system)) return false;
    const cb = contraband(); if (!cb.n) return false;
    const f = localFac();
    let p = clamp(0.16 + 0.04 * sectorDepth(S.system), 0.1, 0.5) * (1 - clamp(partSum('stealth'), 0, 0.8)) * (1 - 0.02 * skill('luck')) * (f && rep(f) >= 30 ? 0.6 : 1) * (cb.uw ? (1 + 0.1 * uwHeat()) * uwProtect() : 1);
    if (!force && rand() > p) return false;
    const units = cb.n;
    startEncounter({ type: 'customs', cb, units, done: false, result: '', title: 'Customs inspection' });
    sfx('alarm', { vol: 0.5 });
    return true;
  }

  /**
   * Build the customs inspection modal. Before resolution it offers a bribe (data-act cux,
   * how=bribe) or submit (how=submit); afterwards it shows the result and a Continue button
   * (data-act encclose).
   */
  function customsHTML() {
    const e = enc;
    let h = '<h2>Customs inspection</h2><p>' + esc(FAC[localFac()].name) + ' customs officers wave your ship into a scan bay. “Routine, Captain. Open your holds.”</p>' +
      '<div class="box">Your hold contains <b>' + e.units + '</b> unit(s) of banned or restricted goods.</div>';
    if (!e.done) {
      h += '<div class="actions">' + abtn('amberbtn', 'cux', { how: 'bribe' }, 'Bribe them (' + cr(Math.min(S.credits, 300 + e.units * 220)) + ')') +
        abtn('danger', 'cux', { how: 'submit' }, 'Submit to the search') + '</div>';
    } else h += '<p>' + esc(e.result) + '</p><div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    return h;
  }

  /**
   * Resolve a customs inspection (UI action cux).
   * Bribe: pays 300 + 220 per unit; success chance 40% plus Diplomacy, outlaw path and standing
   * bonuses (15-90%). On failure, or when submitting, all banned drugs, forbidden materials,
   * underworld goods and slaves are seized and a fine is charged, faction rep drops (more for law-2
   * goods) and wanted rises by 1 if serious contraband was found. Marks the encounter done, saves
   * and re-renders.
   * @param how - 'bribe' or 'submit'
   */
  function customsAct(how) {
    const e = enc; if (!e || e.type !== 'customs' || e.done) return;
    const f = localFac(), cb = contraband();
    const seize = (fine) => {
      Object.keys(S.drug).forEach((id) => { if (DRUG[id].law > 0) delete S.drug[id]; });
      delete S.mat.forbidden;
      if (cb.uw) uwSeize();
      if (cb.sl) { S.crew = S.crew.filter((c) => !c.slave); toast('The prisoners below decks are freed.'); }
      const pay = Math.min(S.credits, fine); S.credits -= pay;
      repChange(f, -(cb.law2 + cb.forb > 0 ? 9 : 4), 'contraband', true);
      if (cb.law2 + cb.forb > 0) S.wanted = Math.min(3, S.wanted + 1);
      return pay;
    };
    if (how === 'bribe') {
      const cost = Math.min(S.credits, 300 + e.units * 220);
      const chance = clamp(0.4 + 0.05 * skill('diplomacy') + (isPath('outlaw') ? 0.12 : 0) + (rep(f) >= 20 ? 0.12 : 0), 0.15, 0.9);
      S.credits -= cost;
      if (rand() < chance) { e.result = 'The officer pockets ' + cr(cost) + ' and recalls the scanner crew. “Nothing here. Move along.”'; addLog('Bribed customs for ' + cr(cost) + '.'); }
      else { const pay = seize(1200 + e.units * 350); e.result = 'The bribe is refused — and recorded. Everything banned is seized and you pay another ' + cr(pay) + ' in fines.'; addLog('Bribery failed at customs; contraband seized.'); }
    } else {
      const pay = seize(500 + e.units * 200);
      e.result = 'The search is thorough. All banned goods are seized and you are fined ' + cr(pay) + '.'; addLog('Customs seized contraband at ' + S.planet + '; fined ' + cr(pay) + '.');
    }
    e.done = true; sfx('deny'); save(); renderModal(); renderStats();
  }

  // ---------- Materials: salvage, break-down, scrap dealer ----------

  /**
   * Roll a random materials haul for a salvage source and add it to S.mat.
   * The table depends on kind: 'wreck', 'derelict', 'anomaly', 'strip' (full ship strip) or
   * 'asteroid'. Amounts scale with mult, the Luck skill and the salvage-rig tool bonus; rare
   * 'forbidden' and 'relic' drops are chance-based.
   * @param kind - source type
   * @param mult - optional yield multiplier (default 1)
   * @returns text like "5 metal, 2 parts", or '' if nothing was found
   */
  function grantMats(kind, mult) {
    const rig = 1 + gTool('loot') + 0.04 * skill('luck');
    const m = (mult || 1) * rig;
    const roll = (a, b) => Math.round(rint(a, b) * m);
    const got = {};
    const add = (k, n) => { if (n > 0) { got[k] = (got[k] || 0) + n; } };
    if (kind === 'wreck') { add('metal', roll(2, 7)); add('parts', roll(0, 3)); add('circuits', roll(0, 2)); if (rand() < 0.1 + 0.01 * skill('luck')) add('forbidden', 1); }
    else if (kind === 'derelict') { add('metal', roll(4, 10)); add('parts', roll(1, 5)); add('circuits', roll(1, 4)); add('plastic', roll(0, 4)); if (rand() < 0.2) add('forbidden', 1); if (rand() < 0.05 + 0.01 * skill('luck')) add('relic', 1); }
    else if (kind === 'anomaly') { add('circuits', roll(1, 3)); if (rand() < 0.5) add('relic', 1); if (rand() < 0.3) add('forbidden', roll(1, 2)); }
    else if (kind === 'strip') { add('metal', roll(5, 14)); add('parts', roll(2, 6)); add('circuits', roll(1, 5)); add('plastic', roll(2, 7)); if (rand() < 0.25) add('forbidden', 1); if (rand() < 0.08) add('relic', 1); }
    else if (kind === 'asteroid') { add('metal', roll(1, 3)); }
    const parts = [];
    Object.keys(got).forEach((k) => { addInv('mat', k, got[k]); parts.push(got[k] + ' ' + MAT[k].name.toLowerCase()); });
    return parts.length ? parts.join(', ') : '';
  }

  /**
   * Scrap cargo into materials using the CONV recipes (Gear tab 'mbreak'). Removes the cargo and its
   * paid-cost record, and yields materials per ton boosted 3% per Engineering level. Saves and
   * re-renders.
   * @param com - commodity name
   * @param n - tons or 'all'
   */
  function breakDown(com, n) {
    const rec = CONV[com], have = S.cargo[com] || 0; if (!rec || have <= 0) return;
    n = n === 'all' ? have : Math.min(n, have);
    const avg = (S.paid[com] || 0) / have;
    S.cargo[com] = have - n; S.paid[com] = Math.max(0, (S.paid[com] || 0) - avg * n);
    if (S.cargo[com] <= 0) { delete S.cargo[com]; delete S.paid[com]; }
    Object.keys(rec).forEach((k) => addInv('mat', k, Math.round(rec[k] * n * (1 + 0.03 * skill('engineering')))));
    sfx('clink'); toast('Broke down ' + n + ' t of ' + com + '.'); save(); renderAll();
  }

  /**
   * Dismantle a stored ship part into materials (Gear tab 'mdis'). Yield scales with part tier;
   * crafted or tier 4+ parts also give a relic. The part is lost. Saves and re-renders.
   * @param idx - index into S.stock
   */
  function dismantlePart(idx) {
    const id = S.stock[idx], p = PART[id]; if (!p) return;
    S.stock.splice(idx, 1);
    const t = p.tier || 1;
    addInv('mat', 'metal', 3 * t); addInv('mat', 'parts', 1 + t); if (t >= 2) addInv('mat', 'circuits', t - 1);
    if (p.craft || t >= 4) addInv('mat', 'relic', 1);
    sfx('clink'); toast('Dismantled ' + p.name + '.'); save(); renderAll();
  }

  /** Unheated price to buy a material from a dealer: value x3 (x4 for contraband and relics). */
  const matBuy0 = (k) => MAT[k].val * (MAT[k].contra || k === 'relic' ? 4 : 3);
  /** Current single-unit dealer price for material k, including heat. */
  const matBuy = (k) => Math.round(matBuy0(k) * (1 + MHEAT * heatN('m|' + S.system + '|' + k)));
  /** Total cost of buying n units of material k with per-unit heat escalation. */
  const matBuyTotal = (k, n) => { const h = heatN('m|' + S.system + '|' + k), p = matBuy0(k); let t = 0; for (let i = 0; i < n; i++) t += Math.round(p * (1 + MHEAT * (h + i))); return t; };
  /**
   * Credits received per unit when selling material k: half its value, improved by Trading skill.
   */
  const matSell = (k) => Math.round(MAT[k].val * 0.5 * (1 + 0.006 * skill('trading')));

  /**
   * Buy materials from the dealer (UI action). Forbidden and relic items are not sold in lawful
   * space. Refunds if the hold overflows; adds heat. Saves and re-renders.
   * @param k - material id
   * @param n - quantity
   */
  function buyMat(k, n) {
    if (!S.docked || !MAT[k]) return;
    if ((k === 'forbidden' || k === 'relic') && isLawful(S.system)) return toast('Nobody here deals in that.');
    const c = matBuyTotal(k, n); if (c > S.credits) { sfx('deny'); return toast('Not enough credits.'); }
    S.credits -= c; addInv('mat', k, n);
    if (cargoUsed() > cargoCap()) { S.credits += c; addInv('mat', k, -n); return toast('Your hold is full.'); }
    heatAdd('m|' + S.system + '|' + k, n);
    sfx('coin'); save(); renderAll();
  }

  /**
   * Sell all cargo the current system trades in via sell(); skips commodities this market does not
   * buy. Toasts the total.
   */
  function sellAllCargo() {
    if (!S.docked) return;
    let tot = 0, n = 0;
    COM_NAMES.forEach((c) => { if (S.cargo[c] && SYS[S.system].trade[c]) { tot += sellValue(c, S.cargo[c]); n++; sell(c, 'all'); } });
    if (n) toast('Sold all cargo for ' + fmt(tot) + ' cr.');
  }

  /**
   * Sell everything of one kind to the dealer (UI action).
   * @param kind - 'mat' (all materials except forbidden in lawful space) or 'drug' (all drugs, only
   * at a black market)
   */
  function sellAllDealer(kind) {
    if (!S.docked) return;
    let tot = 0;
    if (kind === 'mat') Object.keys(S.mat || {}).forEach((k) => { if (k === 'forbidden' && isLawful(S.system)) return; tot += matSell(k) * S.mat[k]; S.credits += matSell(k) * S.mat[k]; addInv('mat', k, -S.mat[k]); });
    else if (kind === 'drug' && blackMarket()) Object.keys(S.drug || {}).forEach((k) => { const n = invN('drug', k); if (n > 0) { tot += drugSellTotal(k, n); sellDrug(k, 'all'); } });
    if (tot) { sfx('coin'); toast('Sold for ' + fmt(tot) + ' cr.'); } else toast('Nothing to sell here.');
    save(); renderAll();
  }

  /**
   * Sell materials to the dealer. Forbidden materials are refused in lawful space. Saves and
   * re-renders.
   * @param k - material id
   * @param n - quantity or 'all'
   */
  function sellMat(k, n) {
    if (!S.docked || !MAT[k]) return;
    n = Math.min(n === 'all' ? 9999 : n, invN('mat', k)); if (n <= 0) return;
    if (k === 'forbidden' && isLawful(S.system)) return toast('Nobody here will touch that.');
    S.credits += matSell(k) * n; addInv('mat', k, -n); sfx('coin'); save(); renderAll();
  }

  // ---------- Crafting odds ----------

  /**
   * Crafting success bonus from practice: +4% per 5 successful crafts of recipe rid, capped at +16%.
   * @param rid - recipe id
   */
  const craftMastery = (rid) => Math.min(0.16, 0.04 * Math.floor((((S.craftN || {})[rid]) || 0) / 5));

  /**
   * Success probability (0.12-0.97) of crafting recipe r: base 50%, +30% for no-skill recipes, +8%
   * per Engineering level above the requirement, plus Luck, mastery and tool bonuses.
   */
  function craftChance(r) {
    const eng = skill('engineering');
    return clamp(0.5 + (r.eng === 0 ? 0.3 : 0) + 0.08 * (eng - r.eng) + 0.018 * skill('luck') + craftMastery(r.id) + gTool('craft'), 0.12, 0.97);
  }

  /**
   * Resolve a failed craft: returns the message to show.
   * A disaster (chance rises with recipe skill, falls with Engineering and Luck) injures crew via
   * hurtAway and ruins all materials. Otherwise half the materials are refunded. The ingredients
   * were already deducted by craft().
   * @param r - recipe
   * @param ctx - unused here
   * @returns outcome text
   */
  function craftFail(r, ctx) {
    const eng = skill('engineering');
    const disaster = rand() < clamp(0.12 + 0.03 * r.eng - 0.012 * eng - 0.006 * skill('luck'), 0.03, 0.5);
    if (disaster) {
      let msg = r.cat === 'Chemistry' ? 'The batch goes toxic and fumes fill the workshop. ' : 'The cutter slips and the whole assembly comes apart. ';
      msg += hurtAway(6 + r.eng * 2) + ' Every material is ruined.';
      return msg;
    }
    Object.keys(r.in).forEach((k) => addInv('mat', k, Math.floor(r.in[k] / 2)));
    return 'It does not come together. Half the materials are salvaged.';
  }

  // ---------- Crafting ----------

  /** True if the player holds the materials for recipe r (does not check skill or workshop). */
  const canCraft = (r) => Object.keys(r.in).every((k) => invN('mat', k) >= r.in[k]);

  /**
   * Attempt to craft a recipe (Gear tab 'craft', or auto-management).
   * Fails early (returns false) on missing skill, workshop (r.dock needs docking), or materials. In
   * 'auto' mode it only crafts when success chance is at least 75%. Ingredients are consumed, then a
   * roll vs craftChance decides success. Success gives XP, increments S.craftN and delivers the
   * output (item, drug, gear or ship part); a crit can double item/drug yield or return half the
   * materials. Crafting underway (not docked, no encounter) also advances time by one tick.
   * @param rid - recipe id
   * @param ctx - 'auto' for silent automatic crafting
   * @returns true if the attempt was made in auto mode or succeeded
   */
  function craft(rid, ctx) {
    const r = C.RECIPES.find((x) => x.id === rid); if (!r) return false;
    if (skill('engineering') < r.eng) { if (ctx !== 'auto') toast('Needs Engineering ' + r.eng + '.'); return false; }
    if (r.dock && !S.docked) { if (ctx !== 'auto') toast('That needs a proper workshop: land first.'); return false; }
    if (!canCraft(r)) { if (ctx !== 'auto') toast('Missing materials.'); return false; }
    // roll for success; failures use craftFail and still give some XP
    const ch = craftChance(r);
    if (ctx === 'auto' && ch < 0.75) return false;
    Object.keys(r.in).forEach((k) => addInv('mat', k, -r.in[k]));
    const o = r.out;
    if (rand() >= ch) {
      const msg = craftFail(r, ctx);
      gainXp(2 + r.eng, 'crafting'); addLog('Crafting failed (' + r.name + '). ' + msg);
      if (ctx === 'auto') return true;
      sfx('deny'); toast(msg);
      if (!S.docked && !enc) { save(); advance(1); }
      save(); renderAll(); return false;
    }
    // success: record mastery progress and roll for a critical result
    S.craftN = S.craftN || {}; S.craftN[rid] = Math.min(9999, (S.craftN[rid] || 0) + 1);
    const crit = rand() < clamp(0.04 + 0.012 * skill('luck') + 0.008 * Math.max(0, skill('engineering') - r.eng), 0.04, 0.22);
    let bonus = '';
    if (crit) {
      if (o.kind === 'item' || o.kind === 'drug') { o.n && (bonus = ' A flawless run: extra yield!'); }
      else { Object.keys(r.in).forEach((k) => addInv('mat', k, Math.floor(r.in[k] / 2))); bonus = ' Masterful work: half the materials recovered!'; }
    }
    // deliver the output by kind
    const mult = crit && (o.kind === 'item' || o.kind === 'drug') ? 2 : 1;
    if (o.kind === 'item') addInv('item', o.id, o.n * mult);
    else if (o.kind === 'drug') addInv('drug', o.id, o.n * mult);
    else if (o.kind === 'gear') { const g = GEARD[o.id]; if (!S.gear[g.slot]) S.gear[g.slot] = o.id; else addInv('gearInv', o.id, o.n); }
    else if (o.kind === 'part') { if (S.stock.length < 80) S.stock.push(o.id); }
    // XP, then report; time advances when crafting in flight
    gainXp(4 + r.eng * 3, 'crafting');
    if (ctx === 'auto') { addLog('Auto-management crafted: ' + r.name + '.'); return true; }
    sfx('good'); toast('Crafted: ' + r.name + '.' + bonus); addLog('Crafted ' + r.name + '.' + bonus);
    if (!S.docked && !enc) { save(); advance(1); }
    save(); renderAll();
    return true;
  }

  // ---------- Cargo hold: jettison and transfers ----------

  /**
   * Throw cargo or inventory overboard (hold 'jettison' buttons); works anywhere and the goods are
   * lost. Cargo also reduces the recorded purchase cost proportionally. Saves, logs and re-renders.
   * @param kind - 'cargo', 'drug', 'mat', 'item' or 'gearInv'
   * @param key - commodity or item id
   * @param n - count or 'all'
   */
  function jettison(kind, key, n) {
    const tbl = kind === 'cargo' ? S.cargo : S[kind];
    const have = tbl ? (tbl[key] || 0) : 0;
    if (n === 'all') n = have;
    n = Math.min(Math.floor(n), have);
    if (n <= 0) return;
    let nm = key;
    if (kind === 'cargo') { const avg = (S.paid[key] || 0) / have; S.paid[key] = Math.max(0, (S.paid[key] || 0) - avg * n); tbl[key] = have - n; if (tbl[key] <= 0) { delete tbl[key]; delete S.paid[key]; } }
    else { nm = kind === 'item' ? ITEM[key].name : kind === 'drug' ? DRUG[key].name : kind === 'mat' ? MAT[key].name : (GEARD[key] || { name: key }).name; addInv(kind, key, -n); }
    sfx('deny'); toast('Jettisoned ' + n + (kind === 'cargo' ? ' t ' : '× ') + nm + '.'); addLog('Jettisoned ' + n + (kind === 'cargo' ? ' t ' : '× ') + nm + '.');
    save(); renderAll(); if (enc) renderModal();
  }

  /**
   * Build the rows of the cargo hold list (cargo, drugs, materials, items), each with Jettison 1 /
   * All buttons (data-act jettison with kind, key, n). Returns '' if empty.
   */
  function holdRowsHTML() {
    let h = '';
    const jb = (kind, key, have) => abtn('sm', 'jettison', { kind, key, n: 1 }, 'Jettison 1') + (have > 1 ? abtn('sm danger', 'jettison', { kind, key, n: 'all' }, 'All ' + have) : '');
    Object.keys(S.cargo).forEach((c) => { const t = S.cargo[c]; h += '<div class="crewline"><span><b>' + esc(c) + '</b> ×' + t + ' t <span class="dim">paid ' + cr(Math.round((S.paid[c] || 0) / Math.max(1, t))) + '/t</span></span><span>' + jb('cargo', c, t) + '</span></div>'; });
    Object.keys(S.drug || {}).forEach((k) => { const d = DRUG[k]; h += '<div class="crewline"><span><b>' + esc(d.name) + '</b> ×' + S.drug[k] + ' <span class="dim">' + (d.law === 2 ? 'banned' : d.law === 1 ? 'restricted' : 'legal') + '</span></span><span>' + jb('drug', k, S.drug[k]) + '</span></div>'; });
    Object.keys(S.mat || {}).forEach((k) => { h += '<div class="crewline"><span><b>' + esc(MAT[k].name) + '</b> ×' + S.mat[k] + (MAT[k].contra ? ' <span class="bad">illegal</span>' : '') + '</span><span>' + jb('mat', k, S.mat[k]) + '</span></div>'; });
    Object.keys(S.item || {}).forEach((k) => { h += '<div class="crewline"><span><b>' + esc(ITEM[k].name) + '</b> ×' + S.item[k] + '</span><span>' + jb('item', k, S.item[k]) + '</span></div>'; });
    return h;
  }

  /**
   * Build the Cargo hold box: usage, rows, contract-reserved tonnage and contraband warnings.
   */
  function holdHTML() {
    const cb = contraband();
    let h = '<h3 class="sec">Cargo hold <span class="dim">· ' + Math.round(cargoUsed()) + ' / ' + cargoCap() + ' t used</span></h3><div class="box">';
    const rows = holdRowsHTML();
    h += rows || '<span class="dim">The hold is empty.</span>';
    if (missionHold()) h += '<div class="note">' + missionHold() + ' t is reserved for contract cargo and passengers. Abandon the contract to free it.</div>';
    if (cb.n) h += '<div class="note bad">Contraband aboard: ' + cb.n + ' unit(s). Lawful space may search you. Jettison it before you land if you want to be safe.</div>';
    h += '<div class="note">Jettisoned goods are lost for good. Selling needs a market; jettisoning works anywhere.</div></div>';
    return h;
  }

  /** Cargo capacity (tons) of the named ship class. */
  const holdOf = (name) => SHIPS[name].cargo;
  /** Tons of cargo currently stowed in a captured prize ship pz. */
  const prizeHoldUsed = (pz) => pz.cargo.reduce((t, c) => t + c.tons, 0);

  /**
   * Move cargo tons from the player's hold into a captured prize ship, limited by free room and
   * carrying over the recorded purchase cost. Toasts; the caller saves/renders.
   * @param pz - prize object
   * @param com - commodity
   * @param n - tons or 'all'
   */
  function prizeStow(pz, com, n) {
    const have = S.cargo[com] || 0, room = Math.floor(holdOf(pz.ship) - prizeHoldUsed(pz));
    n = n === 'all' ? have : n; n = Math.min(n, have, room);
    if (n <= 0) return toast('No room in the ' + pz.ship + '’s hold.');
    const avg = (S.paid[com] || 0) / have; S.paid[com] = Math.max(0, (S.paid[com] || 0) - avg * n); S.cargo[com] = have - n; if (S.cargo[com] <= 0) { delete S.cargo[com]; delete S.paid[com]; }
    const c = pz.cargo.find((x) => x.com === com); if (c) { c.tons += n; c.paid = (c.paid || 0) + avg * n; } else pz.cargo.push({ com, tons: n, paid: avg * n });
    toast('Moved ' + n + ' t ' + com + ' to the ' + pz.ship + '.'); sfx('clink');
  }

  /**
   * Compute how many tons the player's cargo would exceed capacity by if they swapped into prize
   * ship pz, assuming all installed and stored parts are refit into it.
   * @returns tons over capacity (0 if it fits)
   */
  function prizeSwapShortfall(pz) {
    const hyp = { ship: pz.ship, slots: makeSlots(pz.ship), cap: S.cap };
    installedIds(S).concat(S.stock).forEach((id) => { const arr = hyp.slots[PART[id].slot], at = arr.indexOf(null); if (at >= 0) arr[at] = id; });
    const cap = SHIPS[pz.ship].cargo + partSum('cargo', hyp);
    return Math.max(0, Math.ceil(cargoUsed() + prizeHoldUsed(pz) - cap));
  }

  // ======================================================================
  // 15. USER INTERFACE: PANELS AND DIALOGS
  // HTML builders and renderers for the side panel, header, selection card, action
  // bar, modals, menus and the new-game intro.
  // ======================================================================

  // ---------- Header stats ----------

  /**
   * Rebuild the header stats chips (credits, day, fuel with jump count, hold, hull, ship, rank,
   * tracker, wanted stars) into #stats.
   */
  function renderStats() {
    const fuelPct = Math.round(S.fuel / Math.max(1, fuelCap()) * 100);
    const hullPct = Math.round(hullFrac() * 100);
    const lowFuel = S.fuel < jumpFuel();
    $('#stats').innerHTML =
      chip('Credits', '<span class="amber cr">' + fmt(S.credits) + '</span>') +
      chip('Day', S.day) +
      chip('Fuel', fmt(S.fuel) + '/' + fmt(fuelCap()) + ' <span class="dim">(' + Math.floor(S.fuel / jumpFuel()) + ' jumps)</span>',
        '<div class="bar"><i data-k="fuel" class="' + (lowFuel ? 'low' : '') + '" style="width:' + fuelPct + '%"></i></div>') +
      chip('Hold', cargoUsed() + '/' + cargoCap() + ' t') +
      chip('Hull', hullPct + '%', '<div class="bar"><i data-k="hull" class="hull ' + (hullPct < 35 ? 'low' : '') + '" style="width:' + hullPct + '%"></i></div>') +
      chip('Ship', esc(S.ship)) +
      chip('Rank', rank()) + trackerChip() +
      (S.wanted ? chip('Wanted', '<span class="bad">' + '★'.repeat(S.wanted) + '</span>') : '');
    slideBars($('#stats')); countCredits();
  }

  /**
   * Return HTML for one header stat chip with key k, value v and optional extra HTML (such as a
   * bar).
   */
  function chip(k, v, extra) {
    return '<div class="chip"><span class="k">' + k + '</span><span class="v">' + v + '</span>' + (extra || '') + '</div>';
  }

  // ---------- Selection card ----------

  /**
   * Rebuild the galaxy-view selection card (#sel) for the selected system.
   * Shows faction/front tags, a Jump or Travel button (data-act route, disabled without fuel),
   * Continue/Stop for stored routes, jump count, days and fuel needed, and last-seen or rumored
   * prices coloured against average base prices. Does nothing outside the galaxy view.
   */
  function renderSel() {
    const el = $('#sel');
    if (!el || mainView !== 'galaxy') return;
    const s = SYS[selected];
    const here = selected === S.system;
    const adj = SYS[S.system].links.includes(selected);
    // route calculation: jumps, fuel and days to the selected system
    let path = null;
    if (!here) path = plotRoute(S.system, selected);
    const jumps = path ? path.length : 0;
    const need = jumps * jumpFuel();
    const days = path ? path.reduce((t, n, i) => t + jumpDays(i ? path[i - 1] : S.system, n), 0) : 0;
    const gov = s.gov || 'Unknown';
    const canGo = S.fuel >= jumpFuel() && !enc;
    const fSel = frontAt(selected);
    // header: name, front tag, faction and travel buttons
    let html = '<div class="row"><div><h2 style="display:inline">' + esc(selected) + '</h2> ' + (fSel ? '<span class="pchip on" style="border-color:#ff8a5d;color:#ff8a5d">' + (fSel.kind === 'war' ? '⚔ war front' : '☠ pirate front') + ' · ' + Math.round(fSel.ctl) + '% ' + esc(FAC[fSel.a].name) + '</span> ' : '') +
      '<span class="meta" style="color:' + (govColor(gov) || '#9aa') + '">● ' + esc(sysFaction(selected) ? FAC[sysFaction(selected)].name : gov) + '</span></div><div class="pill-row" style="margin:0">';
    if (here) html += '<span class="pchip on">you are here</span>';
    else if (!path) html += '<span class="pchip">no known route</span>';
    else {
      if (adj) html += '<button class="btn go" data-act="route" data-sys="' + esc(selected) + '"' + (canGo ? '' : ' disabled') + '>Jump (' + jumpDays(S.system, selected) + ' d)</button>';
      else html += '<button class="btn" data-act="route" data-sys="' + esc(selected) + '"' + (canGo ? '' : ' disabled') + '>Travel · ' + jumps + ' jumps</button>';
    }
    if (S.route.length && !enc) html += '<button class="btn amberbtn" data-act="continue">Continue route (' + S.route.length + ')</button><button class="btn danger" data-act="stop">Stop</button>';
    html += '</div></div>';
    html += '<div class="meta">' + s.planets.map(esc).join(', ') +
      (here ? '' : (path ? ' · ' + jumps + ' jump' + (jumps > 1 ? 's' : '') + ', ' + days + ' d, ' + fmt(need) + ' fuel' + (need > S.fuel ? ' <span class="bad">(need ' + fmt(need - S.fuel) + ' more)</span>' : '') : '')) + '</div>';
    // known market prices (green cheap, red expensive)
    const seen = S.seen[selected];
    if (seen) {
      html += '<div class="meta" style="margin-top:4px">' + (seen.rumor ? 'Rumored' : 'Last seen') + ' day ' + seen.day + ':</div><div class="pricegrid">';
      Object.entries(seen.prices).forEach(([c, p]) => {
        const r = p / avgBase[c];
        const cls = r < 0.85 ? 'good' : r > 1.15 ? 'bad' : '';
        html += '<span>' + esc(c) + '</span><span class="' + cls + '">' + fmt(p) + '</span>';
      });
      html += '</div>';
    } else {
      html += '<div class="meta" style="margin-top:4px">No market data yet — land there, or hope for a rumor.</div>';
    }
    el.innerHTML = html;
  }

  // ---------- Panel tabs and scanner ----------

  /**
   * Panel tab ids that require being docked at a spaceport. Used to dim tabs and show notDockedHTML
   * when flying.
   */
  const PORT_TABS = ['market', 'outfitter', 'shipyard', 'dealers', 'underworld', 'bar', 'planet'];

  /**
   * Update tab selection state and dim port-only tabs while undocked, then redraw the side rail.
   */
  function renderTabs() {
    document.querySelectorAll('.tab').forEach((t) => {
      t.setAttribute('aria-selected', t.dataset.tab === tab ? 'true' : 'false');
      t.classList.toggle('dim', PORT_TABS.includes(t.dataset.tab) && !S.docked);
    });
    renderRail();
  }

  /**
   * Render the active side-panel tab into #panel by dispatching to the matching *HTML builder. Port
   * tabs show notDockedHTML when undocked. Preserves scroll position, and skips redraw while a
   * settings slider is being dragged.
   */
  function renderPanel() {
    renderTabs();
    const el = $('#panel');
    if (tab === 'settings' && el.querySelector('#vol-music') && document.activeElement && document.activeElement.type === 'range') return;
    const keepScroll = el.scrollTop;
    if (tab === 'scanner') el.innerHTML = scannerHTML();
    else if (PORT_TABS.includes(tab) && !S.docked) el.innerHTML = notDockedHTML();
    else if (tab === 'market') el.innerHTML = marketHTML();
    else if (tab === 'planet') el.innerHTML = planetHTML();
    else if (tab === 'bar') el.innerHTML = barHTML();
    else if (tab === 'shipyard') el.innerHTML = shipyardHTML();
    else if (tab === 'ship') el.innerHTML = shipHTML();
    else if (tab === 'underworld') el.innerHTML = uwHTML();
    else if (tab === 'standing') el.innerHTML = standingHTML();
    else if (tab === 'outfitter') el.innerHTML = outfitterHTML();
    else if (tab === 'dealers') el.innerHTML = dealersHTML();
    else if (tab === 'missions') el.innerHTML = missionsHTML();
    else if (tab === 'comms') el.innerHTML = msgsHTML();
    else if (tab === 'deck') { el.innerHTML = deckHTML(); drawDeck(); }
    else if (tab === 'gear') el.innerHTML = gearHTML();
    else if (tab === 'captain') el.innerHTML = captainHTML();
    else if (tab === 'settings') el.innerHTML = settingsHTML();
    else el.innerHTML = logHTML();
    el.scrollTop = keepScroll;
    panelIn(el);
  }

  /** HTML box showing the docked planet and system with a Take off button (data-act takeoff). */
  function portHeader() {
    return '<div class="box"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<div><b>' + esc(S.planet) + '</b> <span class="dim">· ' + esc(S.system) + ' system</span></div>' +
      '<button class="btn go" data-act="takeoff">Take off</button></div></div>';
  }

  /**
   * Build one clickable scanner row (data-act target with kind and id), highlighted if it is the
   * current target.
   * @param kind - 'obj', 'poi', 'npc' or 'jump'
   * @param id - target id
   * @param name - label
   * @param meta - secondary text
   * @param d - distance in cells
   * @param col - optional name colour
   */
  function scanRow(kind, id, name, meta, d, col) {
    const on = tgt && tgt.kind === kind && String(tgt.id) === String(id);
    return '<button class="scanrow' + (on ? ' on' : '') + '" data-act="target" data-kind="' + kind + '" data-id="' + esc(id) + '">' +
      '<span class="sn"' + (col ? ' style="color:' + col + '"' : '') + '>' + esc(name) + '</span><span class="sm">' + esc(meta) + '</span><span class="sd">' + d + '</span></button>';
  }

  /**
   * Build the Scanner tab: system header, front box, contracts, then lists of worlds, points of
   * interest, ships in range and jump points, each sorted by distance (Chebyshev cells).
   */
  function scannerHTML() {
    const g = SYS[S.system];
    let h = '<div class="box"><b>' + esc(S.system) + '</b> <span class="dim">· ' + esc(g.gov || 'Unclaimed') + ' · day ' + S.day + '</span>' +
      '<div class="note">' + (S.docked ? 'Docked at ' + esc(S.planet) + '. Take off to fly.' : 'Click anything on the grid to target it, or click empty space to fly there.') + '</div>' +
      '<div class="note" style="margin-top:4px;color:' + (isLawful(S.system) ? '#8ec9ff' : '#ff9a8a') + '">' + esc(sectorNote(S.system)) + '</div></div>';
    { const fs = frontAt(S.system); if (fs) h += frontBox(fs); }
    if (S.missions.length) h += '<h3 class="sec">Contracts</h3>' + S.missions.map((m) => missionRowHTML(m)).join('');
    // worlds, sorted by distance
    const d = (o) => cheb(o, S.pos);
    const worlds = L.objs.filter((o) => o.t !== 'star' && (o.n || o.land)).sort((a, b) => d(a) - d(b));
    h += '<h3 class="sec">Worlds</h3>';
    if (!worlds.length) h += '<p class="note">No charted worlds.</p>';
    worlds.forEach((o) => {
      h += scanRow('obj', o.id, (isMissionTarget(o) ? '⚑ ' : '') + objName(o), (isMissionTarget(o) ? 'contract · ' : '') + (o.land === 'port' ? 'spaceport' : o.land === 'wild' ? 'survey only' : o.t), d(o), o.land === 'port' ? '#bfeeff' : null);
    });
    // points of interest (visible only)
    const pois = L.pois.filter(poiVisible).sort((a, b) => d(a) - d(b));
    h += '<h3 class="sec">Points of interest</h3>';
    if (!pois.length) h += '<p class="note">Nothing yet — sensors reach 6 cells for hidden signals.</p>';
    pois.forEach((p) => {
      h += scanRow('poi', p.id, poiName(p), p.t === 'field' ? fieldLeft(p) + ' charges left' : poiUsed(p) ? 'spent' : 'unexplored', d(p));
    });
    // ships within scanner range
    const npcs = L.npcs.filter((n) => d(n) <= SCAN_RANGE).sort((a, b) => d(a) - d(b));
    h += '<h3 class="sec">Ships in range</h3>';
    if (!npcs.length) h += '<p class="note">No ships within ' + SCAN_RANGE + ' cells.</p>';
    npcs.forEach((n) => {
      h += scanRow('npc', n.id, (n.bounty ? '⚑ ' : '') + n.name, n.kind + (n.bounty ? ' · BOUNTY' : '') + (n.hostile && n.cool <= 0 ? ' · HOSTILE' : '') + (n.fac && n.kind !== 'pirate' ? ' · ' + FAC[n.fac].name : ''), d(n), n.bounty ? '#ffd25a' : NPC_COL[n.kind]);
    });
    // hyperspace lanes out of the system
    h += '<h3 class="sec">Jump points</h3>';
    L.jumps.slice().sort((a, b) => d(a) - d(b)).forEach((j) => {
      h += scanRow('jump', j.to, '→ ' + j.to, jumpDays(S.system, j.to) + ' d · ' + (SYS[j.to].gov || ''), d(j), govColor(SYS[j.to].gov));
    });
    return h;
  }

  /**
   * Build the placeholder shown on port tabs while flying: lists the system's spaceports with Land /
   * Fly & land buttons (data-act flyact, what=use).
   */
  function notDockedHTML() {
    let h = '<div class="box">You are flying in <b>' + esc(S.system) + '</b>. Land at a spaceport to use the ' + esc(tab) + '.</div>';
    const ports = L.objs.filter((o) => o.land === 'port').sort((a, b) => cheb(a, S.pos) - cheb(b, S.pos));
    ports.forEach((o) => {
      h += '<div class="item" style="grid-template-columns:1fr auto"><div><div class="name">' + esc(o.n) + '</div><div class="sub">' + cheb(o, S.pos) + ' cells away</div></div>' +
        '<div class="buy"><button class="btn go" data-act="flyact" data-what="use" data-id="' + o.id + '">' + (cheb(o, S.pos) <= 1 ? 'Land' : 'Fly &amp; land') + '</button></div></div>';
    });
    return h;
  }

  // ---------- Action bar and banners ----------

  /**
   * Build a button HTML string.
   * @param cls - extra CSS classes after 'btn'
   * @param act - data-act value
   * @param attrs - map of extra data-* attributes (values are escaped)
   * @param label - inner HTML
   * @param dis - true to disable
   */
  function abtn(cls, act, attrs, label, dis) {
    let a = '';
    Object.keys(attrs || {}).forEach((k) => { a += ' data-' + k + '="' + esc(attrs[k]) + '"'; });
    return '<button class="btn ' + cls + '" data-act="' + act + '"' + a + (dis ? ' disabled' : '') + '>' + label + '</button>';
  }

  /**
   * Rebuild the system-view action bar (#acts).
   * When docked it shows a Take off button. Otherwise it collects context buttons (deduplicated by
   * key): land/survey nearby worlds, mine or salvage nearby points of interest, jump when on a lane,
   * plus actions for the current target (Land, Fly to, Hail, Attack, Jump...) and Stop/Resume route.
   * Also prints the keyboard hint line.
   */
  function renderActs() {
    const el = $('#acts');
    if (!el || !L || mainView !== 'system') return;
    // docked: simple take-off bar
    if (S.docked) {
      el.innerHTML = '<div class="row"><div><b>Docked at ' + esc(S.planet) + '</b><div class="meta">Trade, repair and refit from the panel on the right.</div></div>' +
        abtn('go', 'takeoff', {}, 'Take off') + '</div>';
      return;
    }
    // gather buttons from nearby things (Map keeps one button per key)
    const btns = new Map();
    const add = (key, html) => { if (!btns.has(key)) btns.set(key, html); };
    const jh = jumpHere();
    nearLandables().forEach((o) => add('use' + o.id, abtn('go', 'use', { id: o.id }, (o.land === 'port' ? 'Land at ' : 'Survey ') + esc(o.n || 'world'))));
    nearPois().forEach((p) => {
      if (p.t === 'field') add('poi' + p.id, abtn('go', 'poiact', { id: p.id }, 'Mine (' + fieldLeft(p) + ' left)', fieldLeft(p) <= 0));
      else if (!poiUsed(p)) add('poi' + p.id, abtn('go', 'poiact', { id: p.id }, p.t === 'derelict' ? 'Salvage derelict' : 'Investigate signal'));
    });
    if (jh) add('jump' + jh.to, abtn('go', 'jumpnow', { to: jh.to }, 'Jump to ' + esc(jh.to), S.fuel < jumpFuel()));

    let info = '<div class="meta">' + esc(S.system) + ' · ' + esc(SYS[S.system].gov || 'Unclaimed') + ' · fuel for ' + Math.floor(S.fuel / jumpFuel()) + ' jumps</div>';
    // target-specific info and actions
    const t = getTarget();
    if (t) {
      const d = cheb(t, S.pos);
      let kindText = t.kind === 'obj' ? (t.o.land === 'port' ? 'spaceport' : t.o.land === 'wild' ? 'unsettled world' : t.o.t) : t.kind === 'npc' ? t.n.kind + (t.n.hostile && t.n.cool <= 0 ? ' · hostile' : '') + ' · ' + t.n.ship : t.kind === 'jump' ? 'hyperspace lane' : 'point of interest';
      info = '<div><b>' + esc(t.name) + '</b> <span class="meta">' + esc(kindText) + ' · ' + d + ' cell' + (d === 1 ? '' : 's') + '</span></div>';
      if (t.kind === 'obj' && t.o.t !== 'star') {
        if (t.o.land) {
          add('use' + t.o.id, d <= 1 ? abtn('go', 'use', { id: t.o.id }, (t.o.land === 'port' ? 'Land' : 'Survey')) : abtn('go', 'flyact', { what: 'use', id: t.o.id }, 'Fly &amp; ' + (t.o.land === 'port' ? 'land' : 'survey')));
        }
        add('fly', abtn('', 'fly', { x: t.x, y: t.y }, 'Fly to'));
      } else if (t.kind === 'npc') {
        add('hail' + t.n.id, abtn('', 'hail', { id: t.n.id }, 'Hail', d > COMM_RANGE));
        add('atk' + t.n.id, abtn('danger', 'attack', { id: t.n.id }, d <= 3 ? 'Attack' : 'Close in'));
      } else if (t.kind === 'poi') {
        const p = t.p;
        const label = p.t === 'field' ? 'mine' : p.t === 'derelict' ? 'salvage' : 'investigate';
        if (!(p.t !== 'field' && poiUsed(p))) {
          add('poi' + p.id, d <= 1 ? abtn('go', 'poiact', { id: p.id }, label[0].toUpperCase() + label.slice(1)) : abtn('go', 'flyact', { what: 'poi', id: p.id }, 'Fly &amp; ' + label));
        }
        add('fly', abtn('', 'fly', { x: t.x, y: t.y }, 'Fly to'));
      } else if (t.kind === 'jump') {
        const onIt = S.pos.x === t.x && S.pos.y === t.y;
        add('jump' + t.j.to, onIt ? abtn('go', 'jumpnow', { to: t.j.to }, 'Jump', S.fuel < jumpFuel()) : abtn('go', 'flyact', { what: 'jump', id: t.j.to }, 'Fly &amp; jump', S.fuel < jumpFuel()));
        if (!onIt) add('fly', abtn('', 'fly', { x: t.x, y: t.y }, 'Fly to'));
      }
    }
    // route controls and final markup
    const tail = [];
    if (ap || S.route.length) tail.push(abtn('danger', 'stop', {}, 'Stop'));
    if (S.route.length && !ap) tail.push(abtn('amberbtn', 'continue', {}, 'Resume route (' + S.route.length + ')'));
    el.innerHTML = '<div class="row">' + info + '<div class="pill-row" style="margin:0">' + [...btns.values()].join('') + tail.join('') + '</div></div>' +
      '<div class="hint">Arrows/WASD move · Q E Z C diagonals · Space skip turn · N auto-nav · L land · M mine · H hail · J jump · T take off</div>';
  }

  /**
   * Update the dock banner (#dockbanner) and system label (#syslabel, with day and wanted stars).
   */
  function renderBanner() {
    const b = $('#dockbanner');
    if (!b) return;
    if (S.docked) { b.hidden = false; b.innerHTML = 'Docked at <b>' + esc(S.planet) + '</b> ' + abtn('go', 'takeoff', {}, 'Take off'); }
    else b.hidden = true;
    const lab = $('#syslabel');
    if (lab) lab.textContent = S.system + ' · ' + (SYS[S.system].gov || 'Unclaimed') + ' · day ' + S.day + (S.wanted ? ' · WANTED ' + '★'.repeat(S.wanted) : '');
  }

  /**
   * Tell the audio system which music mood to play: 'battle' during active pirate/brawl encounters,
   * 'port' when docked, otherwise 'space'. No-op before audio or during the intro.
   */
  function updateMood() {
    if (!window.VTAudio || !S || (intro && !$('#intro').hidden)) return;
    window.VTAudio.setMood(enc && (enc.type === 'pirate' || enc.type === 'brawl') && !enc.done ? 'battle' : S.docked ? 'port' : 'space');
  }

  // ---------- Ship overview ----------

  /**
   * Compute the ship readiness checklist for the overview chips.
   * @returns array of { k: label, ok: 0 bad / 1 warn / 2 good, t: text, tab: tab to open on click or
   * null }; covers fuel, hull, crew, systems, morale (if crew) and hold
   */
  function readiness() {
    const out = [], jf = jumpFuel(), jumps = Math.floor(S.fuel / Math.max(1, jf));
    out.push({ k: 'Fuel', ok: jumps >= 3 ? 2 : jumps >= 1 ? 1 : 0, t: jumps + ' jump' + (jumps === 1 ? '' : 's'), tab: null });
    out.push({ k: 'Hull', ok: hullFrac() >= 0.75 ? 2 : hullFrac() >= 0.4 ? 1 : 0, t: Math.round(hullFrac() * 100) + '%', tab: null });
    const mn = minCrew();
    out.push({ k: 'Crew', ok: mn ? (manning() >= 1 ? 2 : manning() >= 0.6 ? 1 : 0) : 2, t: mn ? Math.min(crewHealthy().length + 1, mn) + '/' + mn + ' hands' : (S.crew.length + 1) + ' aboard', tab: 'deck' });
    out.push({ k: 'Systems', ok: damaged() ? 1 : 2, t: damaged() ? 'damage' : 'sound', tab: 'deck' });
    const m = Math.round(morale());
    if (crewNonSlave().length) out.push({ k: 'Morale', ok: m >= 60 ? 2 : m >= 35 ? 1 : 0, t: moraleTag(m), tab: null });
    const hold = cargoUsed() / Math.max(1, cargoCap());
    out.push({ k: 'Hold', ok: hold <= 0.9 ? 2 : hold <= 1 ? 1 : 0, t: cargoUsed() + '/' + cargoCap() + ' t', tab: null });
    return out;
  }

  /**
   * Build the Ship tab: portrait and bars, readiness chips, attention box, stat cards, morale, crew
   * requirements, cargo hold and loadout.
   * Emits data-act values gotab, repair, refuel, autotoggle (k=on), slotsel (type, idx) and
   * sellstored (i). Slot buttons are disabled unless docked; the selected slot expands via
   * slotPickerHTML.
   * @returns HTML string
   */
  function shipOverviewHTML() {
    const sh = ship(), mine = S.docked;
    const evade = Math.round((partSum('evade') + 0.02 * skill('piloting')) * 100);
    const spd = ((300 / (sh.mass + 200)) * (1 + partSum('speed') + 0.06 * skill('piloting')) * 100).toFixed(0);
    const ion = partSum('ion');
    // readiness chips (red / amber / green)
    const rd = readiness(), col = ['#ff6b6b', '#ffd25a', '#7be08a'];
    let h = mine ? portHeader() : '';
    h += '<div class="shipov">' + (sh.img ? '<img src="' + esc(sh.img) + '" alt="' + esc(S.ship) + '">' : '<div class="noimg">no img</div>') +
      '<div class="shipstats"><h2>' + esc(S.ship) + ' <span class="sub">' + esc(sh.cat) + '</span></h2>' +
      '<div class="rrow"><span>Hull</span>' + mbarH(100 * hullFrac(), hullFrac() > 0.5 ? '#7be08a' : hullFrac() > 0.25 ? '#ffd25a' : '#ff6b6b') + '<b>' + fmt(S.hull) + '/' + fmt(hullMax()) + '</b></div>' +
      '<div class="rrow"><span>Shields</span>' + mbarH(100, '#4de3ff') + '<b>' + fmt(shieldMax()) + '</b></div>' +
      '<div class="rrow"><span>Fuel</span>' + mbarH(100 * S.fuel / Math.max(1, fuelCap()), '#ff9a4d') + '<b>' + fmt(S.fuel) + '/' + fmt(fuelCap()) + '</b></div></div></div>';
    h += '<div class="ready">' + rd.map((r) => '<button class="rchip" style="--c:' + col[r.ok] + '" ' + (r.tab ? 'data-act="gotab" data-tab="' + r.tab + '"' : 'disabled') + '><i></i><b>' + r.k + '</b><span>' + esc(r.t) + '</span></button>').join('') + '</div>';
    // alert box with quick fixes for problems
    const probs = rd.filter((r) => r.ok < 2);
    if (probs.length) {
      h += '<div class="box alertbox"><b>Needs attention</b> <span class="dim">' + probs.map((r) => r.k.toLowerCase() + ': ' + esc(r.t)).join(' · ') + '</span><div class="actions" style="margin:6px 0 0">';
      if (mine && S.hull < hullMax()) h += '<button class="btn sm go" data-act="repair">Repair hull (' + cr(repairCost()) + ')</button>';
      if (mine && S.fuel < fuelCap()) h += '<button class="btn sm go" data-act="refuel">Refuel (' + cr(Math.ceil((fuelCap() - S.fuel) * REFUEL_PRICE)) + ')</button>';
      if (probs.some((r) => r.k === 'Crew')) h += '<button class="btn sm" data-act="gotab" data-tab="deck">Fix crew posts</button>';
      if (probs.some((r) => r.k === 'Morale')) h += '<button class="btn sm amberbtn" data-act="gotab" data-tab="deck">Raise morale</button>';
      h += '<button class="btn sm" data-act="autotoggle" data-k="on">' + (S.auto && S.auto.on ? 'Auto-management: on' : 'Turn on auto-management') + '</button></div></div>';
    }
    // stat cards: combat, flight and hold usage
    h += '<div class="statgrid">' +
      '<div class="scard"><h4>Combat</h4><div class="stat2g"><span>Firepower</span><b>' + fmt(weaponPower()) + '</b><span>Evasion</span><b>' + evade + '%</b><span>Damage reduction</span><b>' + Math.round(Math.min(0.6, partSum('dr') + 0.01 * skill('engineering')) * 100) + '%</b><span>Disabling fire</span><b>' + (ion ? 'ion ' + ion.toFixed(1) : 'basic') + '</b><span>Boarders</span><b>' + crewPower() + '</b></div></div>' +
      '<div class="scard"><h4>Flight</h4><div class="stat2g"><span>Speed rating</span><b>' + spd + '</b><span>Jump cost</span><b>' + jumpFuel() + ' fuel</b><span>Range</span><b>' + Math.floor(S.fuel / Math.max(1, jumpFuel())) + ' jumps</b><span>Mass</span><b>' + sh.mass + '</b></div></div>' +
      '<div class="scard"><h4>Hold</h4><div class="holdbar"><i style="width:' + clamp(100 * Object.values(S.cargo).reduce((t, v) => t + v, 0) / Math.max(1, cargoCap()), 0, 100) + '%;background:#4de3ff"></i><i style="width:' + clamp(100 * missionHold() / Math.max(1, cargoCap()), 0, 100) + '%;background:#ffd25a"></i><i style="width:' + clamp(100 * invWeight() / Math.max(1, cargoCap()), 0, 100) + '%;background:#c08bff"></i></div>' +
      '<div class="note"><span style="color:#4de3ff">■</span> cargo ' + Object.values(S.cargo).reduce((t, v) => t + v, 0) + ' <span style="color:#ffd25a">■</span> contracts ' + missionHold() + ' <span style="color:#c08bff">■</span> gear ' + Math.round(invWeight()) + ' · free ' + Math.max(0, Math.round(cargoFree())) + ' t</div></div>' +
      '</div>';
    // morale, crew needs and cargo hold sections
    h += moraleHTML();
    h += crewReqHTML();
    if (!mine) h += '<div class="box note">Land at a spaceport with an outfitter to change parts. You can still review everything here.</div>';
    h += holdHTML();
    h += '<h3 class="sec">Loadout</h3><div class="loadout">';
    // loadout grid by slot type
    SLOT_TYPES.forEach((t) => {
      h += '<div class="lgroup"><div class="lname">' + SLOT_LABEL[t] + '</div>';
      S.slots[t].forEach((id, i) => {
        const on = slotSel && slotSel.type === t && slotSel.idx === i, p = id ? PART[id] : null;
        h += '<button class="lslot' + (on ? ' sel' : '') + (p ? '' : ' empty') + '" data-act="slotsel" data-type="' + t + '" data-idx="' + i + '"' + (mine ? '' : ' disabled') + ' title="' + esc(p ? partFx(p) + (enhLvl(S, t, i) ? ' (+' + enhLvl(S, t, i) + ')' : '') : 'Empty slot') + '"><b>' + (p ? esc(p.name) : '+ Fit') + '</b><small>' + (p ? esc(partFx(p)) : 'empty') + '</small></button>';
      });
      h += '</div>';
      S.slots[t].forEach((id, i) => { if (slotSel && slotSel.type === t && slotSel.idx === i) h += slotPickerHTML(t, i); });
    });
    h += '</div>';
    // storage list of spare parts with sell buttons
    if (S.stock.length) {
      h += '<h3 class="sec">Storage <span class="dim">(' + S.stock.length + ')</span></h3>';
      S.stock.forEach((id, i) => {
        const p = PART[id];
        h += '<div class="slot"><div class="sinfo"><div class="sname">' + esc(p.name) + ' <span class="sub">' + SLOT_LABEL[p.slot] + '</span></div><div class="sub">' + esc(partFx(p)) + '</div></div>' +
          '<div class="sbtn">' + (mine ? '<button class="btn sm danger" data-act="sellstored" data-i="' + i + '">Sell ' + cr(p.cost * OUTFIT_SELL) + '</button>' : '') + '</div></div>';
      });
    }
    return h;
  }

  // ---------- Ship parts panel ----------

  /**
   * Ship-tab slot currently open in the picker, or null.
   *
   * Shape { type, idx }: slot category (key of S.slots) and index within it. UI-only state, not
   * saved. Toggled by the 'slotsel' action and cleared by buy/install/remove/sell actions and on
   * take-off.
   */
  let slotSel = null;       // { type, idx } being edited (not persisted)

  /**
   * Describe a ship part's effects as a short ' · '-separated string.
   *
   * Only non-zero stats are listed (firepower, shields multiplier, speed/evasion/hull percentages,
   * hold, fuel, crew, boarding, stealth, mining, sensors, ion, repair and per-skill bonuses). Used
   * in the Ship, Outfitter and storage lists. Output is plain text; callers must esc() it.
   *
   * @param p - a PART entry
   * @returns effect summary string (empty if the part has no listed stats)
   */
  function partFx(p) {
    const b = [];
    if (p.dmg) b.push('+' + p.dmg + ' firepower');
    if (p.shield) b.push('shields ×' + (1 + Math.min(1.5, 0.5 * p.shield)).toFixed(2));
    if (p.speed) b.push('+' + Math.round(p.speed * 100) + '% speed');
    if (p.evade) b.push('+' + Math.round(p.evade * 100) + '% evasion');
    if (p.hull) b.push('+' + Math.round(p.hull * 100) + '% hull');
    if (p.dr) b.push(Math.round(p.dr * 100) + '% damage reduction');
    if (p.cargo) b.push('+' + p.cargo + ' t hold');
    if (p.fuel) b.push('+' + p.fuel + ' fuel');
    if (p.ramscoop) b.push('ramscoop ' + p.ramscoop);
    if (p.crew) b.push('+' + p.crew + ' crew');
    if (p.board) b.push('+' + Math.round(p.board * 100) + '% boarding');
    if (p.guard) b.push('+' + Math.round(p.guard * 100) + '% boarding defence');
    if (p.stealth) b.push(Math.round(p.stealth * 100) + '% fewer customs finds');
    if (p.arm) b.push('arms ' + (2 * p.arm) + ' more crew');
    if (p.bonus && p.bonus.power) b.push('+' + p.bonus.power + ' reactor power');
    if (p.mine) b.push('+' + p.mine + ' t per mining pass');
    if (p.sense) b.push('+' + p.sense + ' sensor range');
    if (p.acc) b.push('+' + Math.round(p.acc * 100) + '% accuracy');
    if (p.ion) b.push('ion ' + p.ion + ' (disables)');
    if (p.fuelEff) b.push('−' + Math.round(p.fuelEff * 100) + '% jump fuel');
    if (p.repair) b.push('repairs ' + Math.round(p.repair * 100) + '% hull/day');
    if (p.bonus) Object.keys(p.bonus).forEach((k) => b.push('+' + p.bonus[k] + ' ' + SKILL[k].name));
    return b.join(' · ');
  }

  /** Return the HTML for the Ship tab (alias for shipOverviewHTML). */
  function shipHTML() { return shipOverviewHTML(); }

  /**
   * Build the inline picker shown under a selected ship slot.
   *
   * Shows the installed part with 'To storage' (data-act=removepart) and 'Sell' (sellpart) buttons,
   * an Engineering-gated enhancement row (data-act=enhance, up to +3, +12% effect per level, needs
   * ENH_REQ[level] Engineering and the listed materials), parts in storage that fit this slot
   * (installstored), and a link to the Outfitter (shopfor) when docked. Buttons carry
   * data-type/data-idx for the slot.
   *
   * @param type - slot category key (e.g. a key of S.slots)
   * @param idx - index within that category
   * @returns HTML string
   */
  function slotPickerHTML(type, idx) {
    const cur = S.slots[type][idx];
    let h = '<div class="picker">';
    // installed part: remove/sell buttons, then the enhancement row
    if (cur) {
      h += '<div class="prow"><div class="sinfo"><div class="sub">Installed: ' + esc(PART[cur].name) + '</div></div><div class="sbtn">' +
        '<button class="btn sm" data-act="removepart" data-type="' + type + '" data-idx="' + idx + '">To storage</button>' +
        '<button class="btn sm danger" data-act="sellpart" data-type="' + type + '" data-idx="' + idx + '">Sell ' + cr(PART[cur].cost * OUTFIT_SELL) + '</button></div></div>';
      { const lv = enhLvl(S, type, idx);
        if (lv >= 3) h += '<div class="note">Fully enhanced (+3, +36% effect).</div>';
        else { const c = enhCost(lv), ok = skill('engineering') >= ENH_REQ[lv], mats = Object.keys(c).every((k) => !c[k] || invN('mat', k) >= c[k]);
          h += '<div class="prow"><div class="sinfo"><div class="sname">Enhance to +' + (lv + 1) + ' <span class="dim">(+12% effect each level)</span></div><div class="sub ' + (ok ? '' : 'bad') + '">Engineering ' + ENH_REQ[lv] + ' needed (you have ' + skill('engineering') + ')</div><div class="sub">' + Object.keys(c).filter((k) => c[k]).map((k) => '<span class="' + (invN('mat', k) >= c[k] ? '' : 'bad') + '">' + c[k] + ' ' + esc(MAT[k].name.toLowerCase()) + ' (have ' + invN('mat', k) + ')</span>').join(' · ') + '</div></div><div class="sbtn">' + abtn('sm go', 'enhance', { type, idx }, 'Enhance', !ok || !mats) + '</div></div>'; } }
    }
    // list stored parts that fit this slot, then the shop link
    const stored = S.stock.map((id, i) => [id, i]).filter(([id]) => PART[id].slot === type);
    if (stored.length) {
      h += '<div class="plabel">In storage</div>';
      stored.forEach(([id, i]) => {
        h += '<div class="prow"><div class="sinfo"><div class="sname">' + esc(PART[id].name) + '</div><div class="sub">' + esc(partFx(PART[id])) + '</div></div>' +
          '<div class="sbtn"><button class="btn sm go" data-act="installstored" data-i="' + i + '" data-type="' + type + '" data-idx="' + idx + '">Install</button></div></div>';
      });
    }
    h += '<div class="note" style="margin-top:6px">Need something new? ' + (S.docked ? '<button class="btn sm go" data-act="shopfor" data-t="' + type + '">Shop for ' + esc(SLOT_LABEL[type].toLowerCase()) + ' at the Outfitter</button>' : 'Land at an outfitter to shop.') + '</div>';
    return h + '</div>';
  }

  // ---------- Captain panel ----------

  /**
   * Build the Captain tab: profile, XP bar, skills, stashes and active contracts.
   *
   * Skill rows show the raw skill, any bonus from installed parts (partSum2) and a '+' button
   * (data-act=spend) enabled only when the captain has unspent points and the skill is below 10.
   * Appends stashesHTML(). Each contract shows its target, deadline (overdue pays half) and Plot
   * route (route) and Abandon (abandon) buttons.
   *
   * @returns HTML string
   */
  function captainHTML() {
    const c = S.cap, path = PATH[c.path];
    const need = xpNeed(c.level);
    let h = '<div class="box"><div class="capname">' + esc(c.name) + '</div><div class="sub">' + esc(path.name) + ' · Captain level ' + c.level + ' · ' + esc(rank()) + '</div>' +
      '<div class="note">' + esc(path.perk) + '</div>' +
      '<div class="xpbar"><i style="width:' + clamp(c.xp / need * 100, 0, 100) + '%"></i></div>' +
      '<div class="sub">XP ' + fmt(c.xp) + ' / ' + fmt(need) + (c.points ? ' · <b class="amber">' + c.points + ' skill point' + (c.points > 1 ? 's' : '') + ' to spend</b>' : '') + '</div></div>';
    // skill list with pips and spend buttons
    h += '<h3 class="sec">Skills</h3>';
    C.SKILLS.forEach((k) => {
      const raw = c.skills[k.id], bonus = partSum2(k.id), pips = [];
      for (let i = 0; i < 10; i++) pips.push('<i class="' + (i < raw ? 'on' : '') + '"></i>');
      h += '<div class="skill"><div class="sk-head"><b>' + k.name + '</b> <span class="mono">' + raw + (bonus ? ' <span class="good">+' + bonus + '</span>' : '') + '</span>' +
        '<button class="btn sm go" data-act="spend" data-id="' + k.id + '"' + (c.points > 0 && raw < 10 ? '' : ' disabled') + '>+</button></div>' +
        '<div class="pips">' + pips.join('') + '</div><div class="sub">' + esc(k.blurb) + '</div></div>';
    });
    // buried stashes, then the contract list
    h += stashesHTML();
    h += '<h3 class="sec">Contracts <span class="dim">(' + S.missions.length + ' / ' + MAX_MISSIONS + ')</span></h3>';
    if (!S.missions.length) h += '<p class="note">None. Talk to patrons at a spaceport bar.</p>';
    // one card per active contract
    S.missions.forEach((m) => {
      const late = S.day > m.deadline;
      const where = m.to.planet ? m.to.planet + ' (' + m.to.sys + ')' : m.to.obj ? m.to.obj + ' (' + m.to.sys + ')' : m.to.sys;
      h += '<div class="offer"><div class="otitle"><span class="mtag m-' + m.type + '">' + MTYPE[m.type] + '</span> ' + esc(m.title) + '</div>' +
        '<div class="sub">' + esc(m.desc) + '</div>' +
        '<div class="sub">Target: <b>' + esc(where) + '</b> · ' + (late ? '<span class="bad">overdue (half pay)</span>' : 'due day ' + m.deadline) + ' · Pay <span class="amber">' + cr(m.reward) + '</span>' + (m.hold ? ' · holds ' + m.hold + ' t' : '') + '</div>' +
        '<div class="buy"><button class="btn sm" data-act="route" data-sys="' + esc(m.to.sys) + '"' + (m.to.sys === S.system ? ' disabled' : '') + '>Plot route</button>' +
        '<button class="btn sm danger" data-act="abandon" data-id="' + m.id + '">Abandon</button></div></div>';
    });
    h += '<div class="note">Standing with each faction now has its own tab (Standing).</div>';
    return h;
  }

  // ---------- Settings and log ----------

  /**
   * Build the Settings tab: sound sliders, music info, save export/import, layout, difficulty and
   * restart.
   *
   * Reads window.VTAudio (if loaded) for volume levels. Emits data-act values testsfx, export,
   * import, help, about, railside, ironman and newgame-confirm. The slider inputs (#vol-music,
   * #vol-sfx) are handled by the document 'input' listener, not by data-act.
   *
   * @returns HTML string
   */
  function settingsHTML() {
    const A = window.VTAudio;
    const st = A ? A.settings : { music: 0, sfx: 0 };
    let h = '<div class="box"><b>Sound</b><div class="note">Levels save on this device and apply every time you play.</div>' +
      '<label class="slider"><span>Music</span><input type="range" id="vol-music" min="0" max="100" value="' + Math.round(st.music * 100) + '"><b id="vol-music-v">' + Math.round(st.music * 100) + '%</b></label>' +
      '<label class="slider"><span>Effects</span><input type="range" id="vol-sfx" min="0" max="100" value="' + Math.round(st.sfx * 100) + '"><b id="vol-sfx-v">' + Math.round(st.sfx * 100) + '%</b></label>' +
      '<div class="buy" style="margin-top:8px"><button class="btn sm" data-act="testsfx">Test effect</button></div>' +
      '<div class="note" id="nowplaying">Now playing: ' + esc(A ? A.nowPlaying() : 'nothing') + '</div></div>';
    h += '<div class="box"><b>Music</b><div class="note">The built-in soundtrack is generated in your browser and changes with where you are: space, port, battle. ' +
      (A && A.hasFiles() ? 'A custom playlist is installed (data/music.js).' : 'You can add your own tracks by listing them in data/music.js; see the wiki.') + '</div></div>';
    h += '<div class="box"><b>Save file</b><div class="note">Back up your career or move it to another device.</div><div class="buy" style="margin-top:6px">' +
      '<button class="btn sm" data-act="export">Export save</button><button class="btn sm" data-act="import">Import save</button></div></div>';
    h += '<div class="box"><b>Game</b><div class="buy" style="margin-top:6px"><button class="btn sm" data-act="help">How to play</button><button class="btn sm" data-act="about">Credits</button></div></div>';
    h += '<div class="box"><b>Layout</b><div class="note">On phones and small windows the game switches to a compact layout with an icon rail. Choose which side the rail sits on.</div><div class="buy" style="margin-top:6px"><button class="btn sm" data-act="railside">Rail on the ' + (railSide === 'left' ? 'left' : 'right') + ' (tap to switch)</button></div></div>';
    h += '<div class="box"><b>Motion</b><div class="note">' +
      { full: 'Full: ships glide and leave ion trails, jumps, hits and pings are animated, and the menus ease in.',
        reduced: 'Reduced: ships and map markers glide and bars slide. Nothing else moves on its own.',
        off: 'Off: everything redraws instantly.' }[animLevel] + '</div><div class="buy">' +
      ANIM_LEVELS.map((l) => '<button class="btn sm' + (l === animLevel ? ' sel' : '') + '" data-act="animlvl" data-v="' + l + '" aria-pressed="' + (l === animLevel) + '">' + l[0].toUpperCase() + l.slice(1) + '</button>').join('') + '</div></div>';
    h += tutorialHTML();
    h += updatesHTML();
    h += '<div class="box"><b>Difficulty</b><div class="note">Normally, a mutiny, a lost brawl, an arrest or a wrecked ship can leave you alive but stripped of nearly everything, so buried stashes are your safety net. Ironman makes ship destruction final.</div><div class="buy" style="margin-top:6px"><button class="btn sm' + (S.iron ? ' danger' : '') + '" data-act="ironman">' + (S.iron ? 'Ironman: ON (death is final)' : 'Ironman: off (setbacks are survivable)') + '</button></div></div>';
    h += '<div class="box"><b>Career</b><div class="buy" style="margin-top:6px"><button class="btn sm danger" data-act="newgame-confirm">Abandon career &amp; restart…</button></div></div>';
    return h;
  }

  /**
   * Build the Log tab: career statistics and the captain's log, newest entries as stored in S.log.
   *
   * @returns HTML string
   */
  function logHTML() {
    let h = '<div class="box"><b>Captain’s record</b><div class="stats2 mono" style="display:flex;flex-wrap:wrap;gap:2px 14px;font-size:12px;margin-top:4px">' +
      '<span>Net worth ' + cr(netWorth()) + '</span><span>Jumps ' + S.stats.jumps + '</span><span>Trades ' + S.stats.trades + '</span>' +
      '<span>Trading profit ' + cr(S.stats.profit) + '</span><span>Victories ' + S.stats.fights + '</span></div></div>';
    if (!S.log.length) h += '<p class="dim">Nothing yet.</p>';
    S.log.forEach((l) => { h += '<div class="logline"><span class="d">day ' + l.day + '</span>' + esc(l.text) + '</div>'; });
    return h;
  }

  // ---------- Updates ----------
  //
  // Checks GitHub for a newer release. In the Android app (window.VTAndroid present) it can also
  // download the release APK with the system download manager and hand it to the package installer.
  // In a browser it links to the release page, except on the hosted web version, which is always
  // current. Update preferences live in their own localStorage key, outside the save.

  /** localStorage key for update preferences: {auto: check on start, last: time of last check (ms), skip: version to ignore}. */
  const UPD_KEY = 'voidtrader.updates';
  /** Minimum time between automatic checks (12 hours). */
  const UPD_EVERY = 12 * 3600 * 1000;
  /**
   * Live updater state (not saved): status is one of idle, checking, current, available, error,
   * downloading, ready; rel is the latest release ({ver, notes, url, apk, apkName, html}); dl is the
   * active download ({id, done, total}).
   */
  const upd = { status: 'idle', rel: null, err: '', dl: null, timer: 0 };

  /** Read update preferences, with defaults when missing or unreadable. */
  function updPrefs() {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(UPD_KEY) || 'null'); } catch (e) { o = null; }
    return Object.assign({ auto: true, last: 0, skip: '' }, isObj(o) ? o : {});
  }
  /** Merge changes into the stored update preferences. */
  function updSave(ch) {
    try { localStorage.setItem(UPD_KEY, JSON.stringify(Object.assign(updPrefs(), ch))); } catch (e) { /* private mode */ }
  }

  /** True inside the Android app, where the native bridge can download and install. */
  const isApp = () => !!(window.VTAndroid && window.VTAndroid.download);
  /** True on the hosted web version (http/https), which always serves the newest build. */
  const isHosted = () => /^https?:$/.test(location.protocol) && !isApp();

  /**
   * Compare two dotted version strings numerically.
   * @returns positive if a is newer than b, negative if older, 0 if equal
   */
  function verCmp(a, b) {
    const x = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    const y = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
    return 0;
  }

  /**
   * Fetch the latest release from the GitHub API and update upd.status.
   *
   * @param quiet - true for the automatic start-up check: no "checking" redraw, and a toast only
   *   when a version the player hasn't skipped is available
   */
  async function updCheck(quiet) {
    if (upd.status === 'checking' || upd.status === 'downloading') return;
    upd.status = 'checking'; upd.err = '';
    if (!quiet) renderPanel();
    try {
      const r = await fetch('https://api.github.com/repos/' + VT_REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'no releases yet' : 'GitHub answered ' + r.status);
      const j = await r.json();
      const assets = j.assets || [];
      const apk = assets.find((a) => /\.apk$/i.test(a.name));
      const html = assets.find((a) => /\.html$/i.test(a.name));
      upd.rel = { ver: String(j.tag_name || '').replace(/^v/, ''), notes: String(j.body || ''), url: j.html_url,
        apk: apk ? apk.browser_download_url : '', apkName: apk ? apk.name : '', apkSize: apk ? apk.size : 0, html: html ? html.browser_download_url : '' };
      upd.status = verCmp(upd.rel.ver, VT_VERSION) > 0 ? 'available' : 'current';
      updSave({ last: Date.now() });
      if (quiet && upd.status === 'available' && updPrefs().skip !== upd.rel.ver) toast('Void Trader ' + upd.rel.ver + ' is out. See Menu › Settings › Updates.');
    } catch (e) {
      upd.status = 'error'; upd.err = String(e && e.message || e);
    }
    renderPanel();
  }

  /** Start-up hook: check automatically when enabled and the last check is older than UPD_EVERY. Skipped on the hosted web version. */
  function updAutoCheck() {
    const p = updPrefs();
    if (isHosted() || !p.auto || Date.now() - p.last < UPD_EVERY) return;
    setTimeout(() => updCheck(true), 4000);
  }

  /** Open a web page outside the game: the phone's browser in the Android app, a new tab elsewhere. */
  function openExternal(url) {
    if (window.VTAndroid && window.VTAndroid.openUrl) window.VTAndroid.openUrl(url);
    else window.open(url, '_blank', 'noopener');
  }

  /** Android only: download the release APK through the system download manager and poll its progress. */
  function updDownload() {
    if (!isApp() || !upd.rel || !upd.rel.apk) return;
    const name = 'void-trader-' + upd.rel.ver + '.apk';
    const id = Number(window.VTAndroid.download(upd.rel.apk, name));
    if (!(id >= 0)) { upd.status = 'error'; upd.err = 'the download could not start'; return renderPanel(); }
    upd.status = 'downloading'; upd.dl = { id, name, done: 0, total: upd.rel.apkSize || 0 };
    clearInterval(upd.timer);
    upd.timer = setInterval(updPoll, 700);
    renderPanel();
  }

  /**
   * Poll the download manager (VTAndroid.progress returns "status,bytesDone,bytesTotal"; status 8 is
   * finished, 16 failed). Updates the progress bar in place and launches the installer when done.
   */
  function updPoll() {
    if (!upd.dl) return clearInterval(upd.timer);
    const [st, done, total] = String(window.VTAndroid.progress(upd.dl.id)).split(',').map(Number);
    upd.dl.done = done || 0; if (total > 0) upd.dl.total = total;
    if (st === 8) { clearInterval(upd.timer); upd.status = 'ready'; renderPanel(); updInstall(); return; }
    if (st === 16 || st === 0) { clearInterval(upd.timer); upd.status = 'error'; upd.err = 'the download failed'; upd.dl = null; renderPanel(); return; }
    const bar = document.getElementById('upd-bar');
    if (bar && upd.dl.total) bar.style.width = Math.min(100, 100 * upd.dl.done / upd.dl.total).toFixed(1) + '%';
    const lbl = document.getElementById('upd-pct');
    if (lbl) lbl.textContent = upd.dl.total ? (upd.dl.done / 1048576).toFixed(1) + ' / ' + (upd.dl.total / 1048576).toFixed(1) + ' MB' : 'Starting…';
  }

  /** Android only: open the system installer for the downloaded APK. The game saves first, since installing restarts the app. */
  function updInstall() {
    if (!isApp() || !upd.dl) return;
    save();
    if (!window.VTAndroid.install(upd.dl.name)) toast('Could not open the installer.');
  }

  /**
   * Build the Updates box of the Settings tab.
   *
   * Emits data-act values updcheck, updauto, upddl, updinstall, updskip and updpage.
   *
   * @returns HTML string
   */
  function updatesHTML() {
    const p = updPrefs(), r = upd.rel;
    let h = '<div class="box"><b>Updates</b><div class="note">You have version <b>' + VT_VERSION + '</b>' + (isApp() ? ' (Android app).' : isHosted() ? ' (web version).' : '.') + '</div>';
    if (isHosted()) return h + '<div class="note">The web version always loads the newest release, so there is nothing to install.</div></div>';
    const st = upd.status;
    if (st === 'checking') h += '<div class="note">Checking GitHub…</div>';
    else if (st === 'current') h += '<div class="note good">You are up to date.</div>';
    else if (st === 'error') h += '<div class="note bad">Could not check for updates: ' + esc(upd.err) + '. Check your connection and try again.</div>';
    else if (r && (st === 'available' || st === 'downloading' || st === 'ready')) {
      h += '<div class="note">Version <b class="amber">' + esc(r.ver) + '</b> is available' + (p.skip === r.ver ? ' (you chose to skip it)' : '') + '.</div>';
      if (r.notes.trim()) h += '<div class="updnotes">' + esc(r.notes.trim().slice(0, 1600)).replace(/\n/g, '<br>') + '</div>';
    }
    h += '<div class="buy" style="margin-top:6px">';
    if (st === 'downloading') {
      const pct = upd.dl && upd.dl.total ? Math.min(100, 100 * upd.dl.done / upd.dl.total) : 0;
      h += '</div><div class="updbar"><i id="upd-bar" style="width:' + pct.toFixed(1) + '%"></i></div><div class="note" id="upd-pct">Downloading…</div><div class="buy">';
    } else if (st === 'ready') {
      h += '<button class="btn sm" data-act="updinstall">Install ' + esc(r.ver) + '</button>';
    } else if (st === 'available' && r) {
      if (isApp() && r.apk) h += '<button class="btn sm" data-act="upddl">Download and install</button>';
      else h += '<button class="btn sm" data-act="updpage">Get it on GitHub</button>';
      if (p.skip !== r.ver) h += '<button class="btn sm" data-act="updskip">Skip this version</button>';
    }
    if (st !== 'downloading' && st !== 'checking') h += '<button class="btn sm" data-act="updcheck">Check now</button>';
    h += '<button class="btn sm" data-act="updauto">Check on start: ' + (p.auto ? 'on' : 'off') + '</button></div>';
    if (isApp()) h += '<div class="note">Updates come from the project’s GitHub releases. Android asks once for permission to install apps from Void Trader; your save is kept.</div>';
    return h + '</div>';
  }

  // ---------- Modal dialogs ----------

  /**
   * Show the modal overlay with the given HTML.
   *
   * Replaces #modal content, removes the 'battle' styling class and focuses the dialog.
   *
   * @param html - modal body HTML
   * @param lock - truthy to set modalLocked so the modal cannot be dismissed by clicking outside or
   * pressing Escape (used for encounters)
   */
  function openModal(html, lock) {
    modalLocked = !!lock;
    $('#modal').classList.remove('battle');
    $('#modal').innerHTML = html;
    $('#overlay').hidden = false;
    $('#modal').focus();
  }

  /** Hide the modal overlay and clear modalLocked. */
  function closeModal() { $('#overlay').hidden = true; modalLocked = false; }

  /**
   * Build an HTML progress bar with a 'label cur / max' caption.
   *
   * @param label - caption text (HTML, not escaped)
   * @param cur - current value (negative is shown as 0)
   * @param max - maximum value; 0 gives an empty bar
   * @param cls - CSS class of the fill element (e.g. 'sh', 'hu', 'hu low')
   */
  function bar(label, cur, max, cls, key) {
    const pct = max > 0 ? clamp(cur / max * 100, 0, 100) : 0;
    return '<div class="hp"><div class="lbl"><span>' + label + '</span><span>' + fmt(Math.max(0, cur)) + ' / ' + fmt(max) + '</span></div>' +
      '<div class="track"><div class="' + cls + '"' + (key ? ' data-k="' + key + '"' : '') + ' style="width:' + pct + '%;height:100%"></div></div></div>';
  }

  /**
   * Build a small ship-system meter span (WPN/ENG/CRW) for the battle panes.
   *
   * Gets the 'low' class at 25% or below and a tooltip with the exact percentage.
   *
   * @param label - short system name
   * @param v - system integrity, 0-100
   */
  function sysMeter(label, v) {
    return '<span class="sysm' + (v <= 25 ? ' low' : '') + '" title="' + label + ' ' + Math.round(v) + '%"><b>' + label + '</b><i style="width:' + clamp(v, 0, 100) + '%"></i></span>';
  }

  /**
   * Build the tactical ship-battle modal body for a pirate/patrol fight.
   *
   * Shows the range track (RANGES cells, enemy marker at bt.range), both ships' shields, hull and
   * system meters, the combat log, aim buttons with hit chances, and the action rows. When enc.done
   * it shows the prize screen (prizeHTML) and a Continue button instead (encdeath if the player
   * died, else encclose). Emitted data-act values: bttarget, btfire, btdisable, btclose, btopen,
   * btram, btboard, btdc, btpw, encpay, encdump, enctalk, plus whatever battleItemsHTML adds. Parley
   * options only appear when the player is not the aggressor (enc.aggressor falsy). Reads enc.enemy,
   * enc.npc, enc.bt and enc.me; does not mutate state.
   *
   * @returns HTML string
   */
  function battleHTML() {
    // range track and the two ship panes (shields, hull, systems)
    const e = enc.enemy, npc = enc.npc, bt = enc.bt;
    const patrol = npc && npc.kind === 'patrol';
    const myImg = ship().img, thImg = (SHIPS[e.name] || {}).img;
    const cells = RANGES.map((r, i) => '<div class="btcell' + (i === bt.range ? ' on' : '') + '"><span>' + r + '</span>' +
      (i === bt.range ? (thImg ? '<img src="' + esc(thImg) + '" alt="">' : '<em>◆</em>') : '') + '</div>').join('');
    let h = '<h2>' + esc(enc.title || 'Pirates!') + '</h2><p>' + esc(enc.msg) + '</p>' +
      '<div class="btfield"><div class="btme">' + (myImg ? '<img src="' + esc(myImg) + '" alt="">' : '<em>▲</em>') + '<span>You</span></div>' + cells + '</div>' +
      '<div class="btpanes"><div class="btpane foe"><div class="mono nm">' + esc(npc ? npc.name : e.name) + '</div>' +
      bar('Shields', e.shields, e.shieldsMax, 'sh', 'e-sh') + bar('Hull', e.hull, e.hullMax, 'hu' + (e.hull < e.hullMax * 0.5 ? ' low' : ''), 'e-hu') +
      '<div class="sysrow">' + sysMeter('WPN', e.sys.weapons) + sysMeter('ENG', e.sys.engines) + sysMeter('CRW', e.sys.crew) + '</div></div>' +
      '<div class="btpane"><div class="mono nm">' + esc(S.ship) + '</div>' +
      bar('Shields', enc.me.shields, shieldMax(), 'sh', 'm-sh') + bar('Hull', S.hull, hullMax(), 'hu' + (hullFrac() < 0.4 ? ' low' : ''), 'm-hu') +
      '<div class="sysrow">' + sysMeter('WPN', bt.meSys.weapons) + sysMeter('ENG', bt.meSys.engines) + sysMeter('CRW', bt.meSys.crew) + '</div></div></div>';
    h += '<div class="combatlog">' + (enc.done ? esc(enc.result || '') : bt.log.map(esc).join('<br>') || 'Choose a target and an action.') + '</div>';
    // finished fight: prize screen and Continue button only
    if (enc.done) {
      h += prizeHTML();
      return h + '<div class="actions">' + (enc.dead ? '<button class="btn danger" data-act="encdeath">Continue…</button>' : '<button class="btn go" data-act="encclose">Continue</button>') + '</div>';
    }
    h += '<div class="btlabel">Aim at</div><div class="btaims">' + Object.keys(AREAS).map((k) =>
      '<button class="btn sm' + (bt.target === k ? ' sel' : '') + '" data-act="bttarget" data-area="' + k + '" title="' + esc(AREAS[k].tip) + '">' +
      AREAS[k].label + ' <small>' + Math.round(hitChance(k) * 100) + '%</small></button>').join('') + '</div>';
    // main action row: fire, disable, move between ranges, ram, board
    const can = boardable(), dis = isDisabled(e);
    h += '<div class="actions bt"><button class="btn danger" data-act="btfire">Fire</button>' +
      '<button class="btn amberbtn" data-act="btdisable"' + (dis ? ' disabled' : '') + ' title="' + (partSum('ion') ? 'Ion fire: knocks out engines and guns, never damages the hull.' : 'Weak disabling shots. An ion weapon from an outfitter works far better.') + '">Disable' + (partSum('ion') ? ' ⚡' : '') + '</button>' +
      '<button class="btn" data-act="btclose"' + (bt.range === 0 ? ' disabled' : '') + '>Close in</button>' +
      '<button class="btn" data-act="btopen">' + (bt.range >= 4 ? 'Break away' : 'Open distance') + '</button>' +
      '<button class="btn amberbtn" data-act="btram"' + (bt.range > 1 ? ' disabled' : '') + ' title="Needs Close range or less. Damages both ships.">Ram</button>' +
      '<button class="btn go" data-act="btboard"' + (bt.range !== 0 && !dis ? ' disabled' : '') + ' title="' + (can ? 'Their defences are down: board!' : 'Needs their shields, engines or hull knocked down first.') + '">Board' + ((bt.range === 0 || dis) && can ? ' ✓' : '') + '</button></div>';
    h += '<div class="actions bt2"><span class="note">Damage control:</span><button class="btn sm" data-act="btdc">Repair / seal</button>' +
      '<button class="btn sm" data-act="btpw" data-k="weapons">Power → guns</button><button class="btn sm" data-act="btpw" data-k="shields">Power → shields</button><button class="btn sm" data-act="btpw" data-k="engines">Power → engines</button></div>';
    // consumables, then parley options (only if we did not start the fight)
    h += battleItemsHTML();
    // pay fine/bribe, dump cargo, or talk the pirate down
    if (!enc.aggressor) {
      h += '<div class="actions bt2"><span class="note">Or parley:</span><button class="btn amberbtn" data-act="encpay"' + (S.credits < 1 ? ' disabled' : '') + '>' +
        (patrol ? 'Pay fine ' + cr(fineAmount()) : 'Pay ' + cr(Math.min(bribeAmount(), S.credits))) + '</button>' +
        (patrol ? '' : '<button class="btn" data-act="encdump">Dump half your cargo</button>') +
        (!patrol && skill('diplomacy') >= 3 && !enc.talked ? '<button class="btn go" data-act="enctalk" title="Diplomacy: talk the pirate down.">Talk them down (' + Math.round(100 * talkChance()) + '%)</button>' : '') + '</div>';
    }
    return h;
  }

  /**
   * Render the modal for the current encounter (enc) according to enc.type.
   *
   * Dispatches to battleHTML (pirate), the hail dialog (built inline), distressHTML, abandonedHTML,
   * customsHTML, heistHTML, incidentHTML, brawlHTML, xHTML (exploration), or inline derelict,
   * anomaly and wild-world views, then calls openModal(h, true) so the dialog is locked. Toggles the
   * 'battle' class for pirate and brawl fights. Does nothing if enc is null. Called after every
   * encounter action to refresh the dialog.
   *
   * Hail dialog emits data-act hailaccept, hailinspect, hailnews, hailfine, hailattack, encclose.
   * Derelict/anomaly/wild views emit xstart, encsalvage, encinvestigate, encsearch, encignore,
   * encclose.
   */
  function renderModal() {
    if (!enc) return;
    const cont = '<div class="actions"><button class="btn go" data-act="encclose">Continue</button></div>';
    let h = '';
    // pick the body by encounter type
    if (enc.type === 'pirate') {
      h = battleHTML();
    } else if (enc.type === 'hail') {
      const n = enc.npc;
      const greet = n.kind === 'patrol'
        ? (S.wanted > 0 ? '“Your registry is flagged, Captain. Pay the fine or we do this the hard way.”' : '“Patrol here. Keep your transponder on and your nose clean.”')
        : n.kind === 'miner' ? '“Rocks are paying less every cycle… but the work’s honest. What do you need?”'
          : n.kind === 'pirate' ? '“Easy, Captain. Word is you’re one of ours. Keep it quiet.”'
            : '“Open channel. What can we do for you, Captain?”';
      const PG = { swindler: '“Captain! Fortune smiles on us both today. I have a deal you will not believe.”', thief: '“Just a friendly hello, Captain.”', beggar: '“Captain… please. Anything you can spare.”', barter: '“Credits are tight out here. Care to swap goods?”', shipdealer: '“Nice ship you have there. Ever think about trading up? Or down?”' };
      // greeting by NPC persona, then any trade offer and the action buttons
      const g2 = enc.persona && PG[enc.persona] && n.kind !== 'patrol' ? PG[enc.persona] : greet;
      h = '<h2>' + esc(n.name) + '</h2><p>' + esc(g2) + '</p>';
      if (enc.result) h += '<div class="combatlog" style="color:var(--text)">' + esc(enc.result) + '</div>';
      if (enc.offer) {
        // show the offer compared with the local price
        const o = enc.offer, local = price(o.com);
        const diff = o.dir === 'buy' ? o.unit - local : local - o.unit;
        h += '<div class="box">' + (o.dir === 'buy' ? 'They will <b>buy</b> ' : 'They will <b>sell</b> you ') + o.tons + ' t of <b>' + esc(o.com) + '</b> at ' + cr(o.unit) + '/t (' + cr(o.total) + ' total).' +
          '<div class="note">' + (diff >= 0 ? '<span class="good">' + cr(diff) + '/t better</span>' : '<span class="bad">' + cr(-diff) + '/t worse</span>') + ' than the local price of ' + cr(local) + '.</div></div>';
      }
      h += hailExtraHTML();
      h += '<div class="actions">';
      if (!enc.gone) {
        if (enc.offer) h += '<button class="btn go" data-act="hailaccept">Accept offer</button>';
        if ((enc.offer || enc.ship) && !enc.inspected) h += '<button class="btn" data-act="hailinspect" title="' + (enc.ship ? 'Uses Engineering and luck' : 'Uses Trading and luck') + '">' + (enc.ship ? 'Scan their ship' : 'Inspect the deal') + '</button>';
        if (n.kind !== 'patrol' && !n.newsDone && n.kind !== 'pirate') h += '<button class="btn" data-act="hailnews">Ask for market news</button>';
        if (n.kind === 'patrol' && (S.wanted > 0 || rep(n.fac) <= -30)) h += '<button class="btn amberbtn" data-act="hailfine">Pay fine ' + cr(fineAmount()) + '</button>';
        h += '<button class="btn danger" data-act="hailattack">Attack</button>';
      }
      h += '<button class="btn" data-act="encclose">Close channel</button></div>';
    } else if (enc.type === 'distress') {
      h = distressHTML();
    } else if (enc.type === 'abandoned') {
      h = abandonedHTML();
    } else if (enc.type === 'customs') {
      h = customsHTML();
    } else if (enc.type === 'heist') {
      h = heistHTML();
    } else if (enc.type === 'incident') {
      h = incidentHTML();
    } else if (enc.type === 'brawl') {
      h = brawlHTML();
    // derelict, anomaly and uncharted-world encounters (board/explore or quick pass)
    } else if (enc.type === 'derelict') {
      h = '<h2>Derelict</h2>';
      if (enc.ex) h = xHTML();
      else if (!enc.done) {
        const xs = sysSt(L.sys).xp && sysSt(L.sys).xp['w:' + enc.poi.id], dn = xs ? Object.keys(xs.looted).length : 0;
        h += '<p>A dead hull drifts here, scorched and silent.' + (dn ? ' You have already picked through ' + dn + ' compartment' + (dn > 1 ? 's' : '') + '.' : ' It looks big enough to board and explore.') + '</p>' +
          '<div class="actions"><button class="btn go" data-act="xstart">Board the wreck</button><button class="btn" data-act="encsalvage" title="One quick pass over the outer hull. Faster, safer, thinner pickings.">Strip the hull from outside</button><button class="btn" data-act="encignore">Leave it</button></div>';
      } else h += '<p>' + esc(enc.result) + '</p>' + cont;
    } else if (enc.type === 'anomaly') {
      h = '<h2>Unknown signal</h2>';
      if (!enc.done) {
        h += '<p>A weak, repeating signal with no registered source. Your scanners can’t tell a beacon from a trap.</p>' +
          '<div class="actions"><button class="btn go" data-act="encinvestigate">Investigate</button><button class="btn" data-act="encignore">Leave it</button></div>';
      } else h += '<p>' + esc(enc.result) + '</p>' + cont;
    } else if (enc.type === 'wild') {
      const w = enc.wild, name = enc.obj.n || 'Uncharted world';
      const used = !!sysSt(L.sys).used['p' + enc.obj.id];
      h = '<h2>' + esc(name) + '</h2>';
      if (w && w.img) h += '<img class="planetimg" src="' + esc(w.img) + '" alt="Landscape of ' + esc(name) + '">';
      h += '<p>' + esc((w && w.desc) || 'An uncharted world with no spaceport.') + '</p>';
      if (enc.ex) h = xHTML();
      else if (!enc.done) {
        h += '<div class="actions">' + (used ? '<span class="note">You have already combed this world.</span>' : '<button class="btn go" data-act="xstart">Land and explore</button><button class="btn" data-act="encsearch" title="A quick sweep from orbit. Cheap, low yield.">Quick survey from orbit</button>') +
          '<button class="btn" data-act="encignore">Leave</button></div>';
        if (enc.obj.n) h += stashHTML();
      } else h += '<div class="combatlog" style="color:var(--text)">' + esc(enc.result) + '</div>' + cont;
    }
    // show locked; style as a battle screen for fights
    openModal(h, true);
    $('#modal').classList.toggle('battle', enc.type === 'pirate' || enc.type === 'brawl');
    if (enc.type === 'pirate') battleFx();
  }

  // ---------- Help, About and new game ----------

  /**
   * Open the 'How to play' modal with the full in-game manual.
   *
   * Static text except for the current jump fuel cost (jumpFuel()). Closes via data-act=closemodal.
   * Shown from Settings, and automatically once after the first career begins.
   */
  function helpModal() {
    openModal(
      '<h2>How to play</h2>' +
      '<ul><li><b>Goal:</b> grow your net worth from Hauler to ELITE (25M credits).</li>' +
      '<li><b>Local system:</b> the grid is the system you are in. Click a world, ship, signal or jump point to target it; click empty space to fly there. Arrows/WASD move one cell (Q E Z C for diagonals). Each move is a turn: ships move, time passes, and sixteen turns make a day.</li>' +
      '<li><b>Land</b> on spaceports to trade, refuel, repair and refit. <b>Survey</b> unsettled worlds, <b>mine</b> asteroid fields, <b>salvage</b> derelicts and <b>investigate</b> unknown signals (sensors reach 6 cells).</li>' +
      '<li><b>Ships:</b> traders will talk, trade and share news; patrols watch for wanted pilots; pirates hunt you. Hail with H, attack if you dare — shooting non-pirates makes you wanted.</li>' +
      '<li><b>Leaving:</b> fly to a jump point on the edge of the grid (each points toward its system) and jump. It costs ' + jumpFuel() + ' fuel. The <b>Galaxy map</b> picks destinations and plots routes that fly you there automatically.</li>' +
      '<li><b>Battle:</b> a tactical screen opens when ships fight. Ranges run Contact–Close–Medium–Long–Extreme; accuracy falls with distance. Aim at the <b>Hull</b> to kill, <b>Weapons</b> to blunt their guns, <b>Engines</b> to pin them down, or <b>Crew</b> to thin their boarders. <b>Close in</b> or <b>Open distance</b> costs a turn. <b>Ram</b> from Close range (hurts both ships). <b>Board</b> from Contact once their shields, engines or hull are down: boarding pays more than wreckage. At Extreme range, <b>Break away</b> to escape.</li>' +
      '<li><b>Captain:</b> pick a path and skills when you start. XP from trading, fighting, missions and discoveries levels you up: spend points in the Captain tab. Seven skills (Piloting, Gunnery, Tactics, Diplomacy, Trading, Engineering, Luck) change battles, prices, standing gains, and your odds.</li>' +
      '<li><b>Underworld:</b> ports with a black market have an Underworld tab where a fixer offers smuggling runs, drops and (with pirate standing) heists. They pay well and raise your pirate standing, but smuggled cargo counts as contraband: customs can search you, seize the goods, fine you and cost standing, and every job raises your heat, which makes searches likelier and shuts you out until it cools.</li>' +
      '<li><b>Standing:</b> fourteen powers rule the galaxy and have opinions about each other. Help one and its friends warm to you while its enemies cool. Low standing means higher prices, locked parts, hostile patrols, and refused landings.</li>' +
      '<li><b>Law:</b> patrols shoot pirates in owned space and raiders avoid its depths; lawless regions are where they roam.</li>' +
      '<li><b>Standing:</b> its own tab. Four tiers per faction (Associate 20, Trusted 40, Ally 60, Exalted 85) unlock claimable rewards: money, faction hulls at their shipyards, a unique weapon and a flagship. From Associate on, a faction agent at that faction’s bars offers special high-paying contracts. </li>' +
      '<li><b>Skills in play:</b> Engineering lets you enhance installed parts with spare parts, scrap and circuits (Ship tab, tap a slot: up to +3, +12% each). Diplomacy lets you talk pirates down, and makes crew cheaper to sign. Clicking an entry in the scanner flies you there, or into hail range of a ship.</li>' +
      '<li><b>Cargo hold:</b> the Ship tab lists everything in your hold with Jettison buttons, so you can dump contraband before landing in lawful space or clear room. When you capture a ship, the prize screen lets you move goods into her hold, and taking her carries both holds across.</li>' +
      '<li><b>Buying:</b> everything you buy is in the Port group: Market (goods, fuel, repairs), Outfitter (ship parts and personal gear), Shipyard (ships), Dealers (chemicals, prisoners, scrap), Bar (crew and jobs). The Ship group only manages what you own, and Inventory holds your gear and supplies. Job offers show whether your ship can make the deadline, with fuel stops and a delay allowance.</li>' +
      '<li><b>Inventory tab:</b> sidearms, armour and tools help in brawls and boardings; kits, grenades and EMPs are consumables. Break cargo and wrecks down into materials, then craft in the workshop (relics and forbidden electronics make the best items). Chemicals are sold by dealers: banned ones risk stings and customs searches in lawful space, and heavy use means addiction.</li>' +
      '<li><b>Navigation:</b> use the six buttons above the panel (Scan, Port, Ship, Jobs, Captain, Menu) and their sub-tabs. Double-click a planet to fly there and land; double-click a jump point to jump, a ship to hail it, and any empty cell to fly there (taking off first if you are docked).</li>' +
      '<li><b>Auto-refit:</b> with auto-management on, landing repairs and refuels you automatically whenever you can afford it.</li>' +
      '<li><b>Setbacks:</b> a lost mutiny, an ambush, an arrest or a wrecked ship may leave you alive but stripped of nearly everything, even your ship. Your skills, rank, contacts and buried stashes survive, so keep some money hidden on a barren world. Ironman in Settings makes death final.</li>' +
      '<li><b>Ground fights:</b> your sidearm sets the flow. Fists and melee weapons only reach foes at close quarters (Close in first; unarmed fighters can Grapple). Pistols and carbines shoot best from a distance and can Take cover or Back off. Armed foes shoot as you cross the floor.</li>' +
      '<li><b>Prizes:</b> when you disable or board a ship, a manifest lists her credits, cargo, parts and weapons, gear and crew. Take what fits your hold, storage and bunks; recruit, ransom, release or enslave each survivor.</li>' +
      '<li><b>Contracts:</b> the Jobs button (and the flag chip in the top bar) lists every active contract with its destination, jumps, days left and a colour code: green on schedule, amber tight, red late. Track one to steer by it, or Auto-nav.</li>' +
      '<li><b>Messages:</b> friends, governments you work for, enemies and your own crew write to you. Job offers can be accepted or declined from the inbox; other requests (loans, fuel, tribute, protection, warrants) are yours to grant or refuse. Offers lapse after a few days.</li>' +
      '<li><b>Disabling and capture:</b> the Disable action fires ion weapons that kill engines and guns without hurting the hull. A ship with both dead can be boarded at any range with high odds, and you keep her crew and hull for the prize screen.</li>' +
      '<li><b>Morale:</b> keep the crew paid, fed (Luxury Goods or Food), occasionally on spice, and winning. Slaves from a captured ship hit morale hard. Below 25 for days risks mutiny: fight, talk them down, pay them off, or lose the ship.</li>' +
      '<li><b>Dealings:</b> not everyone in space is a friend. Hails may be honest traders, swindlers (scan the deal first), thieves, beggars, barter partners or ship dealers. After boarding a ship you can strip parts, take the ship, ransom the crew or enslave them (illegal in lawful space; slaves work free but rebel, and can be sold at black markets). Crafting can fail: odds rise with Engineering, luck and practice. Fights give no free money: bruises, cooldowns and fines apply.</li>' +
      '<li><b>Exploring:</b> board a <b>derelict</b> to explore it room by room (limited suit air, locked hatches to cut or hack, hazards, finds, even cryo survivors) or just strip the hull from outside. <b>Land</b> on barren worlds to visit surveying sites the same way. Progress is remembered; come back for what you left. On a barren world you can also <b>bury credits</b> in a stash and dig them up later — prospectors may find it first, lawless space most of all (a vaulted cache cuts the risk). Stashes show as $ on the galaxy map and in the Captain tab.</li>' +
      '<li><b>Fronts:</b> ⚔ war fronts and ☠ pirate fronts on the galaxy map are sectors under constant fighting. Fleets battle there (stray fire hurts), kills and supply runs shift control, and sectors can change hands.</li>' +
      '<li><b>Big ships</b> need a minimum crew (sign on deckhands at the bar), wear down each day, and suffer failures and crew accidents. <b>Auto-management</b> (A, or the Deck tab) posts crew, sets power and spends kits and spare parts for you.</li>' +
      '<li><b>Guidance:</b> the gold flag marks your active contract. <b>Auto-nav</b> (N) flies it for you, <b>Skip turn</b> (Space) passes time.</li>' +
      '<li><b>Bar &amp; contracts:</b> every port has a bar. Patrons offer cargo runs, ferry jobs, surveys and bounties (up to 5 at once). Contract goods use hold space. Deliver by landing at the destination.</li>' +
      '<li><b>Deck &amp; crew:</b> the Deck tab is a top-down plan of your ship. Click a station to repair it, patch breaches, move reactor power and post crew. Hire crew at bars; they cost a daily wage and quit if unpaid.</li>' +
      '<li><b>People:</b> befriend or cross bar patrons: friends help, rivals ambush you. Stranded ships need help (scan first for bait); abandoned ships can be searched, stripped or commandeered.</li>' +
      '<li><b>Ship parts:</b> the Ship tab shows weapon, shield, engine, plating, utility and system slots. Buy parts at planets with an outfitter; better ones need better standing. Parts move to storage when you change ship.</li>' +
      '<li><b>Saves:</b> progress autosaves in this app; use Export save / Import save in the top bar to back up or move a career.</li>' +
      '<li><b>Fuel:</b> refuel at spaceports. With a ramscoop, skim next to a star to gather fuel.</li></ul>' +
      '<div class="actions"><button class="btn go" data-act="closemodal">Got it</button>' +
      (S && S.docked && SYS[S.system].trade && !tutActive() ? '<button class="btn" data-act="tutstart">Start the hands-on tutorial</button>' : '') + '</div>');
  }

  /**
   * Open the Credits and licenses modal (game code licence, Endless Sky and Naev data, sound and
   * music credits).
   */
  function aboutModal() {
    openModal(
      '<h2>Credits &amp; licenses</h2>' +
      '<p>Void Trader’s game code is free software, <b>GPL-3.0-or-later</b>.</p>' +
      '<ul><li><b>Endless Sky</b> (Michael Zahniser &amp; contributors): galaxy map, systems, planets, trade prices, ships, outfits and text — GPL-3+. Ship thumbnails and planet/star sprites are mostly CC-BY-SA 4.0. Planet landscapes carry mixed licenses (public domain, CC0, CC-BY, CC-BY-SA, Unsplash); every image’s author and license is listed in <code>ASSET-CREDITS.csv</code>.</li>' +
      '<li><b>Naev</b> (Edgar Simó-Serra “bobbens” &amp; contributors): commodity descriptions, GPL-3+.</li>' +
      '<li><b>Sound:</b> sound effects are Endless Sky’s public-domain clips (originally from freesound.org). The default music is generated by the game itself. Optional soundtrack files (such as Naev’s) keep their own licenses; see <code>data/music.js</code> and CREDITS.md.</li>' +
      '<li>Elite © Acornsoft / Braben &amp; Bell: this is an unaffiliated homage to its gameplay loop.</li></ul>' +
      '<p class="note">Full notes are in CREDITS.md, and every image’s source, author and license is in ASSET-CREDITS.csv, both in the <a href="https://github.com/' + VT_REPO + '" target="_blank" rel="noopener">source code on GitHub</a>.</p>' +
      '<div class="actions"><button class="btn go" data-act="closemodal">Close</button></div>');
  }

  /**
   * Open the 'Restart?' confirmation modal; its 'Yes' button emits data-act=newgame, which calls
   * newGame().
   */
  function confirmRestart() {
    openModal('<h2>Restart?</h2><p>This erases your current career.</p>' +
      '<div class="actions"><button class="btn danger" data-act="newgame">Yes, restart</button><button class="btn" data-act="closemodal">Cancel</button></div>');
  }

  /**
   * Discard the current career and start over at the intro screen.
   *
   * Cancels route timers and autopilot, replaces S with newState(), re-initialises the world, clears
   * the encounter, puts the ship at the start planet (START_PLANET) in the starting system, resets
   * view state and opens the character-creation intro via showIntro(). Does not save; the new career
   * is saved when beginCareer runs.
   */
  function newGame() {
    clearTimeout(routeTimer); cancelAp();
    S = newState(); worldInit(); enc = null; modalLocked = false;
    selected = S.system; tab = 'market'; mainView = 'system';
    const spot = planetCell(S.system, START_PLANET);
    S.planet = spot.name || START_PLANET;
    enterSystem(S.system, { x: spot.x, y: spot.y });
    closeModal(); applyView(); centerOnShip(true);
    showIntro();
  }

  /**
   * True once the How-to-play modal has been auto-shown this page session (so restarts do not repeat
   * it).
   */
  let welcomed = false;

  // ---------- Tutorial and tips ----------
  //
  // Two kinds of guidance, both drawn as a coach card with a spotlight on the thing to press:
  //
  //   The tutorial (TUT) walks a new captain through a first trade run: read the ship's stats, buy
  //   the cargo a trader tips you off about, pick the destination on the galaxy map, jump, land, sell,
  //   then a look at the bar. Each step waits for the player to really do it (step.done()), so it
  //   teaches by doing. Info steps have Next and Back instead.
  //
  //   Lessons (LESSONS) are short first-time explanations that appear when something happens for
  //   the first time: the first pirate fight, the first contract, the first customs stop, running
  //   low on fuel. Each shows once per career and can be turned off in Settings › Tutorial.
  //
  // Progress lives in S.tut: step (index into TUT, -1 when not running), c0 (credits when the
  // tutorial started, for the profit at the end), com/dest/planet (the planned run), seen (lesson ids
  // already shown), lesson ({id, i} while one is on screen) and tips (lessons on or off). While the
  // tutorial is running up to the sale, pirates and dockside thugs leave the player alone (tutCalm).

  /** The coach card and spotlight elements, created on first use. */
  let coachEl = null, spotEl = null;
  /** Key of what the card currently shows, so it is only rebuilt when the step changes. */
  let coachKey = '';
  /** Tutorial step whose enter() has run. */
  let tutEntered = -1;

  /** True when the tutorial's flight stopped before reaching the destination (nothing is flying the ship). */
  const tutStalled = () => !ap && !S.route.length && S.system !== S.tut.dest && !S.docked && !enc;
  /** True while the main tutorial is running. */
  const tutActive = () => !!(S && S.tut && S.tut.step >= 0 && S.tut.step < TUT.length);
  /** True while the tutorial asks pirates and ambushers to hold off (until the cargo is sold). */
  const tutCalm = () => tutActive() && S.tut.step <= TUT.findIndex((s) => s.id === 'sold');

  /** Is this element on screen and not tucked away in the closed phone panel? */
  function shown(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) return false;
    if (isMob() && !panelOpen && el.closest('.panelcol')) return false;
    if (el.closest('[hidden]')) return false;
    // something else on top of its centre (the phone panel, a dialog)? the coach card doesn't count
    const hit = document.elementFromPoint(clamp(r.left + r.width / 2, 0, innerWidth - 1), clamp(r.top + r.height / 2, 0, innerHeight - 1));
    return !hit || el.contains(hit) || hit.contains(el) || (coachEl && coachEl.contains(hit));
  }

  /** The first matching element that is on screen, or null. */
  const pickShown = (...sels) => { for (const s of sels) { for (const el of document.querySelectorAll(s)) if (shown(el)) return el; } return null; };

  /**
   * The first matching element inside the open panel, scrolled into view if it's off screen
   * (a market row further down, say). Scrolls once per step, so the player can still scroll away.
   */
  let coachScrolled = '';
  function pickScroll(sel) {
    const el = [...document.querySelectorAll(sel)].find((e) => e.isConnected && !e.closest('[hidden]') && !(isMob() && !panelOpen && e.closest('.panelcol')));
    if (!el) return null;
    if (!shown(el) && coachScrolled !== coachKey) { coachScrolled = coachKey; el.scrollIntoView({ block: 'center', behavior: animFull() ? 'smooth' : 'auto' }); }
    return el;
  }

  /**
   * Point at a panel tab: the tab itself when its group is open, else the rail button that opens
   * the group (on a phone, the rail button also opens the panel).
   */
  function tabTarget(t, g) {
    return pickShown('#subtabs [data-tab="' + t + '"]', '#tabs [data-tab="' + t + '"]') || pickShown('#rail [data-g="' + g + '"]');
  }

  /** Screen rectangle of a grid cell in the local-system view (for pointing at a planet). */
  function gridCellRect(x, y) {
    const r = gc.getBoundingClientRect(), c = gview.cell, cw = camWorld();
    const px = r.left + GW / 2 + (x - cw.x) * c, py = r.top + GH / 2 + (y - cw.y) * c;
    if (px < r.left || px > r.right || py < r.top || py > r.bottom || !shown(gc)) return null;
    return { left: px - c * 0.75, top: py - c * 0.75, width: c * 1.5, height: c * 1.5 };
  }

  /** Screen rectangle of a system on the galaxy map. */
  function mapSysRect(name) {
    const s = SYS[name], mc = $('#map');
    if (!s || !shown(mc)) return null;
    const r = mc.getBoundingClientRect(), [x, y] = toScreen(s.x, s.y);
    if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
    return { left: r.left + x - 20, top: r.top + y - 20, width: 40, height: 40 };
  }

  /**
   * Plan the tutorial's trade run from the current port: the commodity and neighbouring system with
   * the best margin today, and a spaceport there to land at. Also records the destination's prices
   * in S.seen, as if a trader had tipped you off, so the galaxy map shows them.
   *
   * @returns true if a run was found
   */
  function tutPlan() {
    const here = SYS[S.system].trade || {};
    let best = null;
    (SYS[S.system].links || []).forEach((n) => {
      const sys = SYS[n];
      if (!sys || !sys.trade || !sys.grid) return;
      const port = sys.grid.objs.find((o) => o.land === 'port');
      if (!port) return;
      Object.keys(here).forEach((c) => {
        if (!sys.trade[c]) return;
        const buyP = price(c), sellP = priceAt(n, c, S.day + 1), gain = sellP - buyP;
        if (gain > 0 && (!best || gain > best.gain)) best = { com: c, dest: n, planet: port.n, buy: buyP, sell: sellP, gain };
      });
    });
    if (!best) return false;
    Object.assign(S.tut, { com: best.com, dest: best.dest, planet: best.planet, buy: best.buy, sell: best.sell });
    const prices = {};
    COM_NAMES.forEach((c) => { if (SYS[best.dest].trade[c]) prices[c] = priceAt(best.dest, c, S.day); });
    if (!S.seen[best.dest]) S.seen[best.dest] = { day: S.day, prices };
    return true;
  }

  /**
   * The tutorial steps, in order. Each has an id, a title, text (a string or function), an optional
   * target (a function returning an element or a screen rectangle to spotlight), an optional enter()
   * run once when the step comes up (e.g. closing the phone panel so the map shows), and either done()
   * (the step completes when it returns true) or info: true (Next and Back buttons).
   */
  const TUT = [
    { id: 'hello', info: true, title: 'Welcome aboard',
      text: () => 'Welcome, ' + esc(S.cap.name) + '. This tutorial walks you through your first trade run: buy cargo here, fly it one jump, and sell it for a profit. It takes a few minutes and you can skip it at any point.' },
    { id: 'stats', info: true, title: 'Your ship at a glance', target: () => $('#stats'),
      text: '<b>Credits</b> are your money. <b>Fuel</b> limits how far you can go: each jump costs some, and spaceports refuel you. <b>Hold</b> is how much cargo fits, and <b>Hull</b> is how much damage you can take.' },
    { id: 'market', title: 'Open the market', target: () => tabTarget('market', 'port'),
      text: () => 'You are docked at ' + esc(S.planet) + '. Open the <b>Market</b> in the Port section to see what it buys and sells.',
      done: () => tab === 'market' && S.docked && shown($('#panel')) },
    { id: 'buy', title: 'Buy cheap', target: () => pickScroll('[data-act="buy"][data-com="' + S.tut.com + '"][data-n="max"]') || tabTarget('market', 'port'),
      text: () => 'A trader at the bar tipped you off: <b>' + esc(S.tut.com) + '</b> costs about <b class="amber">' + fmt(S.tut.buy) + '</b> a ton here and sells for about <b class="amber">' + fmt(S.tut.sell) + '</b> in ' + esc(S.tut.dest) + ', one jump away. Tap <b>Max</b> on its row to fill your hold.',
      done: () => Object.keys(S.cargo).some((c) => S.cargo[c] > 0) },
    { id: 'map', title: 'Pick a destination', target: () => pickShown('[data-view="galaxy"]'),
      text: 'Cargo aboard. Now open the <b>Galaxy map</b>: it shows every system you know, the lanes between them and the prices you have heard.',
      done: () => mainView === 'galaxy' },
    { id: 'select', title: () => 'Find ' + S.tut.dest, target: () => mapSysRect(S.tut.dest),
      // close the phone panel and centre the map between here and the destination so both show
      enter: () => { if (isMob()) setPanel(false); const a = SYS[S.system], d = SYS[S.tut.dest]; view.x = (a.x + d.x) / 2; view.y = (a.y + d.y) / 2; drawMap(); },
      text: () => 'Tap <b>' + esc(S.tut.dest) + '</b> on the map. Its card shows what it pays and how far it is. Drag to pan and pinch or scroll to zoom.',
      done: () => selected === S.tut.dest },
    { id: 'jump', title: 'Jump', target: () => pickShown('[data-act="route"][data-sys="' + S.tut.dest + '"]'),
      text: () => 'Tap <b>Jump</b>. Your ship takes off, flies to the jump point at the edge of the system and jumps to ' + esc(S.tut.dest) + '. It uses a little fuel and a day or two.',
      done: () => S.system === S.tut.dest || S.route.length > 0 },
    { id: 'fly', title: 'Under way',
      enter: () => { if (isMob()) setPanel(false); },
      // if the autopilot was stopped before the jump, point at Auto-nav to carry on
      target: () => (tutStalled() ? pickShown('#navctl [data-act="autonav"]') : shown(gc) ? gc : null),
      text: () => tutStalled() ? 'The autopilot stopped short of the jump. Press <b>Auto-nav</b> to carry on to ' + esc(S.tut.dest) + '.' :
        'This grid is the system you are in. Every move is one turn, and sixteen turns make a day; other ships move when you do. Autopilot is flying you to the jump point. Sit back for a moment.',
      done: () => S.system === S.tut.dest && !ap && !S.route.length },
    { id: 'land', title: () => 'Land on ' + S.tut.planet,
      // the Land button once the planet is targeted, else the planet on the grid, else its scanner row
      target: () => {
        const o = L.objs.find((q) => q.n === S.tut.planet);
        if (!o) return null;
        return pickShown('#acts [data-act="use"][data-id="' + o.id + '"]', '#acts [data-act="flyact"][data-id="' + o.id + '"]', '[data-act="use"][data-id="' + o.id + '"]', '[data-act="flyact"][data-what="use"][data-id="' + o.id + '"]') ||
          gridCellRect(o.x, o.y) || (tab === 'scanner' && pickScroll('[data-act="target"][data-kind="obj"][data-id="' + o.id + '"]')) || tabTarget('scanner', 'scan');
      },
      text: () => 'Welcome to ' + esc(S.tut.dest) + '. Tap <b>' + esc(S.tut.planet) + '</b> on the grid or in the Scan list to target it, then <b>Fly &amp; land</b>. Double-tapping it does both. Tapping empty space flies you anywhere, and the arrow keys or WASD move one cell.',
      done: () => S.docked && S.system === S.tut.dest },
    { id: 'sell', title: 'Sell high', target: () => pickScroll('[data-act="sell"][data-com="' + S.tut.com + '"][data-n="all"]:not([disabled])') || pickScroll('[data-act="sell"][data-n="all"]:not([disabled])') || tabTarget('market', 'port'),
      text: () => 'Docked at ' + esc(S.planet) + '. Open the <b>Market</b> and tap <b>All</b> on your ' + esc(S.tut.com) + ' row to sell the lot.',
      done: () => !COM_NAMES.some((c) => S.cargo[c] > 0) },
    { id: 'sold', info: true, title: 'Profit', target: () => $('#stats'),
      text: () => { const p = S.credits - S.tut.c0; return p > 0 ? 'That run made you <b class="amber">' + fmt(p) + '</b> credits. Prices move with supply and with your own trades: selling a big load pushes the price down, and goods sold back where you bought them go at a loss. Keep an eye on the map.' : 'The price moved against you this time; it happens. Prices drift day to day and react to your own trades, so check the map before you buy.'; } },
    { id: 'bar', title: 'Visit the bar', target: () => tabTarget('bar', 'port'),
      text: 'Trading is one way to earn. The <b>Bar</b> is another: patrons there offer contracts. Open it.',
      done: () => tab === 'bar' && shown($('#panel')) },
    { id: 'jobs', info: true, title: 'Contracts', target: () => pickShown('#panel .feas', '#panel [data-act="accept"]', '#panel'),
      text: 'Each offer shows the pay, the deadline and whether your ship can make it in time. Accept one whenever you like: it appears under <b>Jobs</b>, and <b>Auto-nav</b> flies it for you. Late deliveries pay half.' },
    { id: 'end', info: true, title: 'You have the basics', last: true,
      text: 'From here it is up to you: trade, run contracts, hunt bounties, smuggle, explore. Short tips will pop up the first time you meet a pirate, customs or other firsts. <b>How to play</b> at the top has the full guide, and <b>Menu › Settings</b> lets you replay this tutorial. Fly safe.' },
  ];

  /**
   * First-time lessons. Each has when() (show it now?) and steps like the tutorial's, all info
   * steps. A lesson is shown once per career, only while the tutorial isn't running.
   */
  const LESSONS = {
    fight: {
      when: () => enc && enc.type === 'pirate' && enc.bt && !enc.done,
      steps: [
        { title: 'Your first fight', target: () => pickShown('#modal .btfield'),
          text: 'Pirates. The row above is the <b>range</b>: you on the left, them in their band. Accuracy falls with distance, and some weapons only reach so far. <b>Close in</b> and <b>Open distance</b> move between bands.' },
        { title: 'Aim', target: () => pickShown('#modal .btaims'),
          text: '<b>Aim</b> picks what your shots go for. <b>Hull</b> destroys them, <b>Weapons</b> blunts their guns, <b>Engines</b> stops them running, <b>Crew</b> thins their boarders. The percentage is your chance to hit.' },
        { title: 'Fight or talk', target: () => pickShown('#modal [data-act="btfire"]'),
          text: '<b>Fire</b> shoots at your aim point. <b>Disable</b> uses ion weapons to knock them out without killing, so you can board and take the ship. Outgunned? Pay them off, dump cargo, talk them down, or break away at Extreme range.' },
      ],
    },
    contract: {
      when: () => !enc && S.missions.length > 0,
      steps: [
        { title: 'Contract accepted', target: () => pickShown('#objbar') || tabTarget('missions', 'jobs'),
          text: 'Your contract is tracked here: what to do next and how many days are left. <b>Auto-nav</b> flies it for you. All your contracts are under <b>Jobs</b>, coloured green on schedule, amber tight and red late.' },
      ],
    },
    customs: {
      when: () => enc && enc.type === 'customs' && !enc.done,
      steps: [
        { title: 'Customs', target: () => pickShown('#modal'),
          text: 'Patrols in lawful space search ships for contraband. Submit and they take the goods and fine you; a bribe can make them look away, but failing one makes things worse. Dump illegal cargo before you arrive if you are worried.' },
      ],
    },
    lowfuel: {
      when: () => !enc && !S.docked && S.fuel < jumpFuel() * 2,
      steps: [
        { title: 'Low on fuel', target: () => pickShown('#stats .chip:nth-child(3)', '#stats'),
          text: 'You have fuel for one more jump or less. Land at any spaceport to refuel before you go further. Stranded ships can call for help, but it is slow and costly.' },
      ],
    },
  };

  /** Start (or restart) the tutorial from the current port. Needs to be docked at a spaceport with a market. */
  function tutStart() {
    if (!S || !S.docked || !SYS[S.system].trade || !tutPlan()) { toast('Dock at a spaceport with a market to start the tutorial.'); return; }
    S.tut.step = 0; S.tut.c0 = S.credits; S.tut.lesson = null;
    closeModal(); save(); coachKey = ''; coachTick();
  }

  /** Stop the tutorial. */
  function tutEnd() {
    if (!S || !S.tut) return;
    S.tut.step = -1; coachKey = ''; save(); coachTick();
  }

  /** Go to the next (dir 1) or previous (dir -1) step of whatever the card is showing. */
  function coachStep(dir) {
    if (tutActive()) {
      const s = TUT[S.tut.step];
      if (dir > 0 && s.last) { tutEnd(); toast('Tutorial complete.'); return; }
      S.tut.step = clamp(S.tut.step + dir, 0, TUT.length - 1);
    } else if (S.tut.lesson) {
      const L0 = LESSONS[S.tut.lesson.id];
      S.tut.lesson.i += dir;
      if (S.tut.lesson.i >= L0.steps.length) S.tut.lesson = null;
      else S.tut.lesson.i = Math.max(0, S.tut.lesson.i);
    }
    save(); coachKey = ''; coachTick();
  }

  /**
   * What the coach card should show now: advances completed tutorial steps, starts a due lesson, and
   * returns {key, step, n, of, kind} or null when there's nothing to show. Called every 200 ms.
   */
  function coachNow() {
    if (!S || !S.tut || intro || S.dead) return null;
    if (tutActive()) {
      let s = TUT[S.tut.step];
      while (s.done && s.done()) {                    // skip ahead past anything already done
        S.tut.step++; save();
        if (!tutActive()) return null;
        s = TUT[S.tut.step];
      }
      if (tutEntered !== S.tut.step) { tutEntered = S.tut.step; if (s.enter) s.enter(); }
      return { key: 't' + S.tut.step, step: s, n: S.tut.step + 1, of: TUT.length, kind: 'tut' };
    }
    if (S.tut.lesson) {
      const l = LESSONS[S.tut.lesson.id];
      if (!l || !l.when()) { S.tut.lesson = null; return null; }   // the moment passed
      return { key: 'l' + S.tut.lesson.id + S.tut.lesson.i, step: l.steps[S.tut.lesson.i], n: S.tut.lesson.i + 1, of: l.steps.length, kind: 'lesson' };
    }
    if (!S.tut.tips) return null;
    const id = Object.keys(LESSONS).find((k) => !S.tut.seen.includes(k) && LESSONS[k].when());
    if (!id) return null;
    S.tut.seen.push(id); S.tut.lesson = { id, i: 0 }; save();
    return coachNow();
  }

  /** Build or refresh the coach card and move the spotlight. Runs on a timer and after clicks. */
  function coachTick() {
    const now = coachNow();
    if (!coachEl) {
      coachEl = document.createElement('div'); coachEl.className = 'coach'; coachEl.setAttribute('role', 'dialog'); coachEl.setAttribute('aria-live', 'polite');
      spotEl = document.createElement('div'); spotEl.className = 'coachspot';
      document.body.append(spotEl, coachEl);
    }
    if (!now) { coachEl.hidden = spotEl.hidden = true; coachKey = ''; return; }
    const s = now.step, title = typeof s.title === 'function' ? s.title() : s.title, text = typeof s.text === 'function' ? s.text() : s.text;
    const key = now.key + '|' + text;
    if (key !== coachKey) {
      coachKey = key;
      const info = now.kind === 'lesson' || s.info;
      coachEl.innerHTML = '<div class="coachhead"><b>' + esc(title) + '</b><span>' + (now.of > 1 ? now.n + ' of ' + now.of : '') + '</span></div>' +
        '<p>' + text + '</p><div class="coachbtns">' +
        (now.kind === 'tut' ? '<button class="btn sm ghost" data-act="tutskip">Skip tutorial</button>' : '<button class="btn sm ghost" data-act="tipsoff">No more tips</button>') +
        '<span class="coachgap"></span>' +
        (info && now.n > 1 ? '<button class="btn sm" data-act="coachback">Back</button>' : '') +
        (info ? '<button class="btn sm go" data-act="coachnext">' + (s.last || (now.kind === 'lesson' && now.n === now.of) ? 'Got it' : 'Next') + '</button>' : '<span class="coachwait">Waiting for you…</span>') +
        '</div>';
      coachEl.hidden = false;
      coachEl.classList.remove('in'); void coachEl.offsetWidth; if (animFull()) coachEl.classList.add('in');
    }
    coachPlace(s);
  }

  /**
   * Put the spotlight on the step's target and the card beside it: below or above the target,
   * whichever has room, clamped to the screen. With no target on screen, the card sits at the top
   * centre (bottom on phones).
   */
  function coachPlace(s) {
    let t = s.target ? s.target() : null;
    const r = t && (t.getBoundingClientRect ? t.getBoundingClientRect() : t);
    const vw = innerWidth, vh = innerHeight, pad = 6;
    if (r && r.width) {
      spotEl.hidden = false;
      const big = r.width > vw * 0.7 && r.height > vh * 0.5;        // the whole grid: ring it, don't dim it all
      spotEl.classList.toggle('wide', big);
      Object.assign(spotEl.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    } else spotEl.hidden = true;
    const cw = Math.min(360, vw - 24), ch = coachEl.offsetHeight || 160;
    let x, y;
    if (r && r.width && !(r.width > vw * 0.7 && r.height > vh * 0.5)) {
      x = clamp(r.left + r.width / 2 - cw / 2, 12, vw - cw - 12);
      y = r.bottom + 14 + ch < vh ? r.bottom + 14 : r.top - 14 - ch > 0 ? r.top - 14 - ch : vh - ch - 12;
      // a tall target (the market, the panel) with no room above or below: sit beside it
      if (y + ch > r.top && y < r.bottom) x = r.left > cw + 24 ? r.left - cw - 14 : clamp(r.right + 14, 12, vw - cw - 12);
    } else { x = (vw - cw) / 2; y = isMob() ? vh - ch - 12 : 72; }
    Object.assign(coachEl.style, { left: x + 'px', top: clamp(y, 8, vh - ch - 8) + 'px', width: cw + 'px' });
  }

  setInterval(() => { if (S && S.tut && (tutActive() || S.tut.lesson || S.tut.tips)) coachTick(); }, 200);
  window.addEventListener('resize', () => { coachKey = ''; });

  /**
   * First-career welcome: offers the tutorial instead of the guide. Called once by beginCareer().
   */
  function tutOffer() {
    openModal('<h2>New to Void Trader?</h2><p>A short, hands-on tutorial takes you through your first trade run: buying, the galaxy map, jumping, landing and selling. About five minutes, and you can skip it any time.</p>' +
      '<p class="note">After that, short tips explain things the first time you meet them, like pirates and customs. You can switch them off in Settings.</p>' +
      '<div class="actions"><button class="btn go" data-act="tutstart">Start the tutorial</button><button class="btn" data-act="tutno">No thanks, show me the guide</button></div>');
  }

  /** The Tutorial box in Settings. Emits tutstart, tipsset and tipsreset. */
  function tutorialHTML() {
    const t = S.tut, canStart = S.docked && !!SYS[S.system].trade;
    return '<div class="box"><b>Tutorial</b><div class="note">' + (tutActive() ? 'The tutorial is running.' : 'Replay the hands-on trade-run tutorial from any spaceport.') +
      ' Tips explain things the first time you meet them (' + t.seen.length + ' of ' + Object.keys(LESSONS).length + ' seen).</div><div class="buy">' +
      (tutActive() ? '<button class="btn sm" data-act="tutskip">Stop the tutorial</button>' : '<button class="btn sm" data-act="tutstart"' + (canStart ? '' : ' disabled title="Dock at a spaceport first"') + '>Start the tutorial</button>') +
      '<button class="btn sm" data-act="tipsset">Tips: ' + (t.tips ? 'on' : 'off') + '</button>' +
      (t.seen.length ? '<button class="btn sm" data-act="tipsreset">Show tips again</button>' : '') + '</div></div>';
  }

  // ---------- New-game intro ----------

  /**
   * Character-creation draft, or null when the intro is closed.
   *
   * Shape { name, path, add, starter }: captain name, chosen PATH id, extra skill points added by
   * the player (id -> points), and index into C.STARTERS.
   */
  let intro = null;
  /**
   * Skill points the player may distribute during character creation. Raising it makes starting
   * captains stronger.
   *
   * INTRO_MAX (declared alongside) is the per-skill cap at the start (5).
   */
  const INTRO_FREE = 4, INTRO_MAX = 5;
  /**
   * Return a skill's starting level in the intro: path base value plus points added.
   *
   * @param id - skill id
   */
  const introTotal = (id) => (PATH[intro.path].skills[id] || 0) + (intro.add[id] || 0);
  /** Return how many intro skill points are still unspent (INTRO_FREE minus points added). */
  const introLeft = () => INTRO_FREE - Object.values(intro.add).reduce((t, v) => t + v, 0);

  /**
   * Open the character-creation screen with a random name and the default path and starter ship.
   *
   * Creates the `intro` draft, shows #intro, renders it and switches the music to the menu mood.
   */
  function showIntro() {
    intro = { name: pick(C.FIRST) + ' ' + pick(C.LAST), path: 'merchant', add: {}, starter: 1 };
    $('#intro').hidden = false;
    renderIntro();
    if (window.VTAudio) window.VTAudio.setMood('menu');
  }

  /**
   * Redraw the character-creation screen (#intro) from the `intro` draft, preserving scroll
   * position.
   *
   * Sections: name input (#intro-name), path cards (data-act=ipath), skill allocation with -/+
   * buttons (iskill, data-d=-1/1), starter ship cards (istarter, with price and money left) and the
   * Begin career button (ibegin). Typing in the name field updates intro.name via the 'input'
   * listener without re-rendering.
   */
  function renderIntro() {
    const el = $('#intro'), keep = el.scrollTop;
    const path = PATH[intro.path];
    let h = '<div class="introin"><div class="ititle">VOID TRADER</div><div class="itag">Create your captain. You start with <b class="amber">' + cr(START_CREDITS) + '</b> and a berth at Earth.</div>';
    h += '<h3 class="sec">Name</h3><input id="intro-name" class="nameinput" type="text" maxlength="24" value="' + esc(intro.name) + '" placeholder="Captain name" autocomplete="off">';
    h += '<h3 class="sec">Path</h3><div class="pathgrid">';
    // one card per career path
    C.PATHS.forEach((p) => {
      h += '<button class="pathcard' + (p.id === intro.path ? ' on' : '') + '" data-act="ipath" data-id="' + p.id + '"><b>' + esc(p.name) + '</b><span>' + esc(p.blurb) + '</span>' +
        '<span class="chips">' + Object.keys(p.skills).map((k) => '<em>' + SKILL[k].name + ' ' + p.skills[k] + '</em>').join('') + '</span>' +
        '<span class="perk">' + esc(p.perk) + '</span></button>';
    });
    h += '</div><h3 class="sec">Skills <span class="dim">· ' + introLeft() + ' point' + (introLeft() === 1 ? '' : 's') + ' to spend (max ' + INTRO_MAX + ' each at the start)</span></h3><div class="intro-skills">';
    // skill rows: total = path base + added points, capped at INTRO_MAX
    C.SKILLS.forEach((k) => {
      const t = introTotal(k.id), pips = [];
      for (let i = 0; i < 10; i++) pips.push('<i class="' + (i < t ? 'on' : '') + '"></i>');
      h += '<div class="isk"><div class="sk-head"><b>' + k.name + '</b> <span class="mono">' + t + '</span>' +
        '<span><button class="btn sm" data-act="iskill" data-id="' + k.id + '" data-d="-1"' + ((intro.add[k.id] || 0) > 0 ? '' : ' disabled') + '>−</button>' +
        '<button class="btn sm go" data-act="iskill" data-id="' + k.id + '" data-d="1"' + (introLeft() > 0 && t < INTRO_MAX ? '' : ' disabled') + '>+</button></span></div>' +
        '<div class="pips">' + pips.join('') + '</div><div class="sub">' + esc(k.blurb) + '</div></div>';
    });
    h += '</div><h3 class="sec">Starter ship <span class="dim">· from the Earth shipyard</span></h3><div class="starters">';
    // starter ship choices with stats and credits left after purchase
    C.STARTERS.forEach((st, i) => {
      const s = SHIPS[st.ship], left = START_CREDITS - s.cost;
      h += '<button class="starter' + (i === intro.starter ? ' on' : '') + '" data-act="istarter" data-i="' + i + '">' +
        (s.img ? '<img src="' + esc(s.img) + '" alt="">' : '') + '<b>' + esc(st.ship) + '</b><span class="sub">' + esc(st.role) + '</span>' +
        '<span class="sub">' + esc(st.blurb) + '</span>' +
        '<span class="mono small">Hull ' + fmt(s.hull) + ' · Shields ' + fmt(s.shields) + ' · Weapons ' + s.weapon + ' · Hold ' + s.cargo + ' t · Fuel ' + s.fuel + '</span>' +
        '<span class="mono small">Price ' + cr(s.cost) + ' · <span class="amber">' + cr(left) + ' left</span></span></button>';
    });
    h += '</div><div class="ibegin"><div class="sub">' + esc(intro.name.trim() || 'Captain') + ', ' + esc(path.name) + '. ' + esc(path.perk) + '</div>' +
      '<button class="btn go big" data-act="ibegin">Begin career</button></div></div>';
    // write out and restore scroll
    el.innerHTML = h;
    el.scrollTop = keep;
  }

  /**
   * Finish character creation and start the game with the chosen captain.
   *
   * Builds a fresh S (newState + worldInit), equips the chosen starter ship, deducts its price from
   * START_CREDITS, applies path skills plus added points (clamped 0-10), sets starting standing from
   * the path, fills hull and fuel, places the ship docked at the start planet, adds the first log
   * entry, hides the intro, plays a sound, saves, and opens the help modal the first time. No-op if
   * no intro is open.
   */
  function beginCareer() {
    if (!intro) return;
    clearTimeout(routeTimer); cancelAp();
    const st = C.STARTERS[intro.starter], sh = SHIPS[st.ship];
    S = newState(); worldInit(); enc = null; modalLocked = false;
    S.ship = st.ship; S.slots = makeSlots(st.ship); S.stock = [];
    S.credits = START_CREDITS - sh.cost;
    const sk = baseSkills(intro.path);
    Object.keys(intro.add).forEach((k) => { sk[k] = clamp((sk[k] || 0) + intro.add[k], 0, 10); });
    S.cap = { name: (intro.name || '').trim().slice(0, 24) || 'Captain', path: intro.path, level: 1, xp: 0, points: 0, skills: sk };
    S.rep = Object.assign({}, PATH[intro.path].rep);
    S.hull = hullMax(); S.fuel = sh.fuel;
    selected = S.system; tab = 'market'; mainView = 'system';
    const spot = planetCell(S.system, START_PLANET);
    S.planet = spot.name || START_PLANET;
    enterSystem(S.system, { x: spot.x, y: spot.y });
    updateSeen();
    addLog(S.cap.name + ' the ' + PATH[intro.path].name + ' docks at ' + S.planet + ' in a new ' + S.ship + ' with ' + cr(S.credits) + '. Make it count.');
    $('#intro').hidden = true; intro = null;
    sfx('accept');
    save(); closeModal(); applyView(); centerOnShip(true);
    if (!welcomed) { welcomed = true; tutOffer(); }
  }

  /**
   * Handle live input: the intro name field updates intro.name; the music and effects sliders set
   * VTAudio volumes and update their percentage labels.
   */
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'intro-name' && intro) { intro.name = t.value; return; }
    if (t.id === 'vol-music' || t.id === 'vol-sfx') {
      const v = +t.value / 100, A = window.VTAudio;
      if (A) { if (t.id === 'vol-music') A.setMusic(v); else A.setSfx(v); }
      const lab = document.getElementById(t.id + '-v'); if (lab) lab.textContent = Math.round(v * 100) + '%';
    }
  });

  /**
   * Play a sample effect when the effects volume slider is released so the player can hear the
   * level.
   */
  document.addEventListener('change', (e) => {
    if (e.target.id === 'vol-sfx' && window.VTAudio) window.VTAudio.play('fire');
  });

  // ---------- Toasts ----------

  /** Timeout handle that hides the current toast. */
  let toastTimer = null;

  /**
   * Show a short message in the #toast element for 2.4 seconds, replacing any current one.
   *
   * @param msg - plain text
   */
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ======================================================================
  // 16. CANVAS VIEWS: GALAXY MAP AND SYSTEM GRID
  // Drawing and interaction for the galaxy map and the local-system grid.
  // ======================================================================

  // ---------- Galaxy map ----------

  /** Galaxy-map canvas element (#map). */
  const cv = $('#map');
  /**
   * 2D drawing context of the galaxy-map canvas (cv). The system grid has its own context, gctx.
   */
  const ctx = cv.getContext('2d');
  /**
   * Galaxy-map camera: x,y = world coordinates at the canvas centre, z = zoom (screen pixels per
   * world unit; clamped 0.18-8, default 2.2).
   */
  const view = { x: 0, y: 0, z: 2.2 };   // x,y = world coords at canvas centre
  /**
   * Galaxy-map canvas size in CSS pixels (W by H) and device pixel ratio (DPR), set by resize().
   */
  let W = 0, H = 0, DPR = 1;
  /** Name of the galaxy-map system under the pointer, or null (labelled in drawMap). */
  let hover = null;

  /**
   * Match the galaxy canvas to its CSS size and device pixel ratio, then redraw.
   *
   * Registered on window resize and via ResizeObserver.
   */
  function resize() {
    const r = cv.getBoundingClientRect();
    DPR = window.devicePixelRatio || 1;
    W = r.width; H = r.height;
    cv.width = Math.max(1, Math.round(W * DPR));
    cv.height = Math.max(1, Math.round(H * DPR));
    drawMap();
  }

  /**
   * Convert galaxy world coordinates to canvas pixels using the current view.
   *
   * @returns [sx, sy]
   */
  const toScreen = (x, y) => [(x - view.x) * view.z + W / 2, (y - view.y) * view.z + H / 2];
  /**
   * Convert galaxy canvas pixels to world coordinates (inverse of toScreen).
   *
   * @returns [x, y]
   */
  const toWorld = (sx, sy) => [(sx - W / 2) / view.z + view.x, (sy - H / 2) / view.z + view.y];

  /**
   * Centre the galaxy map on the player's current system and redraw.
   *
   * @param reset - if true, also reset zoom to the default 2.2
   */
  function centerOnShip(reset) {
    const s = SYS[S.system];
    view.x = s.x; view.y = s.y;
    if (reset) view.z = 2.2;
    drawMap();
  }

  /**
   * Redraw the galaxy map canvas.
   *
   * Draws the background grid, hyperlanes (lanes from the current system highlighted), the planned
   * route to the selected system and the route to the active contract, then every on-screen system
   * as a dot coloured by government with rings and labels for: current system, selected system, jump
   * neighbours, war/pirate fronts, buried stashes ($) and contract destinations (animated pulse and
   * flag). Skips drawing if the canvas has no size or there is no state. Also called by the 120 ms
   * pulse timer when contracts exist.
   */
  function drawMap() {
    if (!W || !S) return;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // background grid scrolls with the camera (cells of 100 world units)
    // faint background grid
    ctx.strokeStyle = 'rgba(40,60,100,.18)'; ctx.lineWidth = 1;
    const gs = 100 * view.z;
    const ox = ((W / 2 - view.x * view.z) % gs + gs) % gs, oy = ((H / 2 - view.y * view.z) % gs + gs) % gs;
    ctx.beginPath();
    for (let x = ox; x < W; x += gs) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = oy; y < H; y += gs) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();

    // draw each hyperlane once; lanes touching the current system are brighter
    // lanes
    const here = S.system;
    const stashSet = new Set(Object.values(S.stash || {}).map((t) => t.sys));
    ctx.lineWidth = 1;
    const seenPair = {};
    for (const a in SYS) {
      const [ax, ay] = toScreen(SYS[a].x, SYS[a].y);
      for (const b of SYS[a].links) {
        const k = a < b ? a + '|' + b : b + '|' + a;
        if (seenPair[k]) continue; seenPair[k] = 1;
        const [bx, by] = toScreen(SYS[b].x, SYS[b].y);
        if ((ax < -50 && bx < -50) || (ax > W + 50 && bx > W + 50) || (ay < -50 && by < -50) || (ay > H + 50 && by > H + 50)) continue;
        const isLane = a === here || b === here;
        ctx.strokeStyle = isLane ? 'rgba(77,227,255,.65)' : 'rgba(90,120,170,.28)';
        ctx.lineWidth = isLane ? 1.6 : 1;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
    }
    // dashed route from here to the selected system
    // planned route
    if (selected !== here) {
      const path = plotRoute(here, selected);
      if (path && path.length) {
        ctx.strokeStyle = 'rgba(255,184,77,.95)'; ctx.lineWidth = 2.4; ctx.setLineDash([6, 4]);
        if (animFull()) ctx.lineDashOffset = -performance.now() / 45;
        ctx.beginPath();
        let [px, py] = toScreen(SYS[here].x, SYS[here].y); ctx.moveTo(px, py);
        path.forEach((n) => { const [x, y] = toScreen(SYS[n].x, SYS[n].y); ctx.lineTo(x, y); });
        ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0;
      }
    }
    // thicker dotted route to the active contract's destination
    // contract route + destinations
    const am = activeMission();
    if (am && am.to.sys !== here) {
      const path = plotRoute(here, am.to.sys);
      if (path && path.length) {
        ctx.strokeStyle = 'rgba(255,210,90,.8)'; ctx.lineWidth = 3.2; ctx.setLineDash([2, 6]); ctx.lineCap = 'round';
        ctx.beginPath(); let [px, py] = toScreen(SYS[here].x, SYS[here].y); ctx.moveTo(px, py);
        path.forEach((n) => { const [x, y] = toScreen(SYS[n].x, SYS[n].y); ctx.lineTo(x, y); });
        ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'butt';
      }
    }
    // system dots and their markers; labels depend on zoom and hover/selection
    // nodes
    const r0 = clamp(2 + view.z * 1.1, 2.5, 7);
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    const labelAll = view.z >= 2.2;
    for (const n in SYS) {
      const s = SYS[n];
      const [x, y] = toScreen(s.x, s.y);
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
      const col = govColor(s.gov) || '#8aa';
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, r0, 0, 6.2832); ctx.fill();
      const isHere = n === here, isSel = n === selected, isNb = SYS[here].links.includes(n);
      if (isNb && !isHere) { ctx.strokeStyle = 'rgba(77,227,255,.9)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(x, y, r0 + 3, 0, 6.2832); ctx.stroke(); }
      if (isHere && !mapJump) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r0 + 5 + (animFull() ? Math.sin(performance.now() / 500) * 1.2 : 0), 0, 6.2832); ctx.stroke(); }
      if (isSel) { ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2; ctx.strokeRect(x - r0 - 5, y - r0 - 5, 2 * r0 + 10, 2 * r0 + 10); }
      // pulsing ring and symbol for war/pirate fronts
      const fr = frontAt(n);
      if (fr) {
        const ph2 = (Date.now() / 700) % 1;
        ctx.strokeStyle = 'rgba(255,100,60,' + (0.9 - ph2 * 0.7) + ')'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r0 + 4 + ph2 * 8, 0, 6.2832); ctx.stroke();
        ctx.fillStyle = '#ff8a5d'; ctx.fillText(fr.kind === 'war' ? '⚔' : '☠', x - 5, y + r0 + 12);
      }
      if (stashSet.has(n)) { ctx.save(); ctx.fillStyle = '#ffd25a'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('$', x - r0 - 12, y + 4); ctx.restore(); }
      // contract destination marker and label
      const mhere = S.missions.filter((m) => m.to.sys === n);
      if (mhere.length) {
        const ph = (Date.now() / 900) % 1, isA = am && mhere.some((m) => m.id === am.id);
        ctx.strokeStyle = 'rgba(255,210,90,' + (0.95 - ph * 0.8) + ')'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r0 + 6 + ph * 9, 0, 6.2832); ctx.stroke();
        ctx.fillStyle = '#ffd25a'; ctx.beginPath(); ctx.moveTo(x, y - r0 - 15); ctx.lineTo(x + 5, y - r0 - 8); ctx.lineTo(x, y - r0 - 1); ctx.lineTo(x - 5, y - r0 - 8); ctx.closePath(); ctx.fill();
        if (isA || view.z >= 1.2) { ctx.fillStyle = '#ffd25a'; ctx.fillText('⚑ ' + (mhere.length > 1 ? mhere.length + ' contracts' : mhere[0].title.slice(0, 26)), x + r0 + 8, y - r0 - 8); }
      }
      if (labelAll || isHere || isSel || n === hover || (isNb && view.z >= 1.2)) {
        ctx.fillStyle = isHere ? '#fff' : (isSel ? '#ffb84d' : 'rgba(200,214,235,.85)');
        ctx.fillText(n, x + r0 + 6, y);
      }
    }
    mapJumpDraw(ctx, performance.now());
  }

  /**
   * Find the galaxy system whose dot is nearest to a screen point.
   *
   * @param sx - canvas x in pixels
   * @param sy - canvas y in pixels
   * @param maxPx - maximum distance in pixels
   * @returns system name, or null if none is within range
   */
  function nearestNode(sx, sy, maxPx) {
    let best = null, bd = maxPx * maxPx;
    for (const n in SYS) {
      const [x, y] = toScreen(SYS[n].x, SYS[n].y);
      const d = (x - sx) * (x - sx) + (y - sy) * (y - sy);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  /**
   * Active galaxy-map pointer drag, or null.
   *
   * Shape { x, y, vx, vy, moved }: start pointer position, camera position at start, and whether the
   * pointer has moved more than 4 px (a drag rather than a tap).
   */
  let drag = null;

  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
  });

  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; cv.classList.add('drag'); }
      if (drag.moved) { view.x = drag.vx - dx / view.z; view.y = drag.vy - dy / view.z; drawMap(); }
    } else {
      const h = nearestNode(e.clientX - r.left, e.clientY - r.top, 12);
      if (h !== hover) { hover = h; drawMap(); }
    }
  });

  cv.addEventListener('pointerup', (e) => {
    cv.classList.remove('drag');
    if (Date.now() < pinchBlock) { drag = null; return; }
    if (drag && !drag.moved) {
      const r = cv.getBoundingClientRect();
      const n = nearestNode(e.clientX - r.left, e.clientY - r.top, 16);
      if (n) { selected = n; renderSel(); drawMap(); }
    }
    drag = null;
  });

  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [wx, wy] = toWorld(sx, sy);
    view.z = clamp(view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.18, 8);
    view.x = wx - (sx - W / 2) / view.z; view.y = wy - (sy - H / 2) / view.z;
    drawMap();
  }, { passive: false });

  /**
   * Multiply the galaxy map zoom by a factor (clamped 0.18-8) and redraw. Used by the zoom buttons.
   *
   * @param f - zoom factor
   */
  function zoomBy(f) { view.z = clamp(view.z * f, 0.18, 8); drawMap(); }

  /** On resize, re-apply layout only if the landscape-phone state has flipped. */
  window.addEventListener('resize', resize);

  /** Resize the grid canvas whenever its container changes size. */
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(cv.parentElement);

  // legend
  $('#legend').innerHTML = ['republic', 'syndicate', 'coalition', 'hai', 'wanderer', 'successor', 'bunrodea', 'avgi', 'korath', 'pirate']
    .map((g) => '<span style="--c:' + FAC[g].color + '">' + FAC[g].name + '</span>').join('');

  // ---------- Animation ----------
  //
  // Everything that moves on its own: ships gliding between grid cells instead of jumping, ion
  // trails and engine glow, hyperspace arrivals, sensor pings, mining sparks, animated gunfire,
  // twinkling stars and turning jump rings, the ship flying lanes on the galaxy map, and the UI
  // touches (battle hits, credit count-ups, sliding bars, dialogs and tabs easing in).
  //
  // The player picks a level in Settings › Motion, stored per device (not in the save):
  //   full     everything above
  //   reduced  ships and map markers glide and bars slide, nothing else moves on its own
  //   off      the original instant redraws
  // A device that asks for reduced motion starts at reduced.
  //
  // Game state is never changed here: drawGrid() and drawMap() ask vpos() where to draw a ship this
  // frame, and animFrame() keeps redrawing while something is in motion (always, at a lower rate,
  // on full, for the ambient effects).

  /** localStorage key for the motion level. */
  const ANIM_KEY = 'voidtrader.anim';
  /** Motion levels in the order the Settings button cycles through them. */
  const ANIM_LEVELS = ['full', 'reduced', 'off'];
  /** Current motion level: 'full', 'reduced' or 'off'. */
  let animLevel = (() => {
    try { const v = localStorage.getItem(ANIM_KEY); if (ANIM_LEVELS.includes(v)) return v; } catch (e) { /* private mode */ }
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
  })();
  /** True unless motion is off: ships glide and bars slide. */
  const animOn = () => animLevel !== 'off';
  /** True on full motion: trails, effects, ambient animation and UI motion. */
  const animFull = () => animLevel === 'full';

  /** Time for a ship to cross one cell on a manual move (ms). Autopilot steps take apMs(). */
  const MOVE_MS = 150;
  /** Autopilot step interval (ms): slower with motion on, so the glide reads as flight. */
  const apMs = () => (animOn() ? 95 : 65);
  /** How long an ion trail point lasts (ms). */
  const TRAIL_MS = 950;
  /** Ambient redraw interval on full motion (ms): about 30 frames a second, 15 behind a dialog. */
  const AMBIENT_MS = 33;

  /**
   * Drawn state of each ship on the grid, keyed 'me' or 'npc:<id>': current x, y (cells, fractional),
   * hd (radians), the tween from fx,fy to tx,ty starting at t0 for dur ms (lin = constant speed, used
   * while the autopilot chains steps), born (first drawn, for the fade-in), seen (last drawn), and for
   * the player sc (drawn scale, shrinks when docked).
   */
  const vis = new Map();
  /** Ion trail points per ship key: [{x, y, t}] in cells, newest last. */
  const trails = new Map();
  /** One-off grid effects: {t: 'warp'|'ping'|'sparks', x, y, t0, dur, col}. */
  const gfx = [];
  /** First time each patrol shot (an L.shots entry) was drawn, for the travelling bolt. */
  const shotSeen = new WeakMap();
  /** System the vis and trail state belongs to; a new system clears it. */
  let visSys = null;
  /** Set by drawGrid() when something is mid-motion and the next frame must be drawn. */
  let animBusy = false;
  /** Galaxy-map jump glide: {from, to, t0} while the map marker flies a lane. */
  let mapJump = null;
  /** Time of the last autopilot step, so vpos() can keep chained steps at constant speed. */
  let lastApStep = 0;
  let animRaf = 0, lastAmbient = 0;

  /** Apply the motion level to the page: body.anim-full / anim-reduced / anim-off drive the CSS. */
  function applyAnimClass() {
    ANIM_LEVELS.forEach((l) => document.body.classList.toggle('anim-' + l, l === animLevel));
  }
  applyAnimClass();

  /** Change the motion level, save it on this device and redraw. */
  function setAnimLevel(v) {
    animLevel = ANIM_LEVELS.includes(v) ? v : 'full';
    try { localStorage.setItem(ANIM_KEY, animLevel); } catch (e) { /* private mode */ }
    applyAnimClass();
    vis.clear(); trails.clear(); gfx.length = 0; mapJump = null;
    requestGridDraw(); animKick();
  }

  /** Make sure the animation loop is running (it stops itself when nothing needs it). */
  function animKick() {
    if (!animRaf && animOn() && !document.hidden) animRaf = requestAnimationFrame(animFrame);
  }

  /**
   * One animation frame: redraw the visible view if something is moving, or (on full) at the
   * ambient rate, then schedule the next frame while needed.
   */
  function animFrame(now) {
    animRaf = 0;
    if (!S || !animOn() || document.hidden) return;
    const amb = animFull() && now - lastAmbient >= (enc ? AMBIENT_MS * 2 : AMBIENT_MS);
    if (mainView === 'system') {
      if (animBusy || amb) { lastAmbient = now; drawGrid(); }
    } else if (mapJump || amb) { lastAmbient = now; drawMap(); }
    if (animBusy || mapJump || animFull()) animKick();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastAmbient = 0; animKick(); } });

  /**
   * Where to draw a ship this frame. Starts a glide when its cell changes and eases its heading
   * toward the new one; snaps on moves of more than two cells (landing, teleports, a new system).
   *
   * @param key - 'me' or 'npc:<id>'
   * @param x - real cell x
   * @param y - real cell y
   * @param hd - real heading (radians)
   * @param now - frame time (ms)
   * @returns the vis entry (x, y, hd are what to draw; a is the fade-in alpha)
   */
  function vpos(key, x, y, hd, now) {
    let v = vis.get(key);
    if (!v) { v = { x, y, hd: hd || 0, fx: x, fy: y, tx: x, ty: y, t0: now, dur: 1, born: now, last: now, sc: 1 }; vis.set(key, v); }
    if (v.tx !== x || v.ty !== y) {
      if (Math.max(Math.abs(x - v.x), Math.abs(y - v.y)) > 2.5) { v.x = v.fx = v.tx = x; v.y = v.fy = v.ty = y; v.dur = 1; v.t0 = now; trails.delete(key); }
      else {
        // chained autopilot steps glide at constant speed: each step lasts as long as the gap since the
        // last one (a touch longer, so the ship never stops between cells while the turn is processed)
        const gap = now - v.t0;
        v.fx = v.x; v.fy = v.y; v.tx = x; v.ty = y; v.lin = now - lastApStep < 260;
        v.dur = v.lin ? (gap > 40 && gap < 260 ? gap : apMs()) * 1.08 : MOVE_MS;
        // the glide starts from where the ship was last drawn, at the time it was drawn there, so the
        // first frame of the new step already moves
        v.t0 = v.lin ? Math.max(v.last, now - 34) : now;
      }
    }
    const k = clamp((now - v.t0) / v.dur, 0, 1), e = v.lin ? k : 1 - (1 - k) * (1 - k);
    v.x = v.fx + (v.tx - v.fx) * e; v.y = v.fy + (v.ty - v.fy) * e;
    const d = ((((hd || 0) - v.hd) % 6.2832) + 9.4248) % 6.2832 - 3.1416;
    v.hd += Math.abs(d) < 0.01 ? d : d * Math.min(1, (now - v.last) / 1000 * 14);
    v.a = clamp((now - v.born) / 280, 0, 1);
    v.moving = k < 1;
    v.last = v.seen = now;
    if (v.moving || Math.abs(d) >= 0.01 || v.a < 1) animBusy = true;
    return v;
  }

  /** Start a one-off grid effect at cell (x, y). Full motion only. */
  function animFx(t, x, y, dur, col) {
    if (!animFull()) return;
    gfx.push({ t, x, y, t0: performance.now(), dur, col });
    animKick();
  }

  /** Clear per-system animation state when the grid shows a different system. */
  function animSystem() {
    if (L && visSys !== L.sys) { vis.clear(); trails.clear(); gfx.length = 0; visSys = L.sys; }
  }

  /** Forget ships that haven't been drawn for two seconds (gone from sensors or destroyed). */
  function animPrune(now) {
    vis.forEach((v, k) => { if (now - v.seen > 2000) { vis.delete(k); trails.delete(k); } });
  }

  /**
   * Add a point to a ship's ion trail, behind its engines, while it moves. Full motion only.
   *
   * @param key - ship key
   * @param v - its vis entry
   * @param back - distance from the centre to the engines, in cells
   */
  function trailPush(key, v, back, now) {
    if (!animFull()) return;
    let tr = trails.get(key);
    if (!tr) { tr = []; trails.set(key, tr); }
    while (tr.length && now - tr[0].t > TRAIL_MS) tr.shift();
    if (!v.moving) return;
    const x = v.x - Math.cos(v.hd) * back, y = v.y - Math.sin(v.hd) * back, l = tr[tr.length - 1];
    if (!l || Math.hypot(l.x - x, l.y - y) > 0.04) tr.push({ x, y, t: now });
  }

  /**
   * Draw a ship's ion trail: a soft wide glow and a bright core, both fading and thinning with age.
   * Drawn additively so crossing trails brighten.
   */
  function trailDraw(ctx, key, col, sx, sy, c, now) {
    const tr = trails.get(key);
    if (!tr || tr.length < 2) return;
    if (now - tr[tr.length - 1].t < TRAIL_MS) animBusy = true;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.strokeStyle = col;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < tr.length; i++) {
        const f = 1 - (now - tr[i].t) / TRAIL_MS;
        if (f <= 0) continue;
        ctx.globalAlpha = pass ? f * 0.85 : f * 0.22;
        ctx.lineWidth = (pass ? 0.07 : 0.26) * c * (0.35 + 0.65 * f);
        ctx.beginPath(); ctx.moveTo(sx(tr[i - 1].x), sy(tr[i - 1].y)); ctx.lineTo(sx(tr[i].x), sy(tr[i].y)); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Engine glow at a ship's stern: bright and flickering under way, a faint ember at rest. */
  function engineGlow(ctx, px, py, v, back, col, c, now) {
    if (!animFull()) return;
    const ex = px - Math.cos(v.hd) * back * c, ey = py - Math.sin(v.hd) * back * c;
    const f = v.moving ? 0.75 + 0.25 * Math.sin(now / 37 + px) : 0.28 + 0.06 * Math.sin(now / 400 + px);
    const r = c * (v.moving ? 0.34 : 0.2);
    const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, r);
    g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = f * (v.a == null ? 1 : v.a);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ex, ey, r, 0, 6.2832); ctx.fill();
    ctx.restore();
  }

  /**
   * Draw the one-off effects and drop finished ones:
   *   warp    hyperspace arrival: streaks rushing in, a flash and an expanding ring
   *   ping    sensor sweep out to sensor range
   *   sparks  mining debris flying out of a field
   */
  function fxDraw(ctx, sx, sy, c, now) {
    for (let i = gfx.length - 1; i >= 0; i--) {
      const f = gfx[i], k = (now - f.t0) / f.dur;
      if (k >= 1) { gfx.splice(i, 1); continue; }
      animBusy = true;
      const px = sx(f.x), py = sy(f.y);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      if (f.t === 'warp') {
        const e = 1 - (1 - k) * (1 - k);
        ctx.strokeStyle = '#bfefff'; ctx.lineCap = 'round';
        for (let s = 0; s < 36; s++) {
          const a = hash('w' + s) * 6.2832, d0 = c * (1.2 + hash('wd' + s) * 7) * (1 - e), len = c * (0.6 + hash('wl' + s) * 2.4) * (1 - e);
          ctx.globalAlpha = (1 - k) * 0.8; ctx.lineWidth = 1 + hash('ww' + s) * 1.6;
          ctx.beginPath(); ctx.moveTo(px + Math.cos(a) * d0, py + Math.sin(a) * d0); ctx.lineTo(px + Math.cos(a) * (d0 + len), py + Math.sin(a) * (d0 + len)); ctx.stroke();
        }
        if (k > 0.35) {
          const q = (k - 0.35) / 0.65;
          ctx.globalAlpha = (1 - q) * 0.9; ctx.lineWidth = 2.5; ctx.strokeStyle = f.col || '#4de3ff';
          ctx.beginPath(); ctx.arc(px, py, c * (0.4 + q * 2.2), 0, 6.2832); ctx.stroke();
          const g = ctx.createRadialGradient(px, py, 0, px, py, c * 1.1);
          g.addColorStop(0, 'rgba(220,250,255,' + (1 - q) * 0.9 + ')'); g.addColorStop(1, 'rgba(77,227,255,0)');
          ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, c * 1.1, 0, 6.2832); ctx.fill();
        }
      } else if (f.t === 'ping') {
        ctx.globalAlpha = (1 - k) * 0.5; ctx.strokeStyle = '#4de3ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px, py, c * (0.5 + k * (SCAN_RANGE + 0.5 - 0.5)), 0, 6.2832); ctx.stroke();
      } else if (f.t === 'sparks') {
        for (let s = 0; s < 22; s++) {
          const a = hash('sp' + s + f.t0) * 6.2832, sp = 0.5 + hash('sv' + s + f.t0) * 1.6, r = c * sp * (1 - (1 - k) * (1 - k));
          ctx.globalAlpha = 1 - k; ctx.fillStyle = s % 3 ? (f.col || '#ffcf8a') : '#fff4d6';
          ctx.beginPath(); ctx.arc(px + Math.cos(a) * r, py + Math.sin(a) * r, 1.2 + (1 - k) * 1.6, 0, 6.2832); ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  /**
   * Draw a patrol shot. With motion on, a bolt flies from shooter to target and ends in an impact
   * flash, then the shot is gone; with motion off, the original static line for one turn.
   *
   * @returns nothing; uses shotSeen to time each shot from its first frame
   */
  function shotDraw(ctx, sh, sx, sy, c, now) {
    const ax = sx(sh.ax), ay = sy(sh.ay), bx = sx(sh.bx), by = sy(sh.by);
    if (!animFull()) {
      ctx.strokeStyle = BOLT_COL; ctx.lineWidth = 2.5; ctx.shadowColor = BOLT_COL; ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,200,120,.8)'; ctx.beginPath(); ctx.arc(bx, by, c * 0.22, 0, 6.2832); ctx.fill();
      return;
    }
    if (!shotSeen.has(sh)) shotSeen.set(sh, now);
    const k = (now - shotSeen.get(sh)) / 520;
    if (k >= 1) return;
    animBusy = true;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    if (k < 0.45) {
      const h = k / 0.45, t = Math.max(0, h - 0.35);
      ctx.strokeStyle = BOLT_COL; ctx.lineWidth = 3; ctx.globalAlpha = 0.95;
      ctx.beginPath(); ctx.moveTo(ax + (bx - ax) * t, ay + (by - ay) * t); ctx.lineTo(ax + (bx - ax) * h, ay + (by - ay) * h); ctx.stroke();
    } else {
      const q = (k - 0.45) / 0.55, r = c * (0.15 + q * 0.5);
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, r);
      g.addColorStop(0, 'rgba(255,240,200,' + (1 - q) + ')'); g.addColorStop(1, 'rgba(255,140,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bx, by, r, 0, 6.2832); ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Galaxy map: glide the "you are here" marker along the lane after a jump, with a short trail.
   * Called by drawMap() last; returns quietly when there's no jump in progress.
   */
  function mapJumpDraw(ctx, now) {
    if (!mapJump) return;
    const k = (now - mapJump.t0) / 700;
    if (k >= 1 || !SYS[mapJump.from] || !SYS[mapJump.to]) { mapJump = null; return; }
    const [ax, ay] = toScreen(SYS[mapJump.from].x, SYS[mapJump.from].y), [bx, by] = toScreen(SYS[mapJump.to].x, SYS[mapJump.to].y);
    const e = k * k * (3 - 2 * k), x = ax + (bx - ax) * e, y = ay + (by - ay) * e, t = Math.max(0, e - 0.3);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    ctx.strokeStyle = '#4de3ff'; ctx.globalAlpha = 0.6; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(ax + (bx - ax) * t, ay + (by - ay) * t); ctx.lineTo(x, y); ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = '#e8fbff'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.2832); ctx.fill();
    ctx.restore();
  }

  // ----- UI motion (CSS does the moving; these only start it) -----

  /** Last header values, so renderStats() can count credits up or down and slide the bars. */
  const uiPrev = { credits: null, bars: {} };

  /**
   * Slide bars from their previous width to the new one. Each bar element needs a data-k key unique
   * on the page; the first render of a key just records it.
   */
  function slideBars(root) {
    if (!animOn() || !root) return;
    root.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k, w = el.style.width, old = uiPrev.bars[k];
      uiPrev.bars[k] = w;
      if (old == null || old === w) return;
      el.style.transition = 'none'; el.style.width = old;
      void el.offsetWidth;
      el.style.transition = ''; el.style.width = w;
    });
  }

  /** Count the header's credit figure from its previous value to the new one, flashing up or down. */
  function countCredits() {
    const el = document.querySelector('#stats .cr'), from = uiPrev.credits, to = S.credits;
    uiPrev.credits = to;
    if (!el || from == null || from === to || !animFull()) return;
    el.classList.remove('up', 'down'); void el.offsetWidth; el.classList.add(to > from ? 'up' : 'down');
    const t0 = performance.now(), dur = Math.min(900, 300 + Math.log10(Math.abs(to - from) + 1) * 110);
    const step = (now) => {
      const k = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
      if (el.isConnected) el.textContent = fmt(Math.round(from + (to - from) * e));
      if (k < 1 && el.isConnected && uiPrev.credits === to) requestAnimationFrame(step);
    };
    el.textContent = fmt(from);
    requestAnimationFrame(step);
  }

  /** Last panel tab drawn, so a new tab can ease in. */
  let lastPanelTab = null;

  /** Ease the side panel's content in when the tab changes (not on routine refreshes). */
  function panelIn(el) {
    if (tab === lastPanelTab) return;
    lastPanelTab = tab;
    if (!animFull()) return;
    el.classList.remove('tabin'); void el.offsetWidth; el.classList.add('tabin');
  }

  /**
   * Battle screen effects, run after each battle render. Compares the shields and hull of both ships
   * and the range with the previous render, then: fires a beam at whoever lost shields or hull, shakes
   * and flashes their pane, floats the damage taken above it, and slides the enemy ship to its new
   * range band. The snapshot lives on the encounter (enc._fx).
   */
  function battleFx() {
    const m = $('#modal'), e = enc && enc.enemy;
    if (!e || !enc.bt) return;
    const now = { es: e.shields, eh: e.hull, ms: enc.me.shields, mh: S.hull, r: enc.bt.range };
    const was = enc._fx; enc._fx = now;
    if (!was) ['e-sh', 'e-hu', 'm-sh', 'm-hu'].forEach((k) => { delete uiPrev.bars[k]; });
    slideBars(m);
    if (!was || !animFull()) return;
    const field = m.querySelector('.btfield'), me = m.querySelector('.btme img, .btme em'), foe = m.querySelector('.btcell.on img, .btcell.on em');
    const panes = m.querySelectorAll('.btpane');
    // the enemy slides from its old range band to the new one
    if (was.r !== now.r && foe) {
      const cells = m.querySelectorAll('.btcell'), from = cells[was.r], to = cells[now.r];
      if (from && to) {
        const dx = from.getBoundingClientRect().left - to.getBoundingClientRect().left;
        foe.animate([{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.7,.2,1)' });
      }
    }
    const hit = (pane, dmgSh, dmgHu, fromEl, toEl, col) => {
      if (dmgSh <= 0 && dmgHu <= 0) return;
      if (field && fromEl && toEl) {
        const fr = field.getBoundingClientRect(), a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
        const ax = a.left + a.width / 2 - fr.left, ay = a.top + a.height / 2 - fr.top, bx = b.left + b.width / 2 - fr.left, by = b.top + b.height / 2 - fr.top;
        const beam = document.createElement('i');
        beam.className = 'beam'; beam.style.cssText = 'left:' + ax + 'px;top:' + ay + 'px;width:' + Math.hypot(bx - ax, by - ay) + 'px;transform:rotate(' + Math.atan2(by - ay, bx - ax) + 'rad);--c:' + col;
        field.appendChild(beam);
        setTimeout(() => beam.remove(), 600);
        toEl.animate([{ filter: 'brightness(2.2)' }, { filter: 'none' }], { duration: 380, delay: 140 });
      }
      if (pane) {
        pane.classList.remove('hit'); void pane.offsetWidth; pane.classList.add('hit');
        const f = document.createElement('span');
        f.className = 'dmg'; f.textContent = (dmgHu > 0 ? '−' + fmt(Math.round(dmgHu)) + ' hull' : '') + (dmgSh > 0 ? (dmgHu > 0 ? '  ' : '') + '−' + fmt(Math.round(dmgSh)) + ' shields' : '');
        pane.appendChild(f);
        setTimeout(() => f.remove(), 1100);
      }
    };
    hit(panes[0], was.es - now.es, was.eh - now.eh, me, foe, '#4de3ff');
    hit(panes[1], was.ms - now.ms, was.mh - now.mh, foe, me, '#ff6a5a');
    if (was.mh - now.mh > 0) m.animate([{ transform: 'translate(3px,-2px)' }, { transform: 'translate(-3px,2px)' }, { transform: 'translate(2px,1px)' }, { transform: 'none' }], { duration: 260 });
  }

  // ---------- System grid view ----------

  /** System-grid canvas element (#grid), the local-system view. */
  const gc = $('#grid');
  /** 2D drawing context of the system-grid canvas. */
  const gctx = gc.getContext('2d');
  /** System-grid camera settings: cell = pixels per grid cell (default 46). */
  const gview = { cell: 46 };
  /**
   * System-grid canvas size in CSS pixels (GW by GH) and device pixel ratio (GD), set by gResize().
   */
  let GW = 0, GH = 0, GD = 1;
  /** Grid cell {x, y} under the mouse, or null; used for the hover tooltip. */
  let ghover = null, gmouse = null;
  /** Cache of loaded Image objects keyed by source URL, filled by getImg(). */
  const imgs = {};
  /**
   * Ring colour for each NPC ship kind on the system grid (warship, pirate, patrol, merchant, miner,
   * stranded, abandoned).
   */
  const NPC_COL = { warship: '#ff9a4d', pirate: '#ff5d5d', patrol: '#5aa9ff', merchant: '#7be08a', miner: '#ffb84d', stranded: '#ffd25a', abandoned: '#9aa4b8' };

  /**
   * Return a cached, fully loaded image for a URL, starting the load if needed.
   *
   * When the image finishes loading it requests a grid redraw.
   *
   * @param src - image URL (may be falsy)
   * @returns the Image, or null if not given or not loaded yet
   */
  function getImg(src) {
    if (!src) return null;
    let im = imgs[src];
    if (!im) { im = new Image(); im.onload = requestGridDraw; im.src = src; imgs[src] = im; }
    return im.complete && im.naturalWidth ? im : null;
  }

  /** True while a grid redraw is already scheduled for the next animation frame. */
  let gPending = false;

  /**
   * Schedule drawGrid() on the next animation frame; repeated calls in the same frame are merged.
   * Use this instead of calling drawGrid() directly.
   */
  function requestGridDraw() {
    if (gPending) return;
    gPending = true;
    requestAnimationFrame(() => { gPending = false; drawGrid(); });
  }

  setInterval(() => {                                   // pulse contract markers
    if (S && S.missions && S.missions.length && !document.hidden) { if (mainView === 'system') requestGridDraw(); else drawMap(); }
  }, 120);

  /** Match the grid canvas to its CSS size and device pixel ratio, then request a redraw. */
  function gResize() {
    const r = gc.getBoundingClientRect();
    GD = window.devicePixelRatio || 1;
    GW = r.width; GH = r.height;
    gc.width = Math.max(1, Math.round(GW * GD));
    gc.height = Math.max(1, Math.round(GH * GD));
    requestGridDraw();
  }

  /**
   * Return the grid camera centre in grid cells: the ship position plus the cam offset.
   *
   * @returns { x, y }
   */
  const camWorld = () => {
    const v = animOn() && vis.get('me'), b = v || S.pos;
    return { x: b.x + cam.x, y: b.y + cam.y };
  };

  /**
   * Convert a grid-canvas pixel position to the integer grid cell under it.
   *
   * @param sx - canvas x in pixels
   * @param sy - canvas y in pixels
   * @returns { x, y } cell coordinates (system centre is 0,0)
   */
  function cellAt(sx, sy) {
    const c = gview.cell, cw = camWorld();
    return { x: Math.round((sx - GW / 2) / c + cw.x), y: Math.round((sy - GH / 2) / c + cw.y) };
  }

  /**
   * Fixed list of 150 background stars for the grid view: { x, y } as 0-1 fractions, r = size, a =
   * alpha. Generated from hash() so they are the same every run; drawn with parallax by drawGrid.
   */
  const BG_STARS = [];

  for (let i = 0; i < 150; i++) BG_STARS.push({ x: hash('sx' + i), y: hash('sy' + i), r: 0.4 + hash('sr' + i) * 1.1, a: 0.25 + hash('sa' + i) * 0.6 });

  /**
   * Angle in radians (about 50 degrees clockwise from east) at which ship art points its nose;
   * subtracted from the heading when rotating sprites in drawShipIcon.
   */
  const SPRITE_NOSE = 0.87;

  /**
   * Draw a ship sprite on the grid, rotated to its heading.
   *
   * Falls back to a small dot if the image is not loaded yet.
   *
   * @param src - image URL
   * @param px - centre x in canvas pixels
   * @param py - centre y in canvas pixels
   * @param size - longest side in pixels
   * @param hd - heading in radians (0 = east)
   */
  function drawShipIcon(src, px, py, size, hd) {
    const im = getImg(src);
    if (!im) {
      gctx.fillStyle = '#cfe'; gctx.beginPath(); gctx.arc(px, py, size * 0.25, 0, 6.2832); gctx.fill();
      return;
    }
    const r = im.naturalWidth / im.naturalHeight;
    const w = r >= 1 ? size : size * r, h = r >= 1 ? size / r : size;
    gctx.save();
    gctx.translate(px, py); gctx.rotate(hd - SPRITE_NOSE);
    gctx.drawImage(im, -w / 2, -h / 2, w, h);
    gctx.restore();
  }

  /**
   * Redraw the local-system grid canvas.
   *
   * Layers, back to front: parallax stars, the system square and its grid, orbit rings, sensor range
   * circle, asteroid fields / derelicts / anomalies (the latter two only once discovered),
   * stars/planets/moons/stations with port/survey rings and names, jump points, contract markers and
   * guidance arrow, autopilot path, visible NPC ships, patrol gunfire, the player's ship, the target
   * reticle and a hover tooltip. Read-only: it does not change game state. Does nothing without a
   * canvas size, S or L. Normally called through requestGridDraw().
   */
  function drawGrid() {
    if (!GW || !S || !L) return;
    // where the player's ship is drawn this frame (gliding between cells when motion is on)
    const now = performance.now(), full = animFull();
    animBusy = false; animSystem(); animPrune(now);
    const me = animOn() ? vpos('me', S.pos.x, S.pos.y, S.hd, now) : { x: S.pos.x, y: S.pos.y, hd: S.hd, a: 1, sc: 1 };
    const ctx = gctx, c = gview.cell, cw = camWorld();
    const sx = (x) => GW / 2 + (x - cw.x) * c;
    const sy = (y) => GH / 2 + (y - cw.y) * c;
    ctx.setTransform(GD, 0, 0, GD, 0, 0);
    ctx.fillStyle = '#03050a'; ctx.fillRect(0, 0, GW, GH);

    // background stars drift at 18% of camera movement
    // parallax stars
    BG_STARS.forEach((st) => {
      const px = (((st.x * GW * 3 - cw.x * c * 0.18) % GW) + GW) % GW;
      const py = (((st.y * GH * 3 - cw.y * c * 0.18) % GH) + GH) % GH;
      ctx.fillStyle = 'rgba(190,210,255,' + (full ? st.a * (0.72 + 0.28 * Math.sin(now / (700 + st.r * 900) + st.x * 40)) : st.a) + ')';
      ctx.fillRect(px, py, st.r, st.r);
    });

    // the playable square (half-size L.B cells) and its grid lines
    // system area
    const B = L.B, x0 = sx(-B - 0.5), y0 = sy(-B - 0.5), w = (2 * B + 1) * c;
    ctx.fillStyle = '#060b17'; ctx.fillRect(x0, y0, w, w);
    ctx.strokeStyle = 'rgba(60,90,140,.22)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 2 * B + 1; i++) {
      const gx = x0 + i * c, gy = y0 + i * c;
      ctx.moveTo(gx, y0); ctx.lineTo(gx, y0 + w);
      ctx.moveTo(x0, gy); ctx.lineTo(x0 + w, gy);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(77,227,255,.35)'; ctx.lineWidth = 1.5; ctx.strokeRect(x0, y0, w, w);

    // orbit rings
    ctx.strokeStyle = 'rgba(90,130,200,.13)'; ctx.lineWidth = 1;
    L.objs.forEach((o) => {
      if (o.par !== undefined || o.t === 'star') return;
      const r = Math.hypot(o.x, o.y) * c;
      if (r < c) return;
      ctx.beginPath(); ctx.arc(sx(0), sy(0), r, 0, 6.2832); ctx.stroke();
    });

    // dashed circle showing sensor range (SCAN_RANGE cells)
    // scan range
    ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(77,227,255,.18)';
    ctx.beginPath(); ctx.arc(sx(me.x), sy(me.y), (SCAN_RANGE + 0.5) * c, 0, 6.2832); ctx.stroke();
    ctx.setLineDash([]);

    // points of interest; fields always visible, others only if discovered
    // asteroid fields, derelicts, anomalies
    const st = sysSt(L.sys);
    L.pois.forEach((p) => {
      const px = sx(p.x), py = sy(p.y);
      if (p.t === 'field') {
        const left = fieldLeft(p);
        ctx.fillStyle = left > 0 ? 'rgba(170,150,120,.85)' : 'rgba(110,105,100,.55)';
        for (let i = 0; i < 11; i++) {
          const a = hash(p.id + L.sys + 'a' + i) * 6.2832 + (full ? now / (9000 + i * 1300) : 0), rr = Math.sqrt(hash(p.id + L.sys + 'r' + i)) * 1.15 * c;
          const s = 1.5 + hash(p.id + L.sys + 's' + i) * 3.2;
          ctx.beginPath(); ctx.arc(px + Math.cos(a) * rr, py + Math.sin(a) * rr, s, 0, 6.2832); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(200,180,140,.25)'; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(px, py, 1.3 * c, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
      } else if (st.disc[p.id]) {
        const used = !!st.used[p.id];
        ctx.save(); ctx.translate(px, py);
        if (p.t === 'derelict') {
          ctx.rotate(-0.5); const hc = used ? '#4a5060' : '#8d97ab', dk = used ? '#2c313c' : '#4b5365';
          ctx.fillStyle = hc; ctx.beginPath();
          ctx.moveTo(-c * 0.42, 0); ctx.lineTo(-c * 0.18, -c * 0.17); ctx.lineTo(c * 0.12, -c * 0.12); ctx.lineTo(c * 0.2, -c * 0.02); ctx.lineTo(c * 0.02, c * 0.04); ctx.lineTo(-c * 0.06, c * 0.18); ctx.lineTo(-c * 0.3, c * 0.14); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = dk; ctx.lineWidth = 1.2; ctx.stroke();
          ctx.beginPath(); ctx.moveTo(-c * 0.18, -c * 0.17); ctx.lineTo(-c * 0.1, 0); ctx.lineTo(-c * 0.3, c * 0.14); ctx.moveTo(-c * 0.1, 0); ctx.lineTo(c * 0.02, c * 0.04); ctx.stroke();
          ctx.fillStyle = dk; ctx.fillRect(c * 0.27, -c * 0.12, c * 0.07, c * 0.05); ctx.fillRect(c * 0.2, c * 0.14, c * 0.05, c * 0.05); ctx.fillRect(c * 0.34, c * 0.06, c * 0.04, c * 0.04);
        } else {
          ctx.rotate(Math.PI / 4); ctx.strokeStyle = used ? '#5a4a70' : '#c08bff'; ctx.lineWidth = 2;
          ctx.strokeRect(-c * 0.22, -c * 0.22, c * 0.44, c * 0.44);
        }
        ctx.restore();
        if (p.t === 'anomaly' && !used && full) {
          const g = ctx.createRadialGradient(px, py, 0, px, py, c * 0.6), q = 0.25 + 0.2 * Math.sin(now / 500);
          g.addColorStop(0, 'rgba(192,139,255,' + q + ')'); g.addColorStop(1, 'rgba(192,139,255,0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, c * 0.6, 0, 6.2832); ctx.fill();
        }
        if (p.t === 'anomaly' && !used) { ctx.fillStyle = '#c08bff'; ctx.font = 'bold 13px ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', px, py); }
      }
    });

    // stars first so planets draw over them; ring marks spaceport (solid) or survey world (dashed)
    // celestial objects
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const order = L.objs.slice().sort((a, b) => (a.t === 'star' ? 0 : 1) - (b.t === 'star' ? 0 : 1));
    order.forEach((o) => {
      const px = sx(o.x), py = sy(o.y);
      if (px < -60 || px > GW + 60 || py < -60 || py > GH + 60) return;
      const size = o.t === 'star' ? c * 2.6 : o.t === 'moon' ? c * 0.95 : o.t === 'station' ? c * 1.05 : c * 1.55;
      const im = getImg(o.sp);
      if (o.t === 'star') {
        const cr = size * 0.95 * (full ? 1 + 0.05 * Math.sin(now / 1100) : 1);
        const g = ctx.createRadialGradient(px, py, 0, px, py, cr);
        g.addColorStop(0, 'rgba(255,230,150,.35)'); g.addColorStop(1, 'rgba(255,200,100,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, cr, 0, 6.2832); ctx.fill();
      }
      if (im) {
        const r = im.naturalWidth / im.naturalHeight;
        ctx.drawImage(im, px - (r >= 1 ? size : size * r) / 2, py - (r >= 1 ? size / r : size) / 2, r >= 1 ? size : size * r, r >= 1 ? size / r : size);
      } else {
        ctx.fillStyle = '#7a8aa8'; ctx.beginPath(); ctx.arc(px, py, size * 0.35, 0, 6.2832); ctx.fill();
      }
      if (o.land === 'port') { ctx.strokeStyle = 'rgba(77,227,255,.7)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(px, py, size / 2 + 3, 0, 6.2832); ctx.stroke(); }
      else if (o.land === 'wild') { ctx.strokeStyle = 'rgba(255,184,77,.6)'; ctx.lineWidth = 1.2; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.arc(px, py, size / 2 + 3, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]); }
      if (o.n && o.t !== 'star') {
        ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
        ctx.fillStyle = o.land === 'port' ? '#bfeeff' : o.land === 'wild' ? '#ffd9a0' : 'rgba(200,214,235,.8)';
        ctx.fillText(o.n, px, py + size / 2 + 11);
      }
    });

    // jump rings coloured by destination government, with an arrow and label
    // jump points
    L.jumps.forEach((j) => {
      const px = sx(j.x), py = sy(j.y);
      const col = govColor(SYS[j.to].gov) || '#8aa';
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, c * 0.34, 0, 6.2832); ctx.stroke();
      ctx.globalAlpha = 0.45;
      if (full) { ctx.setLineDash([c * 0.32, c * 0.2]); ctx.lineDashOffset = -now / 60; }
      ctx.beginPath(); ctx.arc(px, py, c * 0.5, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
      if (full) { ctx.setLineDash([]); ctx.lineDashOffset = 0; }
      const a = Math.atan2(j.y, j.x);
      ctx.fillStyle = col;
      ctx.save(); ctx.translate(px, py); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(c * 0.18, 0); ctx.lineTo(-c * 0.08, -c * 0.13); ctx.lineTo(-c * 0.08, c * 0.13); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillStyle = 'rgba(210,225,245,.9)';
      const inward = Math.abs(j.y) >= L.B ? (j.y > 0 ? -1 : 1) : 0;
      const lx = Math.abs(j.x) >= L.B && inward === 0 ? (j.x > 0 ? px - c * 0.5 : px + c * 0.5) : px;
      ctx.textAlign = Math.abs(j.x) >= L.B && inward === 0 ? (j.x > 0 ? 'right' : 'left') : 'center';
      ctx.fillText(j.to, lx, inward === 0 ? py : py + inward * (c * 0.7));
      ctx.textAlign = 'center';
    });

    // contract targets are pulsing rings; the active one gets a guide line and arrow when not docked
    // contract guidance: markers on targets, guide line + arrow from your ship
    const gm = activeMission();
    const phase = (Date.now() / 900) % 1;
    S.missions.forEach((m) => {
      const sp = missionSpot(m); if (!sp) return;
      const px = sx(sp.x), py = sy(sp.y), act = gm && gm.id === m.id;
      ctx.strokeStyle = 'rgba(255,210,90,' + (act ? 0.95 - phase * 0.7 : 0.5) + ')'; ctx.lineWidth = act ? 2.5 : 1.5;
      ctx.beginPath(); ctx.arc(px, py, c * (0.9 + (act ? phase * 0.35 : 0)), 0, 6.2832); ctx.stroke();
      ctx.fillStyle = '#ffd25a'; ctx.font = 'bold 11px ui-monospace, monospace'; ctx.textAlign = 'center';
      ctx.fillText('⚑ ' + (m.type === 'bounty' ? 'BOUNTY' : m.type === 'explore' ? 'SURVEY' : 'DELIVER'), px, py - c * 1.05);
    });
    if (gm && !S.docked) {
      const g = missionGuide(gm);
      if (g) {
        const px = sx(g.x), py = sy(g.y), mx0 = sx(me.x), my0 = sy(me.y);
        if (g.kind === 'jump') {
          ctx.strokeStyle = 'rgba(255,210,90,' + (0.95 - phase * 0.7) + ')'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(px, py, c * (0.7 + phase * 0.4), 0, 6.2832); ctx.stroke();
          ctx.fillStyle = '#ffd25a'; ctx.font = 'bold 11px ui-monospace, monospace'; ctx.textAlign = 'center';
          ctx.fillText('⚑ to ' + gm.to.sys, px, py - c * 1.0);
        }
        const dd = Math.hypot(px - mx0, py - my0);
        if (dd > c * 1.8) {
          ctx.strokeStyle = 'rgba(255,210,90,.35)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 7]);
          ctx.beginPath(); ctx.moveTo(mx0, my0); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]);
          const a = Math.atan2(py - my0, px - mx0), ar = c * 1.25;
          ctx.save(); ctx.translate(mx0 + Math.cos(a) * ar, my0 + Math.sin(a) * ar); ctx.rotate(a);
          ctx.fillStyle = '#ffd25a'; ctx.beginPath(); ctx.moveTo(c * 0.28, 0); ctx.lineTo(-c * 0.14, -c * 0.2); ctx.lineTo(-c * 0.14, c * 0.2); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      }
    }

    // remaining autopilot waypoints
    // autopilot path preview
    if (ap) {
      ctx.strokeStyle = 'rgba(255,184,77,.7)'; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(sx(me.x), sy(me.y));
      for (let i = ap.i; i < ap.path.length; i++) ctx.lineTo(sx(ap.path[i].x), sy(ap.path[i].y));
      ctx.stroke(); ctx.setLineDash([]);
    }

    // NPCs within sensor range, with a '!' for hostile ships ready to fire
    // other ships
    // (with motion on each glides between cells, leaving an ion trail in its own colour)
    L.npcs.forEach((n) => {
      if (cheb(n, S.pos) > SCAN_RANGE) return;
      const col = NPC_COL[n.kind] || '#ccc', key = 'npc:' + n.id;
      const v = animOn() ? vpos(key, n.x, n.y, n.hd, now) : { x: n.x, y: n.y, hd: n.hd, a: 1 };
      const px = sx(v.x), py = sy(v.y);
      if (full) { trailPush(key, v, 0.3, now); trailDraw(ctx, key, col, sx, sy, c, now); engineGlow(ctx, px, py, v, 0.3, col, c, now); }
      ctx.globalAlpha = v.a;
      ctx.strokeStyle = col; ctx.lineWidth = n.hostile && n.cool <= 0 ? 2.5 : 1.5;
      ctx.beginPath(); ctx.arc(px, py, c * 0.46, 0, 6.2832); ctx.stroke();
      drawShipIcon((SHIPS[n.ship] || {}).img, px, py, c * 0.78, v.hd);
      ctx.globalAlpha = 1;
      if (n.hostile && n.cool <= 0) {
        ctx.fillStyle = col; ctx.font = 'bold 11px ui-monospace, monospace';
        ctx.fillText('!', px + c * 0.42, py - c * 0.42);
      }
    });

    // patrol gunfire
    (L.shots || []).forEach((sh) => {
      if (S.ticks - sh.t > 1) return;
      const seen = cheb({ x: sh.bx, y: sh.by }, S.pos) <= SCAN_RANGE || cheb({ x: sh.ax, y: sh.ay }, S.pos) <= SCAN_RANGE;
      if (!seen) return;
      shotDraw(ctx, sh, sx, sy, c, now);
    });

    // your ship
    // (it settles smaller onto the planet when it lands and lifts off at full size)
    const mx = sx(me.x), my = sy(me.y);
    if (animOn()) {
      const goal = S.docked ? 0.62 : 1, d = goal - me.sc;
      me.sc += Math.abs(d) < 0.005 ? d : d * Math.min(1, 0.2 * (now - (me.scT || now)) / 16);
      me.scT = now;
      if (Math.abs(goal - me.sc) > 0.004) animBusy = true;
    }
    if (full && !S.docked) { trailPush('me', me, 0.3, now); }
    if (full) { trailDraw(ctx, 'me', '#4de3ff', sx, sy, c, now); if (!S.docked) engineGlow(ctx, mx, my, me, 0.3 * me.sc, '#4de3ff', c, now); }
    ctx.strokeStyle = S.docked ? 'rgba(255,255,255,.35)' : '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(mx, my, c * 0.5 * me.sc, 0, 6.2832); ctx.stroke();
    drawShipIcon(ship().img, mx, my, c * 0.85 * me.sc, me.hd);

    // one-off effects: hyperspace arrival, sensor ping, mining sparks
    if (gfx.length) fxDraw(ctx, sx, sy, c, now);

    // corner brackets on the selected target, then the hover tooltip
    // target reticle
    const t = getTarget();
    if (t) {
      const tv = t.kind === 'npc' && animOn() && vis.get('npc:' + t.n.id), tx = sx(tv ? tv.x : t.x), ty = sy(tv ? tv.y : t.y), r = c * 0.62, k = c * 0.22;
      ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => {
        ctx.beginPath();
        ctx.moveTo(tx + a * r, ty + b * (r - k)); ctx.lineTo(tx + a * r, ty + b * r); ctx.lineTo(tx + a * (r - k), ty + b * r);
        ctx.stroke();
      });
    }

    // hover tooltip
    if (ghover && gmouse) {
      const pk = pickAt(ghover.x, ghover.y);
      let label = null;
      if (pk) {
        const save = tgt; tgt = pk; const tt = getTarget(); tgt = save;
        if (tt) label = tt.name + (tt.kind === 'obj' && tt.o.land === 'port' ? ' · spaceport' : tt.kind === 'obj' && tt.o.land === 'wild' ? ' · survey' : '');
      }
      if (label) {
        ctx.font = '12px ui-monospace, Menlo, Consolas, monospace';
        const tw = ctx.measureText(label).width + 12;
        const bx = clamp(gmouse.x + 12, 4, GW - tw - 4), by = clamp(gmouse.y + 14, 4, GH - 26);
        ctx.fillStyle = 'rgba(10,18,34,.92)'; ctx.fillRect(bx, by, tw, 22);
        ctx.strokeStyle = '#245a85'; ctx.lineWidth = 1; ctx.strokeRect(bx, by, tw, 22);
        ctx.fillStyle = '#d6e2f5'; ctx.textAlign = 'left'; ctx.fillText(label, bx + 6, by + 11); ctx.textAlign = 'center';
      }
    }
    if (animBusy || full) animKick();
  }

  /**
   * Pointer state for the system grid canvas (gc): gdrag and lastTap.
   *
   * gdrag is the in-progress press/drag ({x, y} start in client px, cx/cy camera position at start,
   * moved flag), or null when no button is down. lastTap is the previous completed click ({kind, id,
   * t}) used to detect a double-click within 450 ms on the same target.
   */
  let gdrag = null, lastTap = null;

  /**
   * Begin a possible grid drag: capture the pointer and record the start position and camera offset
   * in gdrag.
   */
  gc.addEventListener('pointerdown', (e) => {
    gc.setPointerCapture(e.pointerId);
    gdrag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  });

  /**
   * Track the mouse over the grid. While pressed, pan the camera once movement exceeds 5 px (cam is
   * in cells, so px deltas are divided by gview.cell). Otherwise update the hovered cell (ghover)
   * and request a redraw.
   */
  gc.addEventListener('pointermove', (e) => {
    const r = gc.getBoundingClientRect();
    gmouse = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (gdrag) {
      const dx = e.clientX - gdrag.x, dy = e.clientY - gdrag.y;
      if (Math.abs(dx) + Math.abs(dy) > 5) { gdrag.moved = true; gc.classList.add('drag'); }
      if (gdrag.moved) { cam.x = gdrag.cx - dx / gview.cell; cam.y = gdrag.cy - dy / gview.cell; requestGridDraw(); }
    } else if (S && L) {
      const h = cellAt(gmouse.x, gmouse.y);
      if (!ghover || h.x !== ghover.x || h.y !== ghover.y) { ghover = h; requestGridDraw(); }
    }
  });

  /** Clear hover and mouse position when the pointer leaves the grid canvas, then redraw. */
  gc.addEventListener('pointerleave', () => { ghover = null; gmouse = null; requestGridDraw(); });

  /**
   * Handle a click or tap on the system grid.
   *
   * Ignored if the press turned into a drag, during a pinch (pinchBlock), when there is no game, or
   * during an encounter. On mobile an open panel is closed instead. A click on an object, jump
   * point, NPC or POI sets the scan target (tgt); a double-click on the same target means 'go': take
   * off if docked, fly there with flyTo, and act on arrival (land, jump, hail or just arrive). A
   * click on empty ground clears the target and flies to that cell; while docked it only toasts a
   * hint unless double-clicked. Always ends with renderAll().
   */
  gc.addEventListener('pointerup', (e) => {
    gc.classList.remove('drag');
    const wasDrag = gdrag && gdrag.moved;
    gdrag = null;
    if (Date.now() < pinchBlock) return;
    if (wasDrag || !S || !L || enc) return;
    if (isMob() && panelOpen) { setPanel(false); return; }
    const r = gc.getBoundingClientRect();
    const cell = cellAt(e.clientX - r.left, e.clientY - r.top);
    const pk = pickAt(cell.x, cell.y);
    const now = Date.now();
    const key = pk || { kind: 'cell', id: cell.x + ',' + cell.y };
    const dbl = !!lastTap && lastTap.kind === key.kind && String(lastTap.id) === String(key.id) && now - lastTap.t < 450;
    lastTap = dbl ? null : { kind: key.kind, id: key.id, t: now };
    // double-click always means "go": take off if needed, then fly there and act on arrival
    const going = () => { if (S.docked) { takeoff(true); if (S.docked) return false; } stopAll(); return true; };
    if (pk) {
      tgt = pk;
      if (dbl) {
        if (pk.kind === 'obj') {
          const o = L.objs.find((q) => q.id === +pk.id);
          if (o && (o.land === 'port' || o.land === 'wild') && !(S.docked && S.planet === o.n)) { if (going()) { if (cheb(o, S.pos) <= 1) useLandable(o); else flyTo(o.x, o.y, () => useLandable(o)); } }
          else if (o && !o.land && !S.docked) { stopAll(); flyTo(o.x, o.y); }
        } else if (pk.kind === 'jump') { const j = L.jumps.find((q) => q.to === pk.id); if (j && going()) flyTo(j.x, j.y, () => doJump(pk.id)); }
        else if (pk.kind === 'npc') { const n = L.npcs.find((q) => q.id === +pk.id); if (n) hailNpc(n); }
        else if (pk.kind === 'poi') { const p = L.pois.find((q) => q.id === pk.id); if (p && going()) flyTo(p.x, p.y); }
      }
      renderAll(); return;
    }
    tgt = null;
    if (!inB(cell.x, cell.y)) { renderAll(); return; }
    if (S.docked) {
      if (dbl) { if (going()) flyTo(cell.x, cell.y); }
      else toast('Double-click to take off and fly there.');
      renderAll(); return;
    }
    stopAll();
    flyTo(cell.x, cell.y);
    renderAll();
  });

  /**
   * Mouse-wheel zoom on the grid: scales gview.cell (px per cell) by 12% per notch, clamped to
   * 22-96.
   */
  gc.addEventListener('wheel', (e) => {
    e.preventDefault();
    gview.cell = clamp(gview.cell * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 22, 96);
    requestGridDraw();
  }, { passive: false });

  /**
   * Multiply the grid cell size by a factor, clamped to 22-96 px, and redraw.
   *
   * @param f - zoom multiplier (>1 zooms in)
   */
  function gridZoom(f) { gview.cell = clamp(gview.cell * f, 22, 96); requestGridDraw(); }

  /** Reset the grid camera offset to the origin and redraw. */
  function gridCenter() { cam.x = 0; cam.y = 0; requestGridDraw(); }

  // ======================================================================
  // 17. LAYOUT AND INPUT
  // Responsive phone layout, the icon rail, touch gestures, and the global click
  // dispatcher that routes every data-act.
  // ======================================================================

  // ---------- Responsive layout, icon rail and touch ----------

  /**
   * MediaQueryList that decides phone layout: width <= 820px, or a short landscape viewport (height
   * <= 520px). applyMob() reads its .matches and is re-run when it changes.
   */
  const MOBQ = window.matchMedia('(max-width: 820px), (max-height: 520px) and (orientation: landscape)');
  /** Return true when the body currently has the 'mob' (phone layout) class. */
  const isMob = () => document.body.classList.contains('mob');
  /**
   * Whether the side panel is open over the map in phone layout. Meaningless on desktop, where the
   * panel is always visible.
   */
  let panelOpen = false;

  /**
   * Definition of the icon rail groups.
   *
   * Each entry has id, label, tabs (the panel tab ids shown as sub-tabs when the group is selected;
   * the first is the default) and icon (inner SVG markup for a 24x24 viewBox). Read by groupOf,
   * railTap, railBadges and renderRail.
   */
  const RAIL = [
    { id: 'scan', label: 'Scan', tabs: ['scanner'], icon: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 12l6-5"/>' },
    { id: 'port', label: 'Port', tabs: ['market', 'outfitter', 'shipyard', 'dealers', 'underworld', 'bar', 'planet'], icon: '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/>' },
    { id: 'ship', label: 'Ship', tabs: ['ship', 'deck', 'gear'], icon: '<path d="M12 3l5 11-5-2-5 2z"/><path d="M8 21l4-5 4 5"/>' },
    { id: 'jobs', label: 'Jobs', tabs: ['missions', 'comms'], icon: '<path d="M5 21V4"/><path d="M5 5h12l-2 4 2 4H5"/>' },
    { id: 'standing', label: 'Standing', tabs: ['standing'], icon: '<path d="M12 3l2.6 5.6 6 .8-4.4 4.2 1.1 6L12 16.7 6.7 19.6l1.1-6L3.4 9.4l6-.8z"/>' },
    { id: 'cap', label: 'Captain', tabs: ['captain', 'log'], icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>' },
    { id: 'menu', label: 'Menu', tabs: ['settings'], icon: '<path d="M4 7h16M4 12h16M4 17h16"/>' }
  ];

  /** Map from panel tab id to its display label, used for the sub-tab buttons. */
  const TAB_LABEL = { underworld: 'Underworld', standing: 'Standing', outfitter: 'Outfitter', dealers: 'Dealers', missions: 'Contracts', comms: 'Messages', scanner: 'Scanner', market: 'Market', bar: 'Bar', shipyard: 'Shipyard', planet: 'Planet', ship: 'Ship', deck: 'Deck', gear: 'Inventory', captain: 'Captain', log: 'Log', settings: 'Settings' };
  /**
   * Find the RAIL group that contains a tab id, falling back to the first group (Scan).
   *
   * @param t - tab id
   * @returns the RAIL entry
   */
  const groupOf = (t) => RAIL.find((r) => r.tabs.includes(t)) || RAIL[0];
  /**
   * Remembers the last tab shown in each rail group (keyed by group id), so tapping a group returns
   * to where you were.
   */
  const lastTab = {};
  /**
   * Which side the icon rail sits on, 'left' or 'right'. Loaded from localStorage
   * ('voidtrader.rail') at start-up and changed by setRailSide().
   */
  let railSide = 'right';

  try { railSide = localStorage.getItem('voidtrader.rail') === 'left' ? 'left' : 'right'; } catch (e) { /* storage unavailable */ }

  /**
   * Sync the body classes and DOM placement with the current viewport.
   *
   * Toggles the mob, land (landscape phone), rail-left and panel-open classes, moves the #rail
   * element between the main layout (phone) and the panel column (desktop), and if a game is loaded
   * re-renders tabs and, on the next frame, resizes the canvases and re-renders the panel. Called at
   * boot, on media-query change, orientation change, resize across the landscape threshold, and by
   * setRailSide.
   */
  function applyMob() {
    const m = MOBQ.matches;
    document.body.classList.toggle('mob', m);
    document.body.classList.toggle('land', m && window.innerWidth > window.innerHeight);
    document.body.classList.toggle('rail-left', railSide === 'left');
    document.body.classList.toggle('panel-open', m && panelOpen);
    { const rail = $('#rail'), pc = document.querySelector('.panelcol'), main = document.querySelector('main.layout');
      if (rail && pc && main) { if (m) { if (rail.parentElement !== main) main.appendChild(rail); } else if (rail.parentElement !== pc) pc.insertBefore(rail, $('#subtabs')); } }
    if (S) { renderTabs(); requestAnimationFrame(() => { gResize(); resize(); renderPanel(); }); }
  }

  /**
   * Handle a tap on a rail group button.
   *
   * On phone, tapping the active group while the panel is open closes it. Otherwise it switches to
   * the group's last-used tab (or its first; the Port group opens Market even while undocked), opens
   * the panel and re-renders it. Triggered by data-act="rail".
   *
   * @param gid - RAIL group id
   */
  function railTap(gid) {
    const grp = RAIL.find((r) => r.id === gid); if (!grp) return;
    if (isMob() && panelOpen && groupOf(tab) === grp) { setPanel(false); return; }
    tab = lastTab[gid] && grp.tabs.includes(lastTab[gid]) ? lastTab[gid] : (gid === 'port' && !S.docked ? 'market' : grp.tabs[0]);
    setPanel(true); renderPanel();
  }

  /**
   * Open or close the phone side panel and refresh the tab/rail buttons.
   *
   * @param open - true to open
   */
  function setPanel(open) { panelOpen = !!open; document.body.classList.toggle('panel-open', isMob() && panelOpen); renderTabs(); }

  /**
   * Compute the notification dot state for each rail group.
   *
   * Scan is red when a hostile, ready-to-fire NPC is within 8 cells. Ship is red when hull is under
   * 50%, otherwise amber for damage, undermanning, low morale or injured crew. Jobs is amber on
   * mission alerts or unread messages; Standing when a reward is claimable; Captain when there are
   * unspent skill points.
   *
   * @returns object keyed by group id with '', 'amber' or 'red'
   */
  function railBadges() {
    const hostile = !!(L && !S.docked && L.npcs.some((n) => n.hostile && n.cool <= 0 && cheb(n, S.pos) <= 8));
    return {
      scan: hostile ? 'red' : '',
      port: '',
      ship: (hullFrac() < 0.5 || damaged() || manning() < 1 || morale() < 35 || (S.crew || []).some((c) => c.hp < 40)) ? (hullFrac() < 0.5 ? 'red' : 'amber') : '',
      jobs: missionAlert() || (unreadMsgs() ? 'amber' : ''),
      standing: claimable() ? 'amber' : '',
      cap: S.cap.points > 0 ? 'amber' : '',
      menu: ''
    };
  }

  /**
   * Rebuild the icon rail buttons and the sub-tab bar for the current tab.
   *
   * Records the current tab in lastTab, emits one data-act="rail" button per group (with data-g,
   * badge dot, and 'dim' for Port while undocked) and, in #subtabs, one data-tab button per tab of
   * the active group plus a data-act="railclose" button. The Underworld tab only appears when docked
   * at a black-market port; port tabs are dimmed when undocked.
   */
  function renderRail() {
    const rail = $('#rail'), sub = $('#subtabs');
    if (!rail || !S) return;
    lastTab[groupOf(tab).id] = tab;
    const cur = groupOf(tab), bad = railBadges();
    rail.innerHTML = RAIL.map((r) => '<button class="rbtn' + ((!isMob() || panelOpen) && r === cur ? ' on' : '') + (r.id === 'port' && !S.docked ? ' dim' : '') + '" data-act="rail" data-g="' + r.id + '" aria-label="' + r.label + '" title="' + r.label + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true">' + r.icon + '</svg><span>' + r.label + '</span><i class="dot ' + (bad[r.id] === 'amber' ? 'amber ' : '') + (bad[r.id] ? 'show' : '') + '"></i></button>').join('') + '<div class="rspace"></div>';
    sub.classList.toggle('single', cur.tabs.length === 1);
    sub.innerHTML = cur.tabs.filter((t) => t !== 'underworld' || (S.docked && blackMarket())).map((t) => '<button class="tab' + (PORT_TABS.includes(t) && !S.docked ? ' dim' : '') + '" role="tab" data-tab="' + t + '" aria-selected="' + (t === tab) + '">' + TAB_LABEL[t] + '</button>').join('') +
      '<button class="sclose" data-act="railclose" aria-label="Close panel">✕</button>';
  }

  /**
   * Set the rail side (left or right), persist it to localStorage and re-apply layout.
   *
   * @param side - 'left' or anything else for right
   */
  function setRailSide(side) {
    railSide = side === 'left' ? 'left' : 'right';
    try { localStorage.setItem('voidtrader.rail', railSide); } catch (e) { /* storage unavailable */ }
    applyMob(); renderPanel();
  }

  /**
   * Timestamp (ms) until which grid taps are ignored. Set by addPinch while a two-finger pinch is
   * active and shortly after, so a pinch does not register as a click.
   */
  let pinchBlock = 0;

  /**
   * Add two-finger pinch zoom to a canvas.
   *
   * Tracks active pointers with capture-phase listeners. When two are down, zoom is the starting
   * zoom times the ratio of current to starting finger distance. While pinching it pushes pinchBlock
   * forward.
   *
   * @param canvas - target canvas element
   * @param getZ - returns the current zoom value
   * @param setZ - applies a new zoom value (caller clamps and redraws)
   */
  function addPinch(canvas, getZ, setZ) {
    const pts = new Map(); let d0 = 0, z0 = 1;
    const dist2 = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
    canvas.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { d0 = dist2(); z0 = getZ(); pinchBlock = Date.now() + 400; } }, true);
    canvas.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && d0 > 0) { pinchBlock = Date.now() + 400; setZ(z0 * dist2() / d0); }
    }, true);
    const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; };
    canvas.addEventListener('pointerup', (e) => { const was = pts.size >= 2 || Date.now() < pinchBlock; up(e); if (was) pinchBlock = Date.now() + 250; }, true);
    canvas.addEventListener('pointercancel', up, true);
  }

  /** Enable pinch zoom on the system grid (cell size clamped to 22-96). */
  addPinch(gc, () => gview.cell, (z) => { gview.cell = clamp(z, 22, 96); requestGridDraw(); });

  /** Enable pinch zoom on the galaxy map (view.z clamped to 0.18-8). */
  addPinch(cv, () => view.z, (z) => { view.z = clamp(z, 0.18, 8); drawMap(); });

  /**
   * Re-run applyMob when the phone-layout media query changes (with a fallback for older addListener
   * browsers).
   */
  if (MOBQ.addEventListener) MOBQ.addEventListener('change', applyMob); else MOBQ.addListener(applyMob);

  /** Re-apply layout shortly after an orientation change, once the viewport has settled. */
  window.addEventListener('orientationchange', () => setTimeout(applyMob, 200));

  window.addEventListener('resize', () => { const l = document.body.classList.contains('land'); if (l !== (MOBQ.matches && window.innerWidth > window.innerHeight)) applyMob(); });

  if ('ResizeObserver' in window) new ResizeObserver(() => gResize()).observe(gc.parentElement);

  // ---------- Global click dispatcher ----------

  /**
   * Run the in-range action for an object, POI or jump point by id.
   *
   * Used after flyTo arrives and by the data-act use/poiact buttons. Assumes the ship is already in
   * range (poiAction rechecks for POIs).
   *
   * @param what - 'use' (landable object), 'poi' or 'jump'
   * @param id - object id (number-like), POI id, or destination system id for a jump
   */
  function perform(what, id) {
    // run an action on an object/poi/jump by id, assuming you are in range
    if (what === 'use') { const o = L.objs.find((q) => q.id === +id); if (o) useLandable(o); }
    else if (what === 'poi') { poiAction(L.pois.find((q) => q.id === id)); }
    else if (what === 'jump') { doJump(id); }
  }

  /**
   * Interact with a point of interest.
   *
   * Toasts if more than 1 cell away. Asteroid fields start mining; any other unused POI starts an
   * encounter of the POI's type. Does nothing for a missing or already-used POI.
   *
   * @param p - POI from L.pois
   */
  function poiAction(p) {
    if (!p) return;
    if (cheb(S.pos, p) > 1) { toast('Move closer first.'); return; }
    if (p.t === 'field') mineField(p);
    else if (!poiUsed(p)) startEncounter({ type: p.t, poi: p });
  }

  /**
   * Global click dispatcher: routes every data-act, data-tab and data-view element.
   *
   * A data-tab click switches the panel tab; data-view switches the main view (system/galaxy).
   * Otherwise the switch on data-act calls the matching game function with values read from the
   * element's data-* attributes (numeric ones via unary +, 'max'/'all' sentinels preserved). Most
   * handlers save and re-render themselves. Groups below cover trading, deck/crew, outfitting, intro
   * screen, navigation, encounters and prizes.
   */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act], [data-tab], [data-view]');
    if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; if (isMob()) setPanel(true); renderPanel(); return; }
    if (t.dataset.view) { mainView = t.dataset.view; applyView(); return; }
    const a = t.dataset.act, d = t.dataset;
    switch (a) {
      // trading, ship deck, crew, bar, gear and crafting actions
      case 'buy': buy(d.com, d.n === 'max' ? 'max' : +d.n); break;
      case 'sell': sell(d.com, d.n === 'all' ? 'all' : +d.n); break;
      case 'refuel': refuel(); break;
      case 'repair': repair(); break;
      case 'dkpreset': applyPreset(d.k); break;
      case 'dkpower': setPower(d.id, +d.d); break;
      case 'dkrepair': doRepair(d.id, false); break;
      case 'dkpatch': doRepair(d.id, true); break;
      case 'dkassign': assignPost(d.id === 'cap' ? 'cap' : +d.id, d.room); break;
      case 'dkunassign': unassign(d.id === 'cap' ? 'cap' : +d.id); break;
      case 'dkdismiss': dismissCrew(d.id); break;
      case 'hire': hireCrew(d.id); break;
      case 'brx': brawlAct(d.how); break;
      case 'dxscan': dxScan(); break;
      case 'dxfix': dxFix(); break;
      case 'dxstrike': dxStrike(); break;
      case 'dxrob': dxRob(); break;
      case 'takesurvivor': takeSurvivor(); break;
      case 'abx': abAct(d.how); break;
      case 'abconfirm': commandeer(); break;
      case 'abback': renderModal(); break;
      case 'barsoc': barSocial(d.id, d.how); break;
      case 'btdc': btDamageControl(); break;
      case 'rail': railTap(d.g); break;
      case 'railclose': setPanel(false); break;
      case 'ironman': S.iron = !S.iron; save(); renderPanel(); break;
      case 'railside': setRailSide(railSide === 'left' ? 'right' : 'left'); break;
      case 'tutstart': tutStart(); break;
      case 'tutno': closeModal(); helpModal(); break;
      case 'tutskip': tutEnd(); toast('Tutorial stopped. Replay it from Menu › Settings.'); if (tab === 'settings') renderPanel(); break;
      case 'coachnext': coachStep(1); break;
      case 'coachback': coachStep(-1); break;
      case 'tipsoff': S.tut.tips = false; S.tut.lesson = null; save(); coachTick(); toast('Tips off. Turn them back on in Settings.'); break;
      case 'tipsset': S.tut.tips = !S.tut.tips; if (!S.tut.tips) S.tut.lesson = null; save(); renderPanel(); break;
      case 'tipsreset': S.tut.seen = []; S.tut.tips = true; save(); renderPanel(); toast('Tips will show again.'); break;
      case 'animlvl': setAnimLevel(d.v); renderPanel(); toast('Motion: ' + animLevel + '.'); break;
      case 'btitem': useItem(d.id); break;
      case 'iuse': useItem(d.id); break;
      case 'duse': useDrug(d.id); break;
      case 'dbuy': buyDrug(d.id, +d.n); break;
      case 'sellallcargo': sellAllCargo(); break;
      case 'claim': claimReward(d.f, d.i); break;
      case 'enhance': enhance(d.type, +d.idx); break;
      case 'dsellall': sellAllDealer(d.k); break;
      case 'dsell': sellDrug(d.id, d.n === 'all' ? 'all' : +d.n); break;
      case 'detox': detox(); break;
      case 'gbuy': buyGear(d.id); break;
      case 'gequip': equipGear(d.id); break;
      case 'gunequip': unequipGear(d.slot); break;
      case 'gsell': sellGear(d.id); break;
      case 'mbreak': breakDown(d.com, d.n === 'all' ? 'all' : +d.n); break;
      case 'mdis': dismantlePart(+d.i); break;
      case 'mbuy': buyMat(d.k, +d.n); break;
      case 'msell': sellMat(d.k, d.n === 'all' ? 'all' : +d.n); break;
      case 'craft': craft(d.id); break;
      case 'autotoggle': toggleAuto(d.k); break;
      case 'hands': hireHands(+d.n); break;
      case 'acceptfront': acceptFront(); break;
      case 'supply': supplyFront(d.side); break;
      case 'cux': customsAct(d.how); break;
      case 'heist': heistAct(d.how); break;
      case 'uwaccept': uwAccept(d.i); break;
      case 'inx': incidentAct(d.k); break;
      case 'btpw': btPower(d.k); break;
      case 'buyship': buyShip(d.name); break;
      case 'accept': acceptMission(d.id); break;
      case 'barchat': barTalk(d.id, d.how); break;
      case 'spend': spendPoint(d.id); break;
      case 'abandon': abandonMission(d.id); break;
      // outfitter and part management
      case 'slotsel': slotSel = (slotSel && slotSel.type === d.type && slotSel.idx === +d.idx) ? null : { type: d.type, idx: +d.idx }; renderPanel(); break;
      case 'buypart': slotSel = null; buyPart(d.id, d.type, +d.idx); break;
      case 'buypartto': buyPartTo(d.id, d.mode); break;
      case 'outfilter': outFilter = d.t; renderPanel(); break;
      case 'shopfor': outFilter = d.t; tab = 'outfitter'; slotSel = null; renderAll(); break;
      case 'installstored': slotSel = null; installStored(+d.i, d.type, +d.idx); break;
      case 'removepart': slotSel = null; removePart(d.type, +d.idx); break;
      case 'sellpart': slotSel = null; sellPartAt(d.type, +d.idx); break;
      case 'sellstored': sellStored(+d.i); break;
      case 'testsfx': sfx('fire'); setTimeout(() => sfx('boom1'), 180); break;
      // character creation screen
      case 'ipath': intro.path = d.id; intro.add = {}; renderIntro(); break;
      case 'iskill': { const k = d.id, dd = +d.d; const cur = intro.add[k] || 0;
        if (dd > 0 && introLeft() > 0 && introTotal(k) < INTRO_MAX) intro.add[k] = cur + 1;
        else if (dd < 0 && cur > 0) intro.add[k] = cur - 1;
        renderIntro(); break; }
      case 'istarter': intro.starter = +d.i; renderIntro(); break;
      case 'ibegin': beginCareer(); break;
      // navigation, flying, targeting and map controls
      case 'takeoff': takeoff(); break;
      case 'route': startRoute(d.sys); break;
      case 'continue': continueRoute(); break;
      case 'stop': stopAll(); renderAll(); break;
      case 'wait': if (!enc) { cancelAp(); advance(1); save(); renderAll(); if (S.docked) toast('A turn passes.'); } break;
      case 'autonav': autoNav(d.id ? S.missions.find((q) => q.id === +d.id) : null); break;
      case 'trackm': navMissionId = +d.id; toast('Tracking: ' + (S.missions.find((q) => q.id === navMissionId) || {}).title); renderAll(); break;
      case 'nextm': { const ms = S.missions; if (ms.length) { const i = ms.findIndex((q) => q.id === (activeMission() || {}).id); navMissionId = ms[(i + 1) % ms.length].id; } renderAll(); break; }
      case 'fly': stopAll(); flyTo(+d.x, +d.y); renderAll(); break;
      case 'flyact': {
        const what = d.what, id = d.id;
        stopAll();
        if (what === 'use') { const o = L.objs.find((q) => q.id === +id); if (o) flyTo(o.x, o.y, () => perform('use', id)); }
        else if (what === 'poi') { const p = L.pois.find((q) => q.id === id); if (p) flyTo(p.x, p.y, () => perform('poi', id)); }
        else if (what === 'jump') { const j = L.jumps.find((q) => q.to === id); if (j) flyTo(j.x, j.y, () => doJump(id)); }
        renderAll();
        break;
      }
      case 'use': perform('use', d.id); break;
      case 'poiact': perform('poi', d.id); break;
      case 'jumpnow': S.route = []; doJump(d.to); break;
      case 'hail': hailNpc(L.npcs.find((q) => q.id === +d.id)); break;
      case 'attack': attackNpc(L.npcs.find((q) => q.id === +d.id)); break;
      case 'target': {
        const kind = d.kind, id = kind === 'obj' || kind === 'npc' ? +d.id : d.id;
        tgt = { kind, id };
        const tt = getTarget();
        if (tt) { cam.x = 0; cam.y = 0; }
        scanGo(kind, id);
        if (isMob()) setPanel(false);                 // on a phone, show the grid so you see the flight and the Land button
        renderAll();
        break;
      }
      case 'zoomin': zoomBy(1.3); break;
      case 'zoomout': zoomBy(1 / 1.3); break;
      case 'recenter': centerOnShip(false); break;
      case 'gzoomin': gridZoom(1.2); break;
      case 'gzoomout': gridZoom(1 / 1.2); break;
      case 'gcenter': gridCenter(); break;
      // save import/export, help modals and restart
      case 'export': exportSave(); break;
      case 'updcheck': updCheck(false); break;
      case 'updauto': updSave({ auto: !updPrefs().auto }); renderPanel(); break;
      case 'upddl': updDownload(); break;
      case 'updinstall': updInstall(); break;
      case 'updskip': if (upd.rel) updSave({ skip: upd.rel.ver }); renderPanel(); break;
      case 'updpage': if (upd.rel) openExternal(upd.rel.url); break;
      case 'import': $('#importfile').click(); break;
      case 'importgo': applyImport(); break;
      case 'help': helpModal(); break;
      case 'about': aboutModal(); break;
      case 'closemodal': closeModal(); break;
      case 'newgame-confirm': confirmRestart(); break;
      case 'newgame': newGame(); break;
      // encounter, boarding, prize and hail modal actions
      // encounter actions
      case 'bttarget': btTarget(d.area); break;
      case 'btfire': btFire(); break;
      case 'btdisable': btDisable(); break;
      case 'feast': feast(); break;
      case 'spice': issueSpice(d.id); break;
      case 'bonuspay': bonusPay(); break;
      case 'msgacc': msgAct(d.id, 'acc'); break;
      case 'msgdeny': msgAct(d.id, 'deny'); break;
      case 'btclose': btMove(-1); break;
      case 'btopen': btMove(1); break;
      case 'btram': btRam(); break;
      case 'btboard': btBoard(); break;
      case 'encpay': payPirate(); break;
      case 'encdump': dumpCargo(); break;
      case 'enctalk': talkPirate(); break;
      case 'encassist': helpDistress(); break;
      case 'xstart': startExpedition(); break;
      case 'xgo': xGo(+d.id); break;
      case 'xsearch': xSearch(d.how); break;
      case 'xcut': xUnlock(+d.id, 'cut'); break;
      case 'xhack': xUnlock(+d.id, 'hack'); break;
      case 'xback': xBack(); break;
      case 'xleave': if (enc && enc.ex) xFinish(); break;
      case 'stashbury': stashBury(+d.amt); break;
      case 'stashdig': stashDig(); break;
      case 'stashdeep': if (enc) { enc.deep = !enc.deep; renderModal(); } break;
      case 'encsalvage': salvage(); break;
      case 'encinvestigate': investigate(); break;
      case 'encsearch': searchWild(); break;
      case 'hailaccept': acceptOffer(); break;
      case 'hailinspect': hailInspect(); break;
      case 'hailbeg': hailBeg(d.how); break;
      case 'hailbarter': hailBarter(); break;
      case 'hailshipdeal': hailShipTrade(); break;
      case 'przpart': prizeAct('part', d.i); break;
      case 'przall': prizeAct('all'); break;
      case 'przcredits': prizeAct('credits'); break;
      case 'przfuel': prizeAct('fuel'); break;
      case 'przcargo': prizeAct('cargo', d.i); break;
      case 'przitem': prizeAct('item', d.i); break;
      case 'przrecruit': prizeAct('recruit', d.i); break;
      case 'przenslave': prizeAct('enslave', d.i); break;
      case 'przransom': prizeAct('ransom', d.i); break;
      case 'przrelease': prizeAct('release', d.i); break;
      case 'przship': prizeAct('ship'); break;
      case 'przstow': if (enc && enc.prize) { prizeStow(enc.prize, d.com, d.n === 'all' ? 'all' : +d.n); save(); renderAll(); renderModal(); } break;
      case 'jettison': jettison(d.kind, d.key, d.n === 'all' ? 'all' : +d.n); break;
      case 'slavesell': sellSlave(d.id); break;
      case 'stealship': stealShip(); break;
      case 'hailnews': askNews(); break;
      case 'hailfine': hailPayFine(); break;
      case 'hailattack': { const n = enc.npc; enc = null; modalLocked = false; closeModal(); attackNpc(n); break; }
      case 'encignore': endEncounter(); break;
      case 'encclose': endEncounter(); break;
      case 'encdeath': enc = null; gameOver(); break;
    }
  });

  /**
   * Keyboard shortcuts for the system view.
   *
   * Escape closes an unlocked modal. Other keys are ignored with modifiers, open overlays, the
   * intro, encounters, the galaxy view, or while typing in a form field. Move: arrows/WASD/QEZC (8
   * directions, one cell, undocked only); Space or . waits a turn; N auto-navigate; A toggles
   * auto-management; T takeoff; X stops movement. While undocked: L land, M mine, J jump, H hail the
   * nearest NPC in comm range.
   */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalLocked && !$('#overlay').hidden) { closeModal(); return; }
    if (!S || !L || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!$('#overlay').hidden || !$('#intro').hidden || enc || mainView !== 'system') return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    const MOVES = {
      arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
      q: [-1, -1], e: [1, -1], z: [-1, 1], c: [1, 1]
    };
    // Shift+A toggles auto-management (plain A is a movement key)
    if (e.key === 'A') { toggleAuto('on'); toast('Auto-management ' + (S.auto.on ? 'ON' : 'OFF') + '.'); return; }
    // movement keys: stop any autopilot, recentre camera, step one cell
    if (MOVES[k]) {
      e.preventDefault();
      stopAll();
      if (S.docked) { toast('Take off first (T).'); return; }
      cam.x = 0; cam.y = 0;
      moveBy(MOVES[k][0], MOVES[k][1]);
      save(); renderAll();
      return;
    }
    // global shortcuts that work docked or undocked
    if (k === ' ' || k === '.') { e.preventDefault(); cancelAp(); advance(1); save(); renderAll(); return; }
    if (k === 'n' || k === 'N') { e.preventDefault(); autoNav(); return; }
    if (k === 't') { takeoff(); return; }
    if (k === 'x' || k === 'escape') { stopAll(); renderAll(); return; }
    // remaining shortcuts need the ship in space
    if (S.docked) return;
    if (k === 'l') { const o = nearLandables()[0]; if (o) useLandable(o); else toast('Nothing to land on here.'); }
    else if (k === 'm') { const p = nearPois().find((q) => q.t === 'field'); if (p) mineField(p); else toast('Not in an asteroid field.'); }
    else if (k === 'j') { const j = jumpHere(); if (j) { S.route = []; doJump(j.to); } else toast('You are not on a jump point.'); }
    else if (k === 'h') {
      const n = L.npcs.filter((q) => cheb(q, S.pos) <= COMM_RANGE).sort((a, b) => cheb(a, S.pos) - cheb(b, S.pos))[0];
      if (n) hailNpc(n); else toast('No one in comm range.');
    }
  });

  // ======================================================================
  // 18. BOOT
  // Starts the game: load or create a save and show the first screen.
  // ======================================================================

  // ---------- Start-up ----------

  /**
   * Find the grid cell and name of a system's landable port, used to place a docked ship at load.
   *
   * Prefers the port object named `name`, else any port in the system; if none exists, falls back to
   * the grid's edge cell with name null.
   *
   * @param sys - system id (key of SYS)
   * @param name - planet name wanted
   * @returns {x, y, name}
   */
  function planetCell(sys, name) {
    const g = SYS[sys].grid;
    const o = g.objs.find((q) => q.n === name && q.land === 'port') || g.objs.find((q) => q.land === 'port');
    return o ? { x: o.x, y: o.y, name: o.n } : { x: g.rc - 1, y: 0, name: null };
  }

  /**
   * Handle a file chosen for save import: reject files over 2 MB, read the text and pass it to
   * importSaveText. Resets the input so the same file can be chosen again.
   */
  $('#importfile').addEventListener('change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    if (f.size > 2e6) return toast('That file is too large to be a save.');
    const r = new FileReader();
    r.onload = () => importSaveText(String(r.result));
    r.onerror = () => toast('Could not read that file.');
    r.readAsText(f);
  });

  /**
   * The save loaded from storage at start-up, or null/undefined if none. Used immediately below to
   * either resume the game or start a new one.
   */
  const saved = load();

  /**
   * Boot: resume a living save or start a new game.
   *
   * Resuming restores S, initialises the world, validates the saved position (falling back to the
   * grid edge if it is out of bounds), re-places a docked ship at its planet's port (undocking if
   * the planet no longer exists), enters the system, picks a starting tab, logs a welcome and
   * centres the view. Otherwise newGame() runs (intro screen).
   */
  if (saved && !saved.dead) {
    S = saved; worldInit(); selected = S.system; welcomed = true;
    const g = SYS[S.system].grid;
    let start = S.pos && Math.abs(S.pos.x) < g.rc && Math.abs(S.pos.y) < g.rc ? S.pos : null;
    if (S.docked) {
      const spot = planetCell(S.system, S.planet);
      if (spot.name && PLN[spot.name]) { S.planet = spot.name; start = { x: spot.x, y: spot.y }; } else S.docked = false;
    }
    enterSystem(S.system, start || { x: g.rc - 1, y: 0 });
    tab = S.docked ? 'market' : 'scanner';
    addLog('Welcome back, Captain.');
    applyView(); centerOnShip(true);
  } else {
    newGame();
  }

  /** Final boot step: apply responsive layout and size the grid canvas. */
  applyMob(); gResize();
  updAutoCheck();

})();
