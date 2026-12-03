(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const engine = globalThis.Chiptune;
  const clone = value => JSON.parse(JSON.stringify(value));
  const storageKey = 'chiptune.browser.song.v1';
  let song, pattern = 0, row = 0, channel = 0, instrument = 0;
  let octave = 4, step = 1, target = 'volume';
  let context = null, source = null, job = null, generation = 0, animation = 0;
  let playback = null, highlighted = null, lastPosition = '';
  let dirty = false, persisted = false, revision = 0, loadGeneration = 0;
  let envelopeDrag = null, envelopeScale = 1;
  const muted = [false, false, false, false];
  const solo = [false, false, false, false];
  const pianoKeys = 'zsxdcvgbhnjm';
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const baseSpecs = [
    ['volume', 'Volume', 'level 0-1', 0, 1, .01],
    ['tune', 'Tuning', 'semitones', -24, 24, .1],
    ['pulse', 'Pulse width', 'cycle fraction; square only', .05, .95, .01],
    ['cutoff', 'Cutoff', 'Hz; brightness', 100, 18000, 1]
  ];
  const depthSpecs = {
    volume: ['level 0-1', 0, 1, .01], pitch: ['semitones', -48, 48, .1],
    cutoff: ['Hz', -18000, 18000, 1], pulse: ['cycle fraction', -.9, .9, .01]
  };
  const targetHints = {
    volume: 'Volume multiplier = 1 - depth + depth * ADSR. Depth 1 follows the full envelope; 0 keeps base loudness.',
    pitch: 'Pitch = base tuning + depth * ADSR, in semitones. Depth 12 moves up one octave at the peak.',
    cutoff: 'Cutoff = base cutoff + depth * ADSR, in Hz. Positive depth opens brightness; negative depth darkens it.',
    pulse: 'Pulse width = base pulse + depth * ADSR. Moves the square wave duty cycle; other waves ignore it.'
  };

  function status(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(song));
      persisted = true;
      $('storage-status').textContent = 'Autosaved in this browser';
    } catch (_) {
      persisted = false;
      $('storage-status').textContent = 'Autosave unavailable / Save JSON';
    }
  }

  function edit(change, refresh = () => {}) {
    const candidate = clone(song);
    try {
      change(candidate);
      engine.validateSong(candidate);
      song = candidate;
      revision++;
      dirty = true;
      persist();
      refresh();
      status((source || job ? 'Snapshot unchanged. Stop and replay to hear edits.' : 'Composition updated.') +
        (!persisted ? ' Autosave unavailable; download JSON to keep your work.' : ''));
      return true;
    } catch (error) {
      refresh();
      status(`Edit not applied: ${error.message}`, true);
      return false;
    }
  }

  function options(id, entries, selected) {
    const select = $(id);
    select.replaceChildren(...entries.map(([value, text]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      return option;
    }));
    select.value = String(selected);
  }

  function songFields() {
    $('song-title').value = song.title;
    $('tempo').value = song.bpm;
    $('length').value = song.rows;
    $('order').value = song.order.map(index => index + 1).join(' ');
  }

  function patternOptions() {
    options('pattern', song.patterns.map((_, index) => [index, `Pattern ${String(index + 1).padStart(2, '0')}`]), pattern);
    $('new-pattern').disabled = $('copy-pattern').disabled = song.patterns.length >= 16;
  }

  function instrumentOptions() {
    const entries = song.instruments.map((inst, index) => [index, `${String(index).padStart(2, '0')} / ${inst.name}`]);
    options('instrument', entries, instrument);
    options('entry-instrument', entries, instrument);
    $('new-instrument').disabled = $('copy-instrument').disabled = song.instruments.length >= 32;
  }

  function cellText(button, cell, r, c) {
    button.classList.toggle('empty', cell === null);
    button.classList.toggle('off', cell?.note === 'off');
    const name = cell === null ? '...' : engine.noteName(cell.note);
    button.firstChild.textContent = name;
    button.lastChild.textContent = cell === null ? '..' : String(cell.instrument).padStart(2, '0');
    button.setAttribute('aria-label', `Row ${r.toString(16).toUpperCase().padStart(2, '0')}, channel ${c + 1}, ${cell === null ? 'empty, sustain' : `${name}, instrument ${cell.instrument}`}`);
  }

  function drawPattern() {
    const fragment = document.createDocumentFragment();
    for (let r = 0; r < song.rows; r++) {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = r.toString(16).toUpperCase().padStart(2, '0');
      tr.append(th);
      for (let c = 0; c < 4; c++) {
        const td = document.createElement('td');
        const button = document.createElement('button');
        button.className = 'cell';
        button.dataset.row = r;
        button.dataset.channel = c;
        button.append(document.createElement('span'), document.createElement('span'));
        button.lastChild.className = 'inst-number';
        cellText(button, song.patterns[pattern][r][c], r, c);
        td.append(button);
        tr.append(td);
      }
      fragment.append(tr);
    }
    highlighted = null;
    $('pattern-body').replaceChildren(fragment);
    selectCell(row, channel, false);
  }

  function selectedButton() {
    return $('pattern-body').children[row]?.children[channel + 1]?.firstChild;
  }

  function selectCell(r, c, focus = true) {
    const old = selectedButton();
    if (old) { old.classList.remove('selected'); old.tabIndex = -1; old.setAttribute('aria-pressed', 'false'); }
    row = Math.max(0, Math.min(song.rows - 1, r));
    channel = Math.max(0, Math.min(3, c));
    for (const button of $('pattern-body').querySelectorAll('.cell')) button.tabIndex = -1;
    const button = selectedButton();
    button.classList.add('selected');
    button.tabIndex = 0;
    button.setAttribute('aria-pressed', 'true');
    $('selection').textContent = `ROW ${row.toString(16).toUpperCase().padStart(2, '0')} / CH ${channel + 1}`;
    if (focus) {
      button.focus({ preventScroll: true });
      const scroller = $('tracker');
      const cellRect = button.getBoundingClientRect(), rect = scroller.getBoundingClientRect();
      if (cellRect.top < rect.top) scroller.scrollTop -= rect.top - cellRect.top + 10;
      if (cellRect.bottom > rect.bottom) scroller.scrollTop += cellRect.bottom - rect.bottom + 10;
    }
  }

  function setPattern(index, focus = false) {
    pattern = (index + song.patterns.length) % song.patterns.length;
    $('pattern').value = pattern;
    drawPattern();
    if (focus) selectCell(row, channel);
  }

  function enterNote(note, focus = true) {
    const r = row, c = channel;
    if (edit(candidate => {
      candidate.patterns[pattern][r][c] = note === null ? null : { note, instrument };
    }, () => cellText(selectedButton(), song.patterns[pattern][r][c], r, c))) {
      selectCell((r + step) % song.rows, c, focus);
    }
  }

  function effectiveMuted() {
    const hasSolo = solo.some(Boolean);
    return muted.map((value, index) => value || (hasSolo && !solo[index]) ? index : -1).filter(index => index >= 0);
  }

  function channelControls() {
    const off = effectiveMuted();
    for (let c = 0; c < 4; c++) {
      const element = $('channel-heads').children[c + 1];
      element.classList.toggle('is-muted', off.includes(c));
      element.querySelector('[data-mode="mute"]').setAttribute('aria-pressed', String(muted[c]));
      element.querySelector('[data-mode="solo"]').setAttribute('aria-pressed', String(solo[c]));
    }
  }

  function parameter(parent, key, label, hint, low, high, increment, envelope = false) {
    const container = document.createElement('div');
    container.className = 'parameter';
    const id = `${envelope ? 'env' : 'base'}-${key}`;
    const text = document.createElement('label');
    text.htmlFor = `${id}-number`;
    text.textContent = label;
    const units = document.createElement('span');
    units.id = `${id}-hint`;
    units.textContent = hint;
    text.append(units);
    const range = document.createElement('input'), number = document.createElement('input');
    range.type = 'range'; number.type = 'number';
    range.id = `${id}-range`; number.id = `${id}-number`;
    for (const input of [range, number]) {
      input.min = low; input.max = high;
      input.step = input === range ? increment : 'any';
      input.setAttribute('aria-describedby', units.id);
      input.setAttribute('aria-label', `${envelope ? target + ' ' : ''}${label}, ${hint}${input === range ? ', slider' : ''}`);
    }
    const restore = () => {
      const value = envelope ? song.instruments[instrument].envelopes[target][key] : song.instruments[instrument][key];
      number.value = value;
      range.value = value;
      if (envelope) updateEnvelopeGraph();
    };
    const apply = input => {
      edit(candidate => {
        const value = input.value.trim() === '' ? NaN : Number(input.value);
        const inst = candidate.instruments[instrument];
        if (envelope) inst.envelopes[target][key] = value;
        else inst[key] = value;
      }, restore);
    };
    range.addEventListener('input', () => apply(range));
    number.addEventListener('change', () => apply(number));
    container.append(text, range, number);
    parent.append(container);
    restore();
  }

  function envelopeFields() {
    endEnvelopeDrag();
    $('target').value = target;
    $('target-hint').textContent = targetHints[target];
    $('envelope-parameters').replaceChildren();
    for (const [key, label, hint, low, high, increment] of [
      ['attack', 'Attack', 'seconds', 0, 10, .005],
      ['decay', 'Decay', 'seconds', 0, 10, .005],
      ['sustain', 'Sustain', 'level 0-1', 0, 1, .01],
      ['release', 'Release', 'seconds', 0, 10, .005],
      ['depth', 'Depth', ...depthSpecs[target]]
    ]) parameter($('envelope-parameters'), key, label, hint, low, high, increment, true);
    updateEnvelopeGraph();
  }

  function updateEnvelopeGraph() {
    const env = song.instruments[instrument].envelopes[target];
    const hold = .3, end = env.attack + env.decay + hold + env.release;
    if (!envelopeDrag) envelopeScale = Math.max(1, Math.ceil(end * 1.25 * 10) / 10);
    const x = seconds => 36 + seconds / envelopeScale * 412;
    const y = level => 180 - level * 156;
    const peak = x(env.attack), settled = x(env.attack + env.decay);
    const released = x(env.attack + env.decay + hold), finish = x(end), level = y(env.sustain);
    const curve = `M 36 180 L ${peak} 24 L ${settled} ${level} L ${released} ${level} L ${finish} 180`;
    $('adsr-curve').setAttribute('d', curve);
    $('adsr-fill').setAttribute('d', `${curve} Z`);
    $('adsr-hold').setAttribute('d', `M ${settled} ${level} H ${released}`);
    $('adsr-hold-label').setAttribute('x', (settled + released) / 2);
    $('adsr-axis-end').textContent = `${envelopeScale.toFixed(1)} s`;
    $('adsr-scale').textContent = `${target} / level 0-1`;
    for (const [stage, px, py, value, description] of [
      ['attack', peak, 24, env.attack, `Rise to peak: ${env.attack.toFixed(3)} seconds`],
      ['decay', settled, level, env.decay, `Decay: ${env.decay.toFixed(3)} seconds; sustain level: ${env.sustain.toFixed(2)}`],
      ['release', finish, 180, env.release, `Fade from sustain to zero: ${env.release.toFixed(3)} seconds`]
    ]) {
      const handle = $(`adsr-${stage}`);
      handle.setAttribute('transform', `translate(${px} ${py})`);
      handle.setAttribute('aria-valuenow', value);
      handle.setAttribute('aria-valuetext', description);
    }
  }

  function endEnvelopeDrag() {
    const drag = envelopeDrag;
    envelopeDrag = null;
    if (drag && drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
  }

  function changeEnvelope(values) {
    edit(candidate => {
      const env = candidate.instruments[instrument].envelopes[target];
      for (const [key, value] of Object.entries(values)) {
        env[key] = Math.round(Math.max(0, Math.min(key === 'sustain' ? 1 : 10, value)) * 1000) / 1000;
      }
    }, () => {
      const env = song.instruments[instrument].envelopes[target];
      for (const key of ['attack', 'decay', 'sustain', 'release']) {
        $(`env-${key}-number`).value = env[key];
        $(`env-${key}-range`).value = env[key];
      }
      updateEnvelopeGraph();
    });
  }

  function instrumentFields() {
    const inst = song.instruments[instrument];
    $('instrument-name').value = inst.name;
    $('wave').value = inst.wave;
    $('base-parameters').replaceChildren();
    for (const spec of baseSpecs) parameter($('base-parameters'), ...spec);
    envelopeFields();
  }

  function setInstrument(index) {
    instrument = (index + song.instruments.length) % song.instruments.length;
    $('instrument').value = $('entry-instrument').value = instrument;
    instrumentFields();
  }

  function setOctave(value) {
    octave = Math.max(1, Math.min(7, value));
    $('octave').value = octave;
    $('audition-note').textContent = `C${octave} / selected octave`;
    for (const button of $('note-keypad').children) {
      button.setAttribute('aria-label', `Enter ${notes[Number(button.dataset.note)]}${octave} at selected cell`);
    }
  }

  function drawPreview(result) {
    const canvas = $('waveform'), ctx = canvas.getContext('2d');
    $('sample-count').textContent = `${result.pcm.length.toLocaleString()} samples / ${(result.pcm.length / result.sampleRate).toFixed(2)} s`;
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = '#344334';
    ctx.beginPath(); ctx.moveTo(0, height / 2); ctx.lineTo(width, height / 2); ctx.stroke();
    ctx.strokeStyle = '#c5ee88';
    ctx.beginPath();
    // A min/max column preserves short transients without painting every sample.
    for (let x = 0; x < width; x++) {
      const start = Math.floor(x * result.pcm.length / width);
      const end = Math.min(result.pcm.length, Math.max(start + 1, Math.floor((x + 1) * result.pcm.length / width)));
      let low = 1, high = -1;
      for (let i = start; i < end; i++) { low = Math.min(low, result.pcm[i]); high = Math.max(high, result.pcm[i]); }
      ctx.moveTo(x, height / 2 - high * height * .45);
      ctx.lineTo(x, height / 2 - low * height * .45);
    }
    ctx.stroke();
    if (result.loopStart) {
      const x = result.loopStart / result.pcm.length * width;
      ctx.strokeStyle = '#ffc36a'; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
  }

  function clearPlayhead() {
    cancelAnimationFrame(animation);
    if (highlighted) highlighted.classList.remove('playing');
    highlighted = null;
    lastPosition = '';
    $('position').textContent = 'ORDER -- / ROW --';
  }

  function updatePlayhead() {
    if (!source || !playback) return;
    const { snapshot, result, started, loop, boundaries } = playback;
    let sample = Math.max(0, Math.floor((context.currentTime - started) * result.sampleRate));
    if (loop && sample >= result.bodySamples) {
      sample = (sample - result.bodySamples) % (result.pcm.length - result.bodySamples);
    }
    const totalRows = snapshot.rows * snapshot.order.length;
    let low = 0, high = totalRows;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (boundaries[mid] <= sample) low = mid; else high = mid - 1;
    }
    const inTail = low >= totalRows;
    const orderIndex = Math.floor(low / snapshot.rows), playingRow = low % snapshot.rows;
    const text = inTail ? 'RELEASE TAIL' : `ORDER ${String(orderIndex + 1).padStart(2, '0')} / P${String(snapshot.order[orderIndex] + 1).padStart(2, '0')} / ROW ${playingRow.toString(16).toUpperCase().padStart(2, '0')}`;
    if (text !== lastPosition) { $('position').textContent = text; lastPosition = text; }
    const element = !inTail && snapshot.order[orderIndex] === pattern ? $('pattern-body').children[playingRow] : null;
    if (element !== highlighted) {
      if (highlighted) highlighted.classList.remove('playing');
      highlighted = element;
      if (highlighted) highlighted.classList.add('playing');
    }
    animation = requestAnimationFrame(updatePlayhead);
  }

  function stop(message = 'Stopped. Pending renders cancelled.') {
    generation++;
    if (job) job.abort();
    job = null;
    const old = source;
    source = null;
    playback = null;
    if (old) {
      old.onended = null;
      try { old.stop(); } catch (_) { /* Source may already have ended. */ }
      old.disconnect();
    }
    clearPlayhead();
    $('progress').hidden = true;
    $('play').textContent = 'Play song';
    status(message);
  }

  function download(data, type, extension, title) {
    const blob = new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const name = title.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'chiptune';
    link.download = `${name}.${extension}`;
    document.body.append(link);
    try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }

  async function render(mode) {
    stop('Preparing snapshot...');
    const token = generation;
    const controller = new AbortController();
    job = controller;
    const snapshot = clone(song), editRevision = revision;
    const auditionRecipe = clone(snapshot.instruments[instrument]);
    const auditionNote = (octave + 1) * 12;
    const loop = mode === 'play' && $('loop').checked;
    const mutedChannels = effectiveMuted();
    $('progress').hidden = false;
    $('progress').value = 0;
    $('play').textContent = 'Cancel render';
    status(mode === 'export' ? 'Rendering WAV snapshot...' : 'Rendering PCM snapshot...');
    try {
      // Open/resume in the original click stack, before any asynchronous synthesis.
      let resumed = Promise.resolve();
      if (mode !== 'export') {
        if (!globalThis.AudioContext) throw new Error('Web Audio is unavailable in this browser. JSON and WAV export still work.');
        if (!context) context = new AudioContext();
        resumed = context.resume();
      }
      await resumed;
      if (token !== generation) return;
      const onProgress = value => {
        if (token !== generation) return;
        const fraction = Number(value);
        if (Number.isFinite(fraction)) $('progress').value = Math.max(0, Math.min(1, fraction));
      };
      const result = mode === 'audition'
        ? await engine.auditionInstrument(auditionRecipe, auditionNote, { sampleRate: engine.SAMPLE_RATE, signal: controller.signal })
        : await engine.renderSong(snapshot, { sampleRate: engine.SAMPLE_RATE, muted: mutedChannels, loop, onProgress, signal: controller.signal });
      if (token !== generation || controller.signal.aborted) return;
      if (!(result.pcm instanceof Float32Array) || !result.pcm.length || !Number.isFinite(result.sampleRate) || result.sampleRate <= 0) throw new Error('Sound engine returned an invalid PCM buffer.');
      drawPreview(result);
      job = null;
      $('progress').hidden = true;
      if (mode === 'export') {
        download(engine.exportWav(result.pcm, result.sampleRate), 'audio/wav', 'wav', snapshot.title);
        $('play').textContent = 'Play song';
        status(`WAV download requested. One pass, ${result.sampleRate} Hz mono, current mute/solo snapshot.`);
        return;
      }
      if (context.state !== 'running') throw new Error('Audio context is not running. Click Play again to resume audio.');
      const buffer = context.createBuffer(1, result.pcm.length, result.sampleRate);
      buffer.getChannelData(0).set(result.pcm);
      const next = context.createBufferSource();
      next.buffer = buffer;
      if (loop) {
        if (!(result.bodySamples > 0 && result.bodySamples < result.pcm.length)) throw new Error('Sound engine returned invalid loop boundaries.');
        next.loop = true;
        next.loopStart = result.bodySamples / result.sampleRate;
        next.loopEnd = result.pcm.length / result.sampleRate;
      }
      next.connect(context.destination);
      source = next;
      next.onended = () => {
        if (source !== next) return;
        next.disconnect(); source = null; playback = null;
        clearPlayhead(); $('play').textContent = 'Play song';
        status('Playback finished. Edit a cell or replay your song.');
      };
      const started = context.currentTime;
      if (mode === 'play') {
        const boundaries = Array.from({ length: snapshot.rows * snapshot.order.length + 1 }, (_, index) => engine.rowSample(index, snapshot.bpm, result.sampleRate));
        playback = { snapshot, result, started, loop, boundaries };
      }
      next.start(started);
      $('play').textContent = 'Stop playback';
      status(`${mode === 'audition' ? 'Auditioning recipe' : loop ? 'Playing startup, then steady-state loop' : 'Playing song snapshot'}.${revision !== editRevision ? ' Edits made during rendering need replay.' : ''}`);
      if (playback) updatePlayhead();
    } catch (error) {
      if (token !== generation) return;
      stop();
      status(`Audio/render failed: ${error.message}`, true);
    }
  }

  function replaceSong(next, message, skipConfirm = false) {
    engine.validateSong(next);
    if (!skipConfirm && !confirm('Replace the current composition? Save JSON first if you want a separate copy.')) return;
    stop();
    song = clone(next);
    pattern = row = channel = instrument = 0;
    muted.fill(false); solo.fill(false);
    revision++; dirty = true;
    persist();
    songFields(); patternOptions(); instrumentOptions(); drawPattern(); instrumentFields(); channelControls();
    $('tracker').scrollTop = 0;
    $('sample-count').textContent = 'No PCM rendered';
    $('waveform').getContext('2d')?.clearRect(0, 0, $('waveform').width, $('waveform').height);
    status(message + (!persisted ? ' Autosave unavailable; use Save JSON.' : ''));
  }

  try {
    if (!engine) throw new Error('synth.js did not load. Keep index.html, style.css, app.js and synth.js together, then reload.');
    song = engine.blankSong();
    engine.validateSong(song);
    let restoreMessage = 'Ready. Load an example or select a cell and enter notes.';
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored !== null) {
        if (new Blob([stored]).size > 2000000) throw new Error('Stored song exceeds 2 MB');
        const restored = JSON.parse(stored);
        engine.validateSong(restored);
        song = restored;
        persisted = true;
        $('storage-status').textContent = 'Restored from this browser';
        restoreMessage = 'Browser composition restored. Playback starts from the beginning.';
      } else $('storage-status').textContent = 'Autosave on first edit';
    } catch (error) {
      $('storage-status').textContent = 'Storage unavailable or invalid';
      restoreMessage = `Storage not restored: ${error.message}. Original storage is untouched until you edit; Save JSON remains available.`;
    }
    options('example', engine.EXAMPLE_NAMES.map((name, index) => [index, name]), 0);
    options('wave', engine.WAVES.map(name => [name, name]), song.instruments[0].wave);
    options('target', engine.TARGETS.map(name => [name, name]), target);
    options('octave', Array.from({ length: 7 }, (_, index) => [index + 1, index + 1]), octave);
    for (let c = 0; c < 4; c++) {
      const element = document.createElement('div'); element.className = 'channel';
      const label = document.createElement('strong'); label.textContent = `CH ${c + 1}`; element.append(label);
      for (const mode of ['mute', 'solo']) {
        const button = document.createElement('button');
        button.dataset.mode = mode; button.dataset.channel = c;
        button.textContent = mode === 'mute' ? 'M' : 'S';
        button.setAttribute('aria-label', `${mode} channel ${c + 1}`);
        button.setAttribute('aria-pressed', 'false');
        element.append(button);
      }
      $('channel-heads').append(element);
    }
    notes.forEach((name, index) => {
      const button = document.createElement('button'); button.textContent = name; button.dataset.note = index;
      if (name.includes('#')) button.className = 'sharp';
      $('note-keypad').append(button);
    });
    songFields(); patternOptions(); instrumentOptions(); drawPattern(); instrumentFields(); setOctave(octave); channelControls();
    status(restoreMessage);
  } catch (error) {
    status(error.message, true);
    for (const control of document.querySelectorAll('button, input, select')) control.disabled = true;
    return;
  }

  $('song-title').addEventListener('change', () => edit(candidate => { candidate.title = $('song-title').value; }, songFields));
  $('tempo').addEventListener('change', () => edit(candidate => { candidate.bpm = $('tempo').value.trim() === '' ? NaN : Number($('tempo').value); }, songFields));
  $('order').addEventListener('change', () => edit(candidate => {
    const text = $('order').value.trim();
    if (!/^\d+(?:[\s,]+\d+)*$/.test(text)) throw new Error('Order must contain pattern numbers separated by spaces or commas.');
    candidate.order = text.split(/[\s,]+/).map(value => Number(value) - 1);
  }, songFields));
  $('length').addEventListener('change', () => {
    const length = Number($('length').value);
    if (length < song.rows && !confirm('Shorten every pattern? Rows beyond the new length will be permanently removed.')) { songFields(); return; }
    if (edit(candidate => {
      candidate.rows = length;
      candidate.patterns = candidate.patterns.map(rows => Array.from({ length }, (_, index) => rows[index] || [null, null, null, null]));
    }, songFields)) { row = Math.min(row, song.rows - 1); drawPattern(); }
  });
  $('pattern').addEventListener('change', () => setPattern(Number($('pattern').value)));
  for (const [id, copy] of [['new-pattern', false], ['copy-pattern', true]]) $(id).addEventListener('click', () => {
    if (edit(candidate => candidate.patterns.push(copy ? clone(candidate.patterns[pattern]) : Array.from({ length: candidate.rows }, () => [null, null, null, null])))) {
      pattern = song.patterns.length - 1; row = 0;
      patternOptions(); drawPattern(); $('tracker').scrollTop = 0;
      status('Pattern added. Include its number in Playback order to hear it.');
    }
  });
  $('pattern-body').addEventListener('click', event => {
    const button = event.target.closest('.cell');
    if (button) selectCell(Number(button.dataset.row), Number(button.dataset.channel));
  });
  $('pattern-body').addEventListener('focusin', event => {
    const button = event.target.closest('.cell');
    if (button && (Number(button.dataset.row) !== row || Number(button.dataset.channel) !== channel)) selectCell(Number(button.dataset.row), Number(button.dataset.channel), false);
  });
  $('channel-heads').addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    const index = Number(button.dataset.channel), values = button.dataset.mode === 'mute' ? muted : solo;
    values[index] = !values[index]; channelControls();
    status('Channel mix updated for the next playback or WAV render. Replay to hear the change.');
  });
  $('loop').addEventListener('change', () => status('Loop setting applies to the next playback. Replay to change the current snapshot.'));
  $('note-keypad').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) enterNote((octave + 1) * 12 + Number(button.dataset.note), false);
  });
  $('note-off').addEventListener('click', () => enterNote('off', false));
  $('clear-cell').addEventListener('click', () => enterNote(null, false));
  $('octave').addEventListener('change', () => setOctave(Number($('octave').value)));
  $('step').addEventListener('change', () => { step = Number($('step').value); });
  for (const id of ['instrument', 'entry-instrument']) $(id).addEventListener('change', () => setInstrument(Number($(id).value)));
  $('instrument-name').addEventListener('change', () => edit(candidate => { candidate.instruments[instrument].name = $('instrument-name').value; }, () => {
    $('instrument-name').value = song.instruments[instrument].name; instrumentOptions();
  }));
  $('wave').addEventListener('change', () => edit(candidate => { candidate.instruments[instrument].wave = $('wave').value; }, () => { $('wave').value = song.instruments[instrument].wave; }));
  $('target').addEventListener('change', () => { target = $('target').value; envelopeFields(); });
  for (const [id, copy] of [['new-instrument', false], ['copy-instrument', true]]) $(id).addEventListener('click', () => {
    if (edit(candidate => {
      const inst = copy ? clone(candidate.instruments[instrument]) : engine.defaultInstrument('New instrument');
      if (copy) inst.name = `${inst.name.slice(0, 73)} (copy)`;
      candidate.instruments.push(inst);
    })) {
      instrument = song.instruments.length - 1; instrumentOptions(); instrumentFields();
      $('instrument-name').focus(); $('instrument-name').select();
    }
  });
  $('new-song').addEventListener('click', () => replaceSong(engine.blankSong(), 'Blank composition ready.'));
  $('load-example').addEventListener('click', () => {
    try { replaceSong(engine.exampleSong(Number($('example').value)), 'Example loaded. Select a channel to explore its notes.', true); }
    catch (error) { status(`Example failed: ${error.message}`, true); }
  });
  $('save-json').addEventListener('click', () => {
    try {
      engine.validateSong(song); download(JSON.stringify(song, null, 2) + '\n', 'application/json', 'json', song.title);
      dirty = false; persist(); status('JSON download requested. Compatible with the Python tracker.');
    } catch (error) { status(`Save failed: ${error.message}`, true); }
  });
  $('load-json').addEventListener('click', () => { $('json-file').value = ''; $('json-file').click(); });
  $('json-file').addEventListener('change', async () => {
    const file = $('json-file').files[0]; if (!file) return;
    const token = ++loadGeneration;
    try {
      if (file.size > 2000000) throw new Error('JSON exceeds 2 MB.');
      const bytes = await file.arrayBuffer();
      const next = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      engine.validateSong(next);
      if (token !== loadGeneration) return;
      replaceSong(next, `Loaded ${file.name}.`);
    } catch (error) { if (token === loadGeneration) status(`Load rejected; composition unchanged: ${error.message}`, true); }
  });
  const toggle = () => { if (source || job) stop(); else void render('play'); };
  $('play').addEventListener('click', toggle);
  $('stop').addEventListener('click', () => stop());
  $('audition').addEventListener('click', () => { void render('audition'); });
  $('export-wav').addEventListener('click', () => { void render('export'); });

  for (const stage of ['attack', 'decay', 'release']) {
    const handle = $(`adsr-${stage}`);
    const point = event => {
      const svg = $('adsr-graph'), matrix = svg.getScreenCTM();
      if (!matrix) return null;
      const position = svg.createSVGPoint();
      position.x = event.clientX; position.y = event.clientY;
      return position.matrixTransform(matrix.inverse());
    };
    handle.addEventListener('pointerdown', event => {
      if (envelopeDrag || event.button !== 0) return;
      const start = point(event); if (!start) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      envelopeDrag = { handle, pointerId: event.pointerId, start, scale: envelopeScale,
        env: clone(song.instruments[instrument].envelopes[target]) };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      const drag = envelopeDrag;
      if (!drag || drag.handle !== handle || drag.pointerId !== event.pointerId) return;
      const current = point(event); if (!current) return;
      event.preventDefault();
      const values = { [stage]: drag.env[stage] + (current.x - drag.start.x) / 412 * drag.scale };
      if (stage === 'decay') values.sustain = drag.env.sustain - (current.y - drag.start.y) / 156;
      changeEnvelope(values);
    });
    const finish = event => {
      if (!envelopeDrag || envelopeDrag.handle !== handle || envelopeDrag.pointerId !== event.pointerId) return;
      endEnvelopeDrag();
      updateEnvelopeGraph();
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
    handle.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || envelopeDrag) return;
      const env = song.instruments[instrument].envelopes[target];
      const multiplier = event.shiftKey ? 10 : 1;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        changeEnvelope({ [stage]: env[stage] + (event.key === 'ArrowLeft' ? -1 : 1) * .01 * multiplier });
      } else if (stage === 'decay' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        changeEnvelope({ sustain: env.sustain + (event.key === 'ArrowDown' ? -1 : 1) * .05 * multiplier });
      }
    });
  }

  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const element = event.target;
    if (element.closest('input, select, textarea, [contenteditable="true"], .adsr-handle')) return;
    // Native buttons keep Enter/Space activation; tracker cells use those for transport/audition.
    if (element.closest('button') && !element.closest('.cell')) return;
    const key = event.key.toLowerCase();
    let handled = true;
    if (key === ' ') { if (!event.repeat) toggle(); }
    else if (key === 'escape') stop();
    else if (key === 'enter') { if (!event.repeat) void render('audition'); }
    else if (pianoKeys.includes(key) && key.length === 1) enterNote((octave + 1) * 12 + pianoKeys.indexOf(key));
    else if (key === '.') enterNote('off');
    else if (key === 'delete' || key === 'backspace') enterNote(null);
    else if (key === 'arrowup') selectCell(row - 1, channel);
    else if (key === 'arrowdown') selectCell(row + 1, channel);
    else if (key === 'arrowleft') selectCell(row, channel - 1);
    else if (key === 'arrowright') selectCell(row, channel + 1);
    else if (key === 'pageup') selectCell(row - 16, channel);
    else if (key === 'pagedown') selectCell(row + 16, channel);
    else if (key === 'home') selectCell(0, channel);
    else if (key === 'end') selectCell(song.rows - 1, channel);
    else if (key === '[' || key === ']') setOctave(octave + (key === '[' ? -1 : 1));
    else if (key === '+' || key === '=' || key === '-') setInstrument(instrument + (key === '-' ? -1 : 1));
    else if (key === ',' || key === '/') setPattern(pattern + (key === ',' ? -1 : 1), true);
    else if (key === '`') { const steps = [0, 1, 2, 4]; step = steps[(steps.indexOf(step) + 1) % 4]; $('step').value = step; }
    else handled = false;
    if (handled) event.preventDefault();
  });
  window.addEventListener('beforeunload', event => {
    if (dirty && !persisted) { event.preventDefault(); event.returnValue = ''; }
  });
  window.addEventListener('pagehide', () => stop());
})();
