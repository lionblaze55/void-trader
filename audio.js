/* Void Trader audio (audio.js).
 *
 * Purpose: all sound for the game, using the Web Audio API and no external libraries. It provides
 *   - sound effects: Endless Sky clips (base64 MP3 in data/sfx.js, decoded at start-up) plus a few small
 *     synthesised blips used for interface feedback;
 *   - music: original generative ambience (pad, arpeggio, bass and drums, chosen by mood). If data/music.js lists
 *     real tracks (for example Naev's soundtrack, listed in data/music.js) those play instead.
 *
 * How it fits in: loaded after data/sfx.js and data/music.js and before game.js (see index.html). It publishes one
 * global, `window.VTAudio`. game.js treats audio as optional: it calls `VTAudio.play(name, opts)` for effects,
 * `VTAudio.setMood(name)` to switch music, `VTAudio.setMusic(v)` / `setSfx(v)` from the volume sliders, and reads
 * `settings`, `nowPlaying()` and `hasFiles()` for the options panel.
 *
 * Browser autoplay rules: the AudioContext cannot start before a user gesture, so nothing is created until the
 * first pointer, key or touch event (see section 5).
 *
 * Who reads it: developers adding effects (put a clip in data/sfx.js or add a SYNTH entry) or moods (add a MOODS
 * entry).
 *
 * Contents
 *   1. Settings and audio graph: saved volumes, shared state, buses, start-up
 *   2. Sound effects: synthesised blips and the play() entry point
 *   3. Generative music: moods, note helpers, voices, step scheduler
 *   4. Optional music files: playback of tracks listed in window.MUSIC_TRACKS
 *   5. Gesture hooks and public API
 *
 * Code: GPL-3.0-or-later. */
window.VTAudio = (function () {
  'use strict';

  // ======================================================================
  // 1. SETTINGS AND AUDIO GRAPH
  // Saved volumes, shared state, and the node graph built on the first user gesture.
  // 
  // Audio graph (created in init):
  //   sfx oscillators and clips -> sfxBus ------------------------> master -> compressor -> speakers
  //   mood buses -> musicBus ----------------------------------> master
  //   mood buses -> wet send -> convolver (reverb) -> musicBus
  // ======================================================================

  // ---------- Saved settings ----------
  /** localStorage key under which the two volumes are saved as JSON. */
  const KEY = 'voidtrader.settings';
  /** Current volumes, each 0 to 1: music (generated or file music) and sfx (all sound effects). Exposed as VTAudio.settings. */
  const settings = { music: 0.55, sfx: 0.8 };
  // load saved volumes; ignore missing or invalid data
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && typeof s.music === 'number') settings.music = Math.min(1, Math.max(0, s.music));
    if (s && typeof s.sfx === 'number') settings.sfx = Math.min(1, Math.max(0, s.sfx));
  } catch (e) { /* storage unavailable: keep defaults */ }
  /** Saves `settings` to localStorage. Failures (private mode, quota) are ignored. */
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } }

  // ---------- Shared state ----------
  // Web Audio nodes, created in init(): ctx is the AudioContext, master the final gain, musicBus and sfxBus the
  // two volume controls, wet the input of the reverb.
  let ctx = null, master = null, musicBus = null, sfxBus = null, wet = null;
  /** Decoded sound-effect clips by name (filled asynchronously by decodeAll). */
  const buffers = {};
  // started: init() has run. curMood: mood currently playing. wantMood: mood requested, which may be set before start.
  let started = false, curMood = null, wantMood = 'menu';
  /** Per-mood gain nodes, created on demand by busFor; the active mood is faded to 1, the others to 0. */
  const moodBus = {};
  // Generative scheduler: timer is the setInterval id, nextTime the audio-clock time of the next sixteenth-note
  // step, step the running step counter.
  let timer = null, nextTime = 0, step = 0;
  /**
   * Real music tracks from data/music.js, as { file, title?, mood? }. Tracks without a `file` are dropped. A track
   * that fails to load is removed at run time. When any remain they replace the generated music.
   */
  let fileTracks = (window.MUSIC_TRACKS || []).filter((t) => t && t.file);
  // fileAudio: the HTMLAudioElement now playing (or null). fileLabel: its title for nowPlaying().
  let fileAudio = null, fileLabel = '';

  // ---------- Start-up ----------
  /**
   * Builds a stereo reverb impulse response of decaying white noise.
   * @param {number} seconds Length of the tail in seconds.
   * @param {number} decay Exponent of the fade-out curve; higher decays faster.
   * @returns {AudioBuffer} Two-channel buffer for a ConvolverNode.
   */
  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  /**
   * Decodes every clip in window.SFX_DATA (name -> base64 data URI, set by data/sfx.js) into `buffers`.
   * Clips that fail to decode are skipped, so play() simply ignores those names.
   */
  function decodeAll() {
    const data = window.SFX_DATA || {};
    Object.keys(data).forEach((name) => {
      try {
        const b64 = data[name].split(',')[1];
        const bin = atob(b64), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        ctx.decodeAudioData(bytes.buffer, (buf) => { buffers[name] = buf; }, () => { /* skip bad clip */ });
      } catch (e) { /* skip */ }
    });
  }

  /**
   * Creates the AudioContext and the node graph, decodes the effects and starts the music. Called from the first
   * user gesture (see gesture()); later calls only resume a suspended context. Does nothing if Web Audio is
   * unavailable. Also exposed as VTAudio.init.
   */
  function init() {
    if (started) { if (ctx && ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch (e) { return; }
    started = true;
    master = ctx.createGain(); master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = settings.music * 0.55; musicBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = settings.sfx; sfxBus.connect(master);
    const conv = ctx.createConvolver(); conv.buffer = makeImpulse(3.2, 2.6);
    wet = ctx.createGain(); wet.gain.value = 0.55; wet.connect(conv); conv.connect(musicBus);
    decodeAll();
    if (ctx.state === 'suspended') ctx.resume();
    startMusic();
  }

  // ---------- Volume controls ----------
  /**
   * Sets the music volume, saves it and applies it to the generated music and to any playing track.
   * @param {number} v Volume 0 to 1 (clamped). The music bus runs at 55% of it and file music at 80% so music sits under effects.
   */
  function setMusic(v) {
    settings.music = Math.min(1, Math.max(0, v)); persist();
    if (musicBus) musicBus.gain.setTargetAtTime(settings.music * 0.55, ctx.currentTime, 0.05);
    if (fileAudio) fileAudio.volume = settings.music * 0.8;
  }
  /**
   * Sets the sound-effect volume, saves it and applies it to the effects bus.
   * @param {number} v Volume 0 to 1 (clamped).
   */
  function setSfx(v) {
    settings.sfx = Math.min(1, Math.max(0, v)); persist();
    if (sfxBus) sfxBus.gain.setTargetAtTime(settings.sfx, ctx.currentTime, 0.02);
  }

  // ======================================================================
  // 2. SOUND EFFECTS
  // Synthesised interface sounds and playback of the sampled clips.
  // ======================================================================

  // ---------- Synthesised blips ----------
  /**
   * Plays one enveloped oscillator note on the effects bus: a 10 ms attack, then an exponential fade to silence.
   * @param {number} freq Start frequency in Hz.
   * @param {number} t0 Start time on the audio clock, in seconds.
   * @param {number} dur Duration in seconds.
   * @param {string} [type] Oscillator waveform; defaults to 'sine'.
   * @param {number} vol Peak gain, 0 to 1.
   * @param {number} [slideTo] If given, the pitch glides exponentially to this frequency in Hz over the note.
   */
  function tone(freq, t0, dur, type, vol, slideTo) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(sfxBus);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  /**
   * Effects generated in code, by name. They take priority over a sampled clip of the same name in play().
   * Used for interface feedback: ui (button click), good (positive result), accept (mission accepted), levelup
   * (level gained), deny (refused action), coin (money changed).
   */
  const SYNTH = {
    ui: () => { const t = ctx.currentTime; tone(880, t, 0.06, 'sine', 0.10, 660); },
    good: () => { const t = ctx.currentTime; tone(660, t, 0.1, 'triangle', 0.14); tone(880, t + 0.09, 0.16, 'triangle', 0.14); },
    accept: () => { const t = ctx.currentTime; tone(523, t, 0.1, 'triangle', 0.14); tone(659, t + 0.08, 0.1, 'triangle', 0.14); tone(784, t + 0.16, 0.22, 'triangle', 0.14); },
    levelup: () => { const t = ctx.currentTime; [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.1, 0.28, 'triangle', 0.16)); },
    deny: () => { const t = ctx.currentTime; tone(180, t, 0.18, 'square', 0.08, 120); },
    coin: () => { const t = ctx.currentTime; tone(1200, t, 0.05, 'square', 0.05); tone(1600, t + 0.05, 0.1, 'square', 0.05); }
  };

  // ---------- Playing effects ----------
  /**
   * Plays a sound effect by name: a SYNTH blip if one exists, otherwise the decoded clip from data/sfx.js. Unknown
   * names, a muted sfx volume, or audio that has not started are ignored silently. Sampled clips get a small random
   * pitch variation (about 4%) so repeats do not sound identical. Exposed as VTAudio.play.
   * @param {string} name Effect name (a SYNTH key or a key of window.SFX_DATA).
   * @param {{rate?: number, vol?: number}} [opts] rate multiplies playback speed (default 1); vol is the clip gain (default 0.8). Both ignored for SYNTH effects.
   */
  function play(name, opts) {
    if (!started || !ctx || settings.sfx <= 0) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (SYNTH[name]) { SYNTH[name](); return; }
    const buf = buffers[name];
    if (!buf) return;
    const o = opts || {};
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = (o.rate || 1) * (0.96 + Math.random() * 0.08);
    const g = ctx.createGain(); g.gain.value = o.vol == null ? 0.8 : o.vol;
    src.connect(g); g.connect(sfxBus); src.start();
  }

  // ======================================================================
  // 3. GENERATIVE MUSIC
  // Procedural ambience: a looping chord progression with pad, arpeggio, optional bass and drums.
  // Time is counted in sixteenth-note steps; one bar is 16 steps and a chord lasts two bars (32 steps).
  // ======================================================================

  // ---------- Moods ----------
  /**
   * The four musical moods, by name. game.js picks one with setMood(): menu (intro screen), space (flying),
   * port (docked) and battle (combat).
   * Fields:
   *   root   MIDI note number of the tonic
   *   scale  semitone offsets from the root; the seven degrees of the mode
   *   prog   chord roots as scale degrees, one chord per two bars, cycled
   *   bpm    tempo in beats per minute
   *   pad    oscillator waveform of the pad
   *   arp    arpeggio density, 0 to 1 (probability weight of a note on each eighth note)
   *   bass   true to add a bass line
   *   drums  true to add kick, snare and hi-hat noise
   *   cut    low-pass cutoff of the pad in Hz
   */
  const MOODS = {
    menu: { root: 48, scale: [0, 2, 4, 6, 7, 9, 11], prog: [0, 4, 5, 3], bpm: 50, pad: 'triangle', arp: 0.3, bass: false, drums: false, cut: 1100 },
    space: { root: 50, scale: [0, 2, 3, 5, 7, 9, 10], prog: [0, 5, 3, 4], bpm: 58, pad: 'sawtooth', arp: 0.45, bass: false, drums: false, cut: 800 },
    port: { root: 53, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 3, 4, 0], bpm: 78, pad: 'triangle', arp: 0.7, bass: true, drums: false, cut: 1300 },
    battle: { root: 45, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 0, 5, 4], bpm: 124, pad: 'sawtooth', arp: 0.85, bass: true, drums: true, cut: 1500 }
  };
  // ---------- Note helpers ----------
  /** Converts a MIDI note number to a frequency in Hz (note 69 is A440). */
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  /**
   * Converts a scale degree to a MIDI note in a mood's scale. Degrees outside 0..6 wrap into the next or previous octave.
   * @param {object} m A MOODS entry.
   * @param {number} deg Scale degree (0 is the root; may be negative or above 6).
   * @returns {number} MIDI note number.
   */
  const degree = (m, deg) => {
    const n = m.scale.length, oct = Math.floor(deg / n), idx = ((deg % n) + n) % n;
    return m.root + m.scale[idx] + 12 * oct;
  };

  /**
   * Returns the gain node for a mood, creating it on first use. A mood bus starts silent, feeds musicBus directly and
   * also sends half its signal to the reverb.
   * @param {string} mood Key of MOODS.
   * @returns {GainNode}
   */
  function busFor(mood) {
    if (!moodBus[mood]) {
      const g = ctx.createGain(); g.gain.value = 0;
      g.connect(musicBus);
      const send = ctx.createGain(); send.gain.value = 0.5; g.connect(send); send.connect(wet);
      moodBus[mood] = g;
    }
    return moodBus[mood];
  }

  // ---------- Instruments ----------
  /**
   * Plays one synth note: two slightly detuned oscillators (ratio 1.004) through a low-pass filter, with a linear
   * attack and an exponential release.
   * @param {GainNode} bus Destination (a mood bus).
   * @param {number} freq Frequency in Hz.
   * @param {number} t Start time on the audio clock, in seconds.
   * @param {number} dur Length in seconds.
   * @param {string} type Oscillator waveform.
   * @param {number} vol Peak gain.
   * @param {number} cut Low-pass cutoff in Hz.
   * @param {number} [attack] Attack time in seconds; defaults to 0.02.
   */
  function voice(bus, freq, t, dur, type, vol, cut, attack) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type; o2.type = type; o.frequency.value = freq; o2.frequency.value = freq * 1.004;
    f.type = 'lowpass'; f.frequency.value = cut; f.Q.value = 0.6;
    const a = attack || 0.02;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(bus);
    o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
  }

  /**
   * Plays a short burst of fading white noise through a high-pass filter. Used for snare and hi-hat.
   * @param {GainNode} bus Destination.
   * @param {number} t Start time in seconds.
   * @param {number} dur Length in seconds.
   * @param {number} vol Gain.
   * @param {number} hp High-pass cutoff in Hz (higher is a thinner, hat-like sound).
   */
  function noiseBurst(bus, t, dur, vol, hp) {
    const len = Math.floor(ctx.sampleRate * dur), b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = ctx.createBufferSource(); s.buffer = b;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = ctx.createGain(); g.gain.value = vol;
    s.connect(f); f.connect(g); g.connect(bus);
    s.start(t);
  }

  /**
   * Plays a kick drum: a sine that drops from 130 Hz to 42 Hz in 0.14 s with a 0.22 s fade.
   * @param {GainNode} bus Destination.
   * @param {number} t Start time in seconds.
   * @param {number} vol Peak gain.
   */
  function kick(bus, t, vol) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.25);
  }

  // ---------- Scheduler ----------
  /**
   * Schedules everything that sounds on one sixteenth-note step: the pad chord (every 32 steps), a randomly chosen
   * arpeggio note on even steps, a bass note on every fourth step, and drums for moods that have them.
   * @param {object} m The MOODS entry in use.
   * @param {GainNode} bus The mood bus to play into.
   * @param {number} i Absolute step counter.
   * @param {number} t Audio-clock time at which the step starts, in seconds.
   */
  function scheduleStep(m, bus, i, t) {
    const sixteenth = 60 / m.bpm / 4;
    const barStep = i % 16, bar = Math.floor(i / 16), chordIdx = Math.floor(bar / 2) % m.prog.length;
    const rootDeg = m.prog[chordIdx];
    // pad: one chord every two bars
    if (i % 32 === 0) {
      const dur = sixteenth * 32;
      [0, 2, 4].forEach((k) => voice(bus, mtof(degree(m, rootDeg + k) + 12), t, dur * 1.1, m.pad, 0.05, m.cut, dur * 0.35));
      voice(bus, mtof(degree(m, rootDeg) - 12 + 12), t, dur, 'sine', 0.07, 400, 0.4);
    }
    // arpeggio / melody
    if (barStep % 2 === 0 && Math.random() < m.arp * (barStep % 4 === 0 ? 1 : 0.6)) {
      const chordTones = [0, 2, 4, 7, 9];
      const d = rootDeg + chordTones[Math.floor(Math.random() * chordTones.length)];
      voice(bus, mtof(degree(m, d) + 12), t, sixteenth * 5, 'triangle', m.drums ? 0.05 : 0.045, 2400, 0.005);
    }
    if (m.bass && barStep % 4 === 0) voice(bus, mtof(degree(m, rootDeg) - 12), t, sixteenth * 3.5, 'sawtooth', 0.09, 380, 0.01);
    if (m.drums) {
      if (barStep % 4 === 0) kick(bus, t, 0.5);
      if (barStep % 8 === 4) noiseBurst(bus, t, 0.12, 0.12, 1800);
      if (barStep % 2 === 1) noiseBurst(bus, t, 0.04, 0.05, 7000);
    }
  }

  /**
   * Timer callback (every 120 ms) that keeps the generated music scheduled about 0.5 s ahead of the audio clock. It
   * does nothing while a music file is playing. If the page was throttled and fell behind, it skips ahead rather than
   * playing a burst of late notes.
   */
  function tick() {
    if (!ctx || fileAudio) return;
    const m = MOODS[curMood || 'menu'];
    const bus = busFor(curMood || 'menu');
    while (nextTime < ctx.currentTime + 0.5) {
      if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.05;
      scheduleStep(m, bus, step, nextTime);
      nextTime += 60 / m.bpm / 4;
      step++;
    }
  }

  /**
   * Starts the music: file playback if tracks are listed, otherwise the generative scheduler for the wanted mood.
   * Called once from init() and again if every music file fails to load.
   */
  function startMusic() {
    if (fileTracks.length) { startFileMusic(); return; }
    nextTime = ctx.currentTime + 0.1; step = 0;
    setMood(wantMood, true);
    clearInterval(timer);
    timer = setInterval(tick, 120);
  }

  /**
   * Switches the music to a mood. Before audio has started it only records the request. With generated music the old
   * mood bus fades out and the new one fades in, and the step counter jumps to the next chord boundary; with music
   * files it starts a new track for that mood. Unknown mood names fall back to 'space'. Exposed as VTAudio.setMood.
   * @param {string} name Mood name: menu, space, port or battle.
   * @param {boolean} [force] Re-apply even if the mood is already current.
   */
  function setMood(name, force) {
    wantMood = MOODS[name] || fileTracks.length ? name : 'space';
    if (!started) return;
    if (fileTracks.length) { if (name !== curMood) { curMood = name; playNextFile(true); } return; }
    if (!MOODS[name]) name = 'space';
    if (name === curMood && !force) return;
    const t = ctx.currentTime;
    if (curMood && moodBus[curMood]) moodBus[curMood].gain.setTargetAtTime(0, t, 0.8);
    const b = busFor(name);
    b.gain.cancelScheduledValues(t); b.gain.setTargetAtTime(1, t, 0.9);
    curMood = name; step = Math.ceil(step / 32) * 32; nextTime = Math.max(nextTime, t + 0.1);
  }

  // ======================================================================
  // 4. OPTIONAL MUSIC FILES
  // Playback of real tracks listed in window.MUSIC_TRACKS (data/music.js). Used instead of the generated music when present.
  // ======================================================================

  // ---------- File playback ----------
  /** Starts file playback for the mood wanted at start-up. */
  function startFileMusic() { curMood = wantMood; playNextFile(true); }
  /**
   * Fades out the current track and starts a random track for the current mood. Tracks without a `mood` fit every
   * mood; if none match the mood, any track is used. When a track ends the next one starts. A track that cannot be
   * loaded is dropped, and if none are left the generated music takes over.
   * @param {boolean} fresh True when started by a mood change or start-up, false when continuing after a track ended or failed. (Both behave the same today.)
   */
  function playNextFile(fresh) {
    if (!fileTracks.length) return;
    const pool = fileTracks.filter((t) => !t.mood || t.mood === curMood);
    const list = pool.length ? pool : fileTracks;
    const t = list[Math.floor(Math.random() * list.length)];
    if (fileAudio) { const old = fileAudio; fileAudio = null; fade(old, 0, () => { old.pause(); }); }
    const a = new Audio(t.file);
    a.volume = 0; a.preload = 'auto';
    a.addEventListener('ended', () => playNextFile(false));
    a.addEventListener('error', () => { fileTracks = fileTracks.filter((x) => x !== t); fileAudio = null; if (fileTracks.length) setTimeout(() => playNextFile(false), 300); else startMusic(); });
    fileAudio = a; fileLabel = t.title || t.file;
    a.play().then(() => fade(a, settings.music * 0.8), () => { /* blocked until a user gesture */ });
  }
  /**
   * Fades an audio element's volume linearly to a target over about 1.2 s (20 steps of 60 ms).
   * @param {HTMLAudioElement} a The element to fade.
   * @param {number} to Target volume, 0 to 1.
   * @param {function} [done] Called when the fade finishes.
   */
  function fade(a, to, done) {
    const from = a.volume, n = 20;
    let i = 0;
    const iv = setInterval(() => {
      i++; a.volume = Math.max(0, Math.min(1, from + (to - from) * i / n));
      if (i >= n) { clearInterval(iv); if (done) done(); }
    }, 60);
  }

  // ======================================================================
  // 5. GESTURE HOOKS AND PUBLIC API
  // ======================================================================

  // ---------- Gesture hooks ----------
  /** Any first user gesture starts (or resumes) audio. Browsers refuse to start audio before one. */
  function gesture() { init(); }
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, gesture, { once: false, passive: true }));
  // play the 'ui' blip on every click of a button, tab or segmented-control button (capture phase, so it also fires if the handler stops propagation)
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('button, .tab, .segbtn')) play('ui');
  }, true);

  // ---------- Public API ----------
  /**
   * What game.js can call: init, play, setMood, setMusic, setSfx; `settings` (live volumes object); `started`
   * (whether audio has been unlocked); nowPlaying() (label for the options panel: the track title, or
   * "Generated ambience" with the mood); hasFiles() (true if real music tracks are in use).
   */
  return {
    init, play, setMood, setMusic, setSfx,
    settings, get started() { return started; },
    nowPlaying: () => (fileTracks.length && fileLabel ? fileLabel : 'Generated ambience · ' + (curMood || wantMood)),
    hasFiles: () => fileTracks.length > 0
  };
})();
