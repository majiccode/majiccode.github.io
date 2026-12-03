/* Standalone classic-script synth: song -> timed notes -> waves -> mono PCM.
 * No audio APIs or DSP nodes: the UI only needs to copy these finished samples.
 * Read sections 1 (recipes), 2 (examples), 3 (sample math), then 4 (WAV bytes).
 * Loading with <script src="synth.js"> works on file://; Node can require this
 * file and read globalThis.Chiptune. Rendering snapshots inputs before yielding.
 */
(function (root) {
  "use strict";

  const SAMPLE_RATE = 22050;
  const WAVES = Object.freeze(["sine", "triangle", "saw", "square", "noise"]);
  const TARGETS = Object.freeze(["volume", "pitch", "cutoff", "pulse"]);
  const EXAMPLE_NAMES = Object.freeze(["Copper Comet", "Pocket Observatory", "Rain on the Arcade"]);
  const ATTACK_FLOOR = 0.003;
  const RELEASE_FLOOR = 0.005;
  const DEPTH_BOUNDS = { volume: [0, 1], pitch: [-48, 48], cutoff: [-18000, 18000], pulse: [-0.9, 0.9] };

  // 1. Version-1 song data, with the same keys and limits as chiptune.py.
  /** Fresh recipe. Volume multiplies by 1-depth+depth*ADSR; other knobs add
   * depth*ADSR. Pitch depth is semitones, cutoff Hz, pulse a cycle fraction.
   * Attack/decay/release are seconds; sustain is a level, never a duration.
   */
  function defaultInstrument(name = "New instrument") {
    const envelopes = {};
    for (const target of TARGETS) {
      envelopes[target] = { attack: 0.005, decay: 0.12, sustain: 0.65,
        release: 0.12, depth: target === "volume" ? 1 : 0 };
    }
    return { name, wave: "square", volume: 0.65, tune: 0, pulse: 0.5,
      cutoff: 12000, envelopes };
  }

  function blankSong() {
    return { version: 1, title: "Untitled chiptune", bpm: 120, rows: 32,
      patterns: [Array.from({ length: 32 }, () => [null, null, null, null])],
      order: [0], instruments: [defaultInstrument("Pulse lead")] };
  }

  function number(value, low, high, label) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high) {
      throw new RangeError(`${label} must be a finite number in ${low}..${high}`);
    }
  }

  function integer(value, low, high, label) {
    if (!Number.isInteger(value) || value < low || value > high) {
      throw new RangeError(`${label} must be an integer in ${low}..${high}`);
    }
  }

  function text(value, label) {
    if (typeof value !== "string" || value.length < 1 || value.length > 80 ||
        !value.trim() || /[^\x20-\x7e]/.test(value)) {
      throw new TypeError(`${label} must be 1..80 printable ASCII characters`);
    }
  }

  function keys(value, expected, label) {
    if (value === null || typeof value !== "object" || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
        Reflect.ownKeys(value).length !== expected.length ||
        expected.some(key => !Object.prototype.hasOwnProperty.call(value, key))) {
      throw new TypeError(`${label} must contain exactly: ${expected.join(", ")}`);
    }
  }

  function validateInstrument(instrument) {
    keys(instrument, ["name", "wave", "volume", "tune", "pulse", "cutoff", "envelopes"], "instrument");
    text(instrument.name, "instrument name");
    if (!WAVES.includes(instrument.wave)) throw new TypeError(`instrument wave must be one of ${WAVES.join(", ")}`);
    for (const [key, low, high] of [["volume", 0, 1], ["tune", -24, 24], ["pulse", 0.05, 0.95], ["cutoff", 100, 18000]]) {
      number(instrument[key], low, high, key);
    }
    keys(instrument.envelopes, TARGETS, "envelopes");
    for (const target of TARGETS) {
      const env = instrument.envelopes[target];
      keys(env, ["attack", "decay", "sustain", "release", "depth"], target);
      for (const key of ["attack", "decay", "release"]) number(env[key], 0, 10, `${target} ${key}`);
      number(env.sustain, 0, 1, `${target} sustain`);
      number(env.depth, ...DEPTH_BOUNDS[target], `${target} depth`);
    }
  }

  function tailSeconds(song) {
    return Math.max(RELEASE_FLOOR, ...song.instruments.map(inst => inst.envelopes.volume.release));
  }

  /** Validate without coercion or mutation; return the original song object.
   * JS numbers cannot distinguish JSON 1 from 1.0, but booleans/strings never
   * count as numbers. A null cell sustains; an "off" cell closes the gate.
   */
  function validateSong(song) {
    keys(song, ["version", "title", "bpm", "rows", "patterns", "order", "instruments"], "song");
    integer(song.version, 1, 1, "version");
    text(song.title, "title");
    number(song.bpm, 40, 300, "bpm");
    if (![16, 32, 64].includes(song.rows)) throw new RangeError("rows must be 16, 32, or 64");
    for (const [key, low, high] of [["patterns", 1, 16], ["instruments", 1, 32], ["order", 1, 64]]) {
      if (!Array.isArray(song[key]) || song[key].length < low || song[key].length > high) {
        throw new RangeError(`${key} must be a list with ${low}..${high} entries`);
      }
    }
    for (const inst of song.instruments) validateInstrument(inst);
    for (const pattern of song.patterns) {
      if (!Array.isArray(pattern) || pattern.length !== song.rows) throw new RangeError("all patterns must have exactly song.rows rows");
      for (const row of pattern) {
        if (!Array.isArray(row) || row.length !== 4) throw new RangeError("each row must contain exactly four cells");
        for (const cell of row) {
          if (cell === null) continue;
          keys(cell, ["note", "instrument"], "cell");
          if (cell.note !== "off") integer(cell.note, 24, 107, "note");
          integer(cell.instrument, 0, song.instruments.length - 1, "instrument index");
        }
      }
    }
    for (const index of song.order) integer(index, 0, song.patterns.length - 1, "order index");
    if (song.order.length * song.rows * 15 / song.bpm + tailSeconds(song) > 120) {
      throw new RangeError("song including release tail must not exceed 120 seconds");
    }
    return song;
  }

  function noteName(note) {
    if (note === "off") return "OFF";
    if (!Number.isInteger(note) || note < 0 || note > 127) return "...";
    return ["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"][note % 12] + (Math.floor(note / 12) - 1);
  }

  // 2. Original example presets, note tables, and arrangements from Python.
  function exampleSong(index = 0) {
    integer(index, 0, EXAMPLE_NAMES.length - 1, "example index");
    if (index === 0) {
      const lead = defaultInstrument("Raster pulse lead");
      Object.assign(lead, { volume: 0.7, pulse: 0.22, cutoff: 6500 });
      Object.assign(lead.envelopes.volume, { attack: 0.004, decay: 0.07, sustain: 0.72, release: 0.045 });
      Object.assign(lead.envelopes.pulse, { attack: 0.18, decay: 0.22, sustain: 0.35, depth: 0.24 });
      Object.assign(lead.envelopes.pitch, { attack: 0, decay: 0.025, sustain: 0, depth: 0.7 });
      const bass = defaultInstrument("Disk drive bass");
      Object.assign(bass, { wave: "saw", volume: 0.85, cutoff: 650 });
      Object.assign(bass.envelopes.volume, { attack: 0.003, decay: 0.1, sustain: 0.35, release: 0.035 });
      Object.assign(bass.envelopes.cutoff, { attack: 0, decay: 0.09, sustain: 0, depth: 2200 });
      const arp = defaultInstrument("Three-note illusion");
      Object.assign(arp, { volume: 0.4, pulse: 0.5, cutoff: 4800 });
      Object.assign(arp.envelopes.volume, { attack: 0.003, decay: 0.065, sustain: 0.15, release: 0.02 });
      const kick = defaultInstrument("SID-style kick");
      Object.assign(kick, { wave: "triangle", volume: 1, cutoff: 1800 });
      Object.assign(kick.envelopes.volume, { attack: 0, decay: 0.13, sustain: 0, release: 0.02 });
      Object.assign(kick.envelopes.pitch, { attack: 0, decay: 0.035, sustain: 0, depth: 30 });
      const snare = defaultInstrument("Noise backbeat");
      Object.assign(snare, { wave: "noise", volume: 0.8, cutoff: 6500 });
      Object.assign(snare.envelopes.volume, { attack: 0, decay: 0.105, sustain: 0, release: 0.02 });
      const hat = defaultInstrument("Pixel hi-hat");
      Object.assign(hat, { wave: "noise", volume: 0.32, cutoff: 10000 });
      Object.assign(hat.envelopes.volume, { attack: 0, decay: 0.025, sustain: 0, release: 0.01 });

      // Four bars of 16 sixteenths. Bass roots A1/F1/C2/G1; thirds set major/minor.
      const roots = [33, 29, 36, 31];
      const thirds = [3, 4, 4, 4];
      const themeA = [
        [69, 72, 76, 79, 76, 72, 71, 76],
        [69, 72, 77, 76, 72, 69, 67, 69],
        [67, 72, 76, 79, 81, 79, 76, 72],
        [71, 74, 79, 77, 74, 71, 67, 68]
      ];
      const themeB = [
        [81, 79, 76, 72, 76, 79, 83, 81],
        [81, 77, 76, 72, 69, 72, 76, 77],
        [79, 76, 72, 67, 72, 76, 79, 84],
        [83, 81, 79, 74, 77, 74, 71, 68]
      ];
      const patterns = [];
      const sections = ["intro", "a", "a-answer", "b", "b-answer", "break", "final", "final-answer"];
      for (const section of sections) {
        const pattern = Array.from({ length: 64 }, () => [null, null, null, null]);
        for (let bar = 0; bar < roots.length; bar++) {
          const root = roots[bar];
          const chord = [root + 24, root + 24 + thirds[bar], root + 31];
          for (let step = 0; step < 16; step++) {
            const row = bar * 16 + step;
            // Cycling root/third/fifth suggests a chord on one monophonic channel.
            if (section !== "break" || step % 2 === 0) pattern[row][2] = { note: chord[step % 3], instrument: 2 };
            if ([0, 3, 6, 8, 11, 14].includes(step) && (section !== "intro" || bar >= 2)) {
              const bassNote = root + ([6, 14].includes(step) ? 12 : step === 11 ? 7 : 0);
              pattern[row][1] = { note: bassNote, instrument: 1 };
              pattern[row + 1][1] = { note: "off", instrument: 1 };
            }
            // Kick/snare/hat share channel 4; decay makes them stop without OFF.
            if (section === "intro" && bar < 2) continue;
            let drum;
            if (section === "break" && bar < 2) drum = step % 4 === 2 ? 5 : null;
            else drum = [0, 8].includes(step) ? 3 : [4, 12].includes(step) ? 4 : step % 2 === 0 ? 5 : null;
            if (bar === 3 && section.endsWith("answer") && step >= 12) drum = [4, 5, 4, 4][step - 12];
            if (drum !== null) pattern[row][3] = { note: drum === 3 ? 36 : 60, instrument: drum };
          }
          const melody = section.startsWith("b") ? themeB[bar] : themeA[bar];
          const steps = [0, 2, 5, 6, 8, 10, 12, 14];
          for (let phraseNote = 0; phraseNote < steps.length; phraseNote++) {
            const step = steps[phraseNote];
            if (section === "intro" && (bar !== 3 || step < 8)) continue;
            if (section === "break" && ![0, 8].includes(step)) continue;
            let note = melody[phraseNote];
            if (section.endsWith("answer") && bar >= 2 && [4, 6].includes(phraseNote)) note += 12;
            const row = bar * 16 + step;
            pattern[row][0] = { note, instrument: 0 };
            if ([2, 6, 10, 14].includes(step)) pattern[row + 1][0] = { note: "off", instrument: 0 };
          }
        }
        patterns.push(pattern);
      }
      // Intro -> hook/reply twice -> contrast -> breakdown -> finale; G returns to A.
      return validateSong({ version: 1, title: EXAMPLE_NAMES[index], bpm: 144, rows: 64,
        patterns, order: [0, 1, 2, 1, 2, 3, 4, 5, 6, 7], instruments: [lead, bass, arp, kick, snare, hat] });
    }

    const lead = defaultInstrument("Comet lead");
    Object.assign(lead, { wave: ["square", "triangle", "saw"][index], volume: 0.55,
      cutoff: [7000, 4200, 3200][index], pulse: 0.3 });
    Object.assign(lead.envelopes.volume, { decay: 0.09, sustain: 0.5, release: 0.1 });
    Object.assign(lead.envelopes.cutoff, { depth: 2200, decay: 0.16, sustain: 0.1 });
    const bass = defaultInstrument("Orbit bass");
    Object.assign(bass, { wave: "triangle", volume: 0.75, cutoff: 1600 });
    Object.assign(bass.envelopes.volume, { decay: 0.12, sustain: 0.5 });
    const kick = defaultInstrument("Tiny kick");
    Object.assign(kick, { wave: "sine", volume: 0.85, cutoff: 1800 });
    Object.assign(kick.envelopes.volume, { attack: 0, decay: 0.11, sustain: 0, release: 0.04 });
    Object.assign(kick.envelopes.pitch, { attack: 0, decay: 0.045, sustain: 0, depth: 20 });
    const hat = defaultInstrument("Pixel snare");
    Object.assign(hat, { wave: "noise", volume: 0.35, cutoff: 6500 });
    Object.assign(hat.envelopes.volume, { attack: 0, decay: 0.055, sustain: 0, release: 0.025 });
    const melodies = [[72, 76, 79, 83, 79, 76, 74, 71],
      [69, 72, 76, 74, 81, 76, 72, 67], [74, 77, 81, 84, 79, 77, 72, 69]];
    const roots = [[36, 41], [33, 38], [38, 34]][index];
    const patterns = [];
    for (let part = 0; part < 2; part++) {
      const rows = Array.from({ length: 32 }, () => [null, null, null, null]);
      for (let row = 0; row < 32; row++) {
        if (row % 4 === 0) rows[row][0] = { note: melodies[index][(Math.floor(row / 4) + part * 3) % 8] + (part === 0 ? 0 : -2), instrument: 0 };
        if (row % 4 === 3) rows[row][0] = { note: "off", instrument: 0 };
        if (row % 8 === 0) rows[row][1] = { note: roots[part] + (row === 24 ? 7 : 0), instrument: 1 };
        if (row % 8 === 6) rows[row][1] = { note: "off", instrument: 1 };
        if (row % 8 === 0 || (part === 1 && row === 22)) rows[row][2] = { note: 36, instrument: 2 };
        if (row % 4 === 2 || row % 8 === 4) rows[row][3] = { note: 60, instrument: 3 };
      }
      patterns.push(rows);
    }
    return validateSong({ version: 1, title: EXAMPLE_NAMES[index], bpm: [132, 112, 148][index],
      rows: 32, patterns, order: [0, 1], instruments: [lead, bass, kick, hat] });
  }

  // 3. Timing -> event scheduling -> envelopes -> oscillator -> filter -> mix.
  function roundEven(value) {
    const lower = Math.floor(value);
    const fraction = value - lower;
    return fraction === 0.5 ? lower + (lower % 2 !== 0 ? 1 : 0) : Math.round(value);
  }

  /** A sixteenth lasts 15/BPM seconds. Round absolute boundaries (not lengths)
   * to avoid cumulative drift, using Python's nearest-even rule for exact ties.
   */
  function rowSample(row, bpm, rate = SAMPLE_RATE) {
    return roundEven(row * rate * 15 / bpm);
  }

  function sampleRateCheck(rate) {
    if (rate !== 22050 && rate !== 44100) throw new RangeError("sampleRate must be 22050 or 44100");
  }

  function checkAbort(signal) {
    if (signal && signal.aborted) {
      const error = new Error("Rendering canceled");
      error.name = "AbortError";
      throw error;
    }
  }

  // The held ADSR curve: rise t/A, settle 1-(1-S)*(t-A)/D, then hold S.
  // Release starts from this curve at the gate, even if OFF interrupts attack.
  function heldLevel(t, attack, decay, sustain) {
    if (t < 0) return 0;
    if (attack && t < attack) return t / attack;
    if (decay && t < attack + decay) return 1 - (1 - sustain) * (t - attack) / decay;
    return sustain;
  }

  /** Shared raw-PCM pipeline for songs and auditions. Only four 256-sample
   * envelope buffers are needed per voice; no full-length intermediate waves.
   * Progress is a 0..1 fraction of voice samples plus the final mixing pass.
   * Time-budgeted macrotask yields let painting, input, and AbortSignal run.
   */
  async function synthesize(pcm, jobs, onProgress, signal) {
    const total = pcm.length + jobs.reduce((sum, job) => sum + Math.max(0, Math.min(job.end, pcm.length) - job.start), 0);
    let done = 0;
    let blocks = 0;
    let lastYield = Date.now();
    const levels = TARGETS.map(() => new Float64Array(256));
    async function pause() {
      checkAbort(signal);
      onProgress(total ? done / total : 1);
      await new Promise(resolve => setTimeout(resolve, 0));
      checkAbort(signal);
      lastYield = Date.now();
    }
    await pause();
    for (const job of jobs) {
      const { start, gate, end, instrument: inst, note, rate, seed } = job;
      const envs = TARGETS.map(target => inst.envelopes[target]);
      const gateSeconds = (gate - start) / rate;
      const stages = envs.map((env, index) => {
        const attack = Math.max(env.attack, index === 0 ? ATTACK_FLOOR : 0);
        return { attack, decay: env.decay, sustain: env.sustain,
          release: Math.max(env.release, index === 0 ? RELEASE_FLOOR : 0),
          gateLevel: heldLevel(gateSeconds, attack, env.decay, env.sustain) };
      });
      let phase = 0;
      let previous = 0;
      let randomState = seed >>> 0;
      for (let offset = start; offset < Math.min(end, pcm.length); offset += 256) {
        const count = Math.min(256, end - offset, pcm.length - offset);
        let cutoffSum = 0;
        for (let i = 0; i < count; i++) {
          const t = (offset + i - start) / rate;
          for (let target = 0; target < TARGETS.length; target++) {
            const stage = stages[target];
            levels[target][i] = t >= gateSeconds
              ? (stage.release ? stage.gateLevel * Math.max(0, 1 - (t - gateSeconds) / stage.release) : 0)
              : heldLevel(t, stage.attack, stage.decay, stage.sustain);
          }
          cutoffSum += Math.min(rate * 0.45, Math.max(100, inst.cutoff + envs[2].depth * levels[2][i]));
        }
        // One mean cutoff per block, matching Python. Its FFT plus starting-
        // memory correction computes exactly this one-pole recurrence:
        // a=exp(-2*pi*fc/fs); y[n]=(1-a)*x[n]+a*y[n-1]. No FFT is needed here.
        const coefficient = Math.exp(-2 * Math.PI * (cutoffSum / count) / rate);
        let advances = 0;
        for (let i = 0; i < count; i++) {
          // MIDI 69=A4=440Hz; +12 semitones doubles f. Advance f/fs cycles.
          // Cap the fundamental below Nyquist; saw/pulse harmonics still alias.
          const frequency = Math.min(rate * 0.45, 440 * 2 ** ((note - 69 + inst.tune + envs[1].depth * levels[1][i]) / 12));
          const increment = frequency / rate;
          advances += increment;
          // Like Python's cumsum, use the phase BEFORE this sample's advance.
          // JS/NumPy power and block-sum rounding can differ at an exact wave
          // edge: saw/pulse may then put that rare sample on opposite sides.
          const cycle = (phase + advances - increment) % 1;
          let wave;
          if (inst.wave === "sine") wave = Math.sin(2 * Math.PI * cycle);
          else if (inst.wave === "triangle") wave = 1 - 4 * Math.abs(cycle - 0.5);
          else if (inst.wave === "saw") wave = 2 * cycle - 1;
          else if (inst.wave === "square") {
            const pulse = Math.min(0.95, Math.max(0.05, inst.pulse + envs[3].depth * levels[3][i]));
            wave = cycle < pulse ? 1 : -1;
          } else {
            // Mulberry32: a seeded 32-bit PRNG, stable across JS runs. Uniform
            // noise in [-1,1), deliberately NOT bit-identical to NumPy's PCG64.
            randomState = (randomState + 0x6d2b79f5) >>> 0;
            let bits = Math.imul(randomState ^ (randomState >>> 15), randomState | 1);
            bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
            wave = ((bits ^ (bits >>> 14)) >>> 0) / 4294967296 * 2 - 1;
          }
          previous = (1 - coefficient) * wave + coefficient * previous;
          let amp = 1 - envs[0].depth + envs[0].depth * levels[0][i];
          // Independent 3ms attack/5ms end fades prevent clicks even at depth 0,
          // and fade stolen voices while their replacements begin to sound.
          amp *= Math.min(1, (offset + i - start) / (rate * ATTACK_FLOOR));
          amp *= Math.min(1, Math.max(0, (end - offset - i) / (rate * RELEASE_FLOOR)));
          // Assignment rounds each voice addition to float32, just like NumPy.
          pcm[offset + i] += previous * amp * inst.volume * 0.18;
        }
        phase = (phase + advances) % 1;
        done += count;
        if (++blocks % 16 === 0 && Date.now() - lastYield >= 8) await pause();
      }
    }
    // Voices add with .18 headroom; tanh gently approaches +/-1. It colors
    // peaks rather than hard-clipping, and does not normalize quiet songs.
    for (let offset = 0; offset < pcm.length; offset += 8192) {
      const end = Math.min(offset + 8192, pcm.length);
      for (let i = offset; i < end; i++) pcm[i] = Math.tanh(pcm[i]);
      done += end - offset;
      if (Date.now() - lastYield >= 8) await pause();
    }
    checkAbort(signal);
    onProgress(1);
    checkAbort(signal);
  }

  /** Render a snapshot, including release; no playback/device dependencies.
   * Loop mode stores startup+repeat (two bodies). Three event cycles let notes
   * cross both seams; matching per-cycle seeds repeat each noise recipe.
   * Validation caps one pass including release at 120s, hence at most ~42 MB
   * of PCM in 44100Hz loop mode. Progress/cancellation also cover final tanh.
   */
  async function renderSong(song, { sampleRate = SAMPLE_RATE, muted = [], loop = false,
    onProgress = () => {}, signal = null } = {}) {
    validateSong(song);
    sampleRateCheck(sampleRate);
    if (typeof loop !== "boolean") throw new TypeError("loop must be a boolean");
    if (typeof onProgress !== "function") throw new TypeError("onProgress must be a function");
    if (muted == null || typeof muted[Symbol.iterator] !== "function") throw new TypeError("muted must contain channel indexes 0..3");
    const mutedSet = new Set();
    for (const channel of muted) {
      integer(channel, 0, 3, "muted channel");
      mutedSet.add(channel);
    }
    checkAbort(signal);
    song = JSON.parse(JSON.stringify(song));
    const bodySamples = rowSample(song.rows * song.order.length, song.bpm, sampleRate);
    const tail = Math.ceil(tailSeconds(song) * sampleRate);
    const pcm = new Float32Array(loop ? 2 * bodySamples : bodySamples + tail);
    const jobs = [];
    for (let channel = 0; channel < 4; channel++) {
      if (mutedSet.has(channel)) continue;
      const events = [];
      const cycles = loop ? 3 : 1;
      for (let cycle = 0; cycle < cycles; cycle++) {
        for (let orderIndex = 0; orderIndex < song.order.length; orderIndex++) {
          const pattern = song.patterns[song.order[orderIndex]];
          for (let row = 0; row < song.rows; row++) {
            const cell = pattern[row][channel];
            if (cell !== null) events.push({ position: cycle * bodySamples + rowSample(orderIndex * song.rows + row, song.bpm, sampleRate), cell });
          }
        }
      }
      let nextNote = pcm.length + tail;
      const followingNotes = new Array(events.length);
      for (let index = events.length - 1; index >= 0; index--) {
        followingNotes[index] = nextNote;
        if (events[index].cell.note !== "off") nextNote = events[index].position;
      }
      for (let index = 0; index < events.length; index++) {
        const { position: start, cell } = events[index];
        if (cell.note === "off" || start >= pcm.length) continue;
        const instrument = song.instruments[cell.instrument];
        // The very next event closes the gate (OFF or another note). Only a
        // new note steals the release, allowing a 5ms overlap instead of a cut.
        const gate = index + 1 < events.length ? events[index + 1].position : bodySamples;
        const release = Math.max(instrument.envelopes.volume.release, RELEASE_FLOOR);
        const end = Math.min(gate + Math.ceil(release * sampleRate), followingNotes[index] + Math.ceil(RELEASE_FLOOR * sampleRate));
        jobs.push({ start, gate, end, instrument, note: cell.note, rate: sampleRate,
          seed: channel * 100003 + index % Math.max(1, Math.floor(events.length / cycles)) });
      }
    }
    await synthesize(pcm, jobs, onProgress, signal);
    return { pcm, bodySamples, sampleRate, loopStart: loop ? bodySamples : 0 };
  }

  /** Render a single note held for .45 seconds, followed by its volume release. */
  async function auditionInstrument(inst, note = 60, { sampleRate = SAMPLE_RATE, signal = null } = {}) {
    validateInstrument(inst);
    integer(note, 24, 107, "note");
    sampleRateCheck(sampleRate);
    checkAbort(signal);
    inst = JSON.parse(JSON.stringify(inst));
    const bodySamples = roundEven(0.45 * sampleRate);
    const release = Math.max(inst.envelopes.volume.release, RELEASE_FLOOR);
    const pcm = new Float32Array(bodySamples + Math.ceil(release * sampleRate));
    await synthesize(pcm, [{ start: 0, gate: bodySamples, end: pcm.length,
      instrument: inst, note, rate: sampleRate, seed: 0 }], () => {}, signal);
    return { pcm, bodySamples, sampleRate, loopStart: 0 };
  }

  // 4. Complete mono signed-16-bit little-endian WAV, returned as bytes.
  /** Match Python's clip * 32767 then truncation (not rounding): both full-scale
   * endpoints are +/-32767. NumPy float32 multiplication rounds BEFORE its
   * integer cast, so Math.fround here preserves that detail at integer edges.
   */
  function exportWav(pcm, sampleRate = SAMPLE_RATE) {
    sampleRateCheck(sampleRate);
    if (!(pcm instanceof Float32Array)) throw new TypeError("pcm must be a Float32Array");
    if (pcm.length > 2 * 120 * sampleRate) throw new RangeError("PCM must not exceed 240 seconds");
    const bytes = new Uint8Array(44 + pcm.length * 2);
    const view = new DataView(bytes.buffer);
    for (const [offset, tag] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]]) {
      for (let i = 0; i < tag.length; i++) bytes[offset + i] = tag.charCodeAt(i);
    }
    view.setUint32(4, bytes.length - 8, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM format, not compressed audio.
    view.setUint16(22, 1, true); // One mono channel.
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      if (!Number.isFinite(pcm[i])) throw new TypeError("PCM samples must be finite");
      view.setInt16(44 + i * 2, Math.trunc(Math.fround(Math.min(1, Math.max(-1, pcm[i])) * 32767)), true);
    }
    return bytes;
  }

  root.Chiptune = { SAMPLE_RATE, WAVES, TARGETS, EXAMPLE_NAMES, defaultInstrument,
    blankSong, validateSong, exampleSong, noteName, rowSample, renderSong,
    exportWav, auditionInstrument };
})(typeof globalThis !== "undefined" ? globalThis : window);
