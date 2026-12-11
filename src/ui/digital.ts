/**
 * The Digital tab (A60, 0.16.0): the section of the trainer for the digital
 * modes.
 *
 * Everything with a decision in it lives in tested modules: which modes this
 * build offers (`core/modes.ts`), the modems (`core/modem.ts`), one over
 * through modem, band noise and decoder (`core/digital-loop.ts`), the clock
 * check (`core/clock.ts`), the macros (`core/macros.ts`). This file draws
 * them and joins them to the loudspeaker.
 *
 * Modes not yet built are hidden, never greyed (A60 decision 6). 0.16.0
 * builds the foundation and no mode of its own, so a member sees the clock
 * check, and the practice station appears with the first text mode
 * (RTTY, 0.16.0). For the hand test, `?digital-test` in the address adds the
 * test modem (`core/modems/test-fsk.ts`) to the practice station, clearly
 * named as what it is; nothing else changes.
 *
 * The practice station is the receiving end of the band run on the member's
 * own transmission: what they type is modulated, given the noise of the
 * chosen signal strength, decoded, and shown as a distant station would copy
 * it, while the audio plays and the waterfall draws. Live contacts in each
 * mode come with that mode's release.
 */

import { clockVerdict, describeClockError, estimateClock, type ClockSample } from '../core/clock';
import {
  clearSpotExercise, judgeClearSpot, judgeTrace, readDrive, traceExercise,
  type ClearSpotExercise, type TraceExercise,
} from '../core/digital-lessons';
import type { DigitalResult } from '../core/digital-progress';
import { textModeRobot, type RobotStation } from '../core/robot-station';
import { runTextOver, waterfallRows } from '../core/digital-loop';
import { DEFAULT_MACROS, expandMacro, missingFields, sendableText } from '../core/macros';
import type { TextModem } from '../core/modem';
import { rtty, RTTY_SHIFT_HZ } from '../core/modems/rtty';
import { exchangeExercise, judgeExchange, judgeReverse, judgeTune, reverseExercise, tuneExercise, TUNE_TOLERANCE_HZ, type ExchangeExercise, type ReverseExercise, type TuneExercise } from '../core/rtty-lessons';
import { addNoise } from '../core/dsp';
import { DECODER_BAUDS, DECODER_SHIFTS, WX_BAUD, WX_CALL, WX_SHIFT_HZ } from '../core/weather-rtty';
import { nextWeatherBulletin } from '../net/weather';
import { testFsk } from '../core/modems/test-fsk';
import { MODES, builtModes, type ModeId } from '../core/modes';
import { formatFrequency } from '../core/tuning';
import { systemRandom } from '../core/random';
import { waterfallColour } from '../core/spectrum';
import { api, ApiError } from '../net/api';
import { readMemberCallsign } from '../net/session';
import { badge, clear, el, select, slider } from './dom';
import type { Ctx, View } from './context';

declare const __APP_VERSION__: string;

/** The modems shipped so far, by mode. Each release adds its own line. */
const TEXT_MODEMS: Partial<Record<ModeId, TextModem>> = { rtty };

/** A choice on the practice station: a real mode, or the test modem for the hand test. */
interface PracticeMode {
  id: string;
  label: string;
  modem: TextModem;
  bandwidthHz: number;
}

function practiceModes(): PracticeMode[] {
  const out: PracticeMode[] = [];
  for (const id of builtModes(__APP_VERSION__)) {
    const modem = TEXT_MODEMS[id];
    if (modem) out.push({ id, label: MODES[id].label, modem, bandwidthHz: MODES[id].bandwidthHz });
  }
  if (new URLSearchParams(window.location.search).has('digital-test')) {
    // The hand test also reaches modems written for a release not yet out.
    for (const [id, modem] of Object.entries(TEXT_MODEMS) as [ModeId, TextModem][]) {
      if (!out.some((m) => m.id === id)) out.push({ id, label: `${MODES[id].label} (not released yet)`, modem, bandwidthHz: MODES[id].bandwidthHz });
    }
    out.push({ id: 'test', label: 'Test FSK (not a real mode)', modem: testFsk, bandwidthHz: 300 });
  }
  return out;
}

/** The modems run at 8 kHz; the browser resamples for the loudspeaker. */
const RATE = 8000;
const CENTRE_HZ = 1500;
const WATERFALL_FROM_HZ = 500;
const WATERFALL_TO_HZ = 2500;
const WATERFALL_BINS = 100;
const WATERFALL_ROW_MS = 40;
const WATERFALL_ROWS = 150;

type Strength = 'clean' | '12' | '6' | '3' | '0' | '-3';
const STRENGTHS: { value: Strength; label: string; snrDb: number | null }[] = [
  { value: 'clean', label: 'No noise', snrDb: null },
  { value: '12', label: 'Strong (+12 dB)', snrDb: 12 },
  { value: '6', label: 'Good (+6 dB)', snrDb: 6 },
  { value: '3', label: 'Fair (+3 dB)', snrDb: 3 },
  { value: '0', label: 'Weak (0 dB)', snrDb: 0 },
  { value: '-3', label: 'Very weak (−3 dB)', snrDb: -3 },
];

export function digitalView(ctx: Ctx): View {
  const node = el('div', { class: 'view digital-view' });
  let disposed = false;
  const record = (mode: DigitalResult['mode'], skill: string, ok: boolean): void => {
    void ctx.store.addDigitalResult({ at: Date.now(), mode, skill, ok }).catch(() => undefined);
  };

  // ---- introduction ----
  node.append(el('section', { class: 'panel' },
    el('h2', { text: 'Digital modes' }),
    el('p', {}, 'RTTY is ready now. PSK31, Feld Hell, SSTV and FT8 follow one at a time, in that order. Each mode appears here '
      + 'when it is ready, with its own lessons and practice. Your Morse training is not affected.'),
    el('p', { class: 'hint' }, 'Digital modes show your progress only. There are no certificates for them.'),
  ));

  // ---- clock check ----
  const clockResult = el('div', { class: 'row', 'aria-live': 'polite' });
  const clockButton = el('button', { class: 'btn primary', text: 'Check my clock' });
  clockButton.addEventListener('click', () => void checkClock());
  async function checkClock(): Promise<void> {
    clockButton.disabled = true;
    clear(clockResult);
    clockResult.append(el('span', { class: 'hint', text: 'Asking the server for the time…' }));
    const samples: ClockSample[] = [];
    try {
      for (let i = 0; i < 5; i += 1) {
        const sentMs = Date.now();
        const { t } = await api.time();
        samples.push({ sentMs, receivedMs: Date.now(), serverMs: t });
      }
    } catch (error) {
      if (disposed) return;
      clear(clockResult);
      const why = error instanceof ApiError && error.status === 0
        ? 'Could not reach the server. Check your connection and try again.'
        : 'The server did not answer the clock check. Try again later.';
      clockResult.append(el('span', { class: 'hint', text: why }));
      clockButton.disabled = false;
      return;
    }
    if (disposed) return;
    clockButton.disabled = false;
    clear(clockResult);
    const est = estimateClock(samples);
    if (est === null) {
      clockResult.append(el('span', { class: 'hint', text: 'The answers could not be used. Try again.' }));
      return;
    }
    const verdict = clockVerdict(est);
    record('common', 'clock', verdict !== 'fix');
    const words = verdict === 'good'
      ? 'Good. Your clock is close enough for FT8.'
      : verdict === 'usable'
        ? 'Usable, but close to the limit. Set your clock to synchronise automatically.'
        : 'Too far out for FT8. Set your computer or phone to set its time automatically, then check again.';
    clockResult.append(
      badge('Your clock', describeClockError(est.errorMs), verdict === 'good' ? 'good' : verdict === 'usable' ? 'warn' : 'bad'),
      badge('Measured to', `±${(est.uncertaintyMs / 1000).toFixed(2)} s`),
      el('span', { text: words }),
    );
  }
  node.append(el('section', { class: 'panel' },
    el('h2', { text: 'Clock check' }),
    el('p', {}, 'FT8 sends in 15-second periods that start on the clock. A station whose clock is more than '
      + 'a second or two out is not decoded by anyone, however strong its signal. This check compares your '
      + 'clock with the server’s.'),
    clockButton,
    clockResult,
  ));

  // ---- common skills ----
  node.append(commonSkills());

  function commonSkills(): HTMLElement {
    const random = systemRandom();
    return el('section', { class: 'panel' },
      el('h2', { text: 'Common skills' }),
      el('p', { class: 'hint', text: 'Three things every digital mode asks of you before its own skills. Each round is kept on the Progress tab.' }),
      clearSpotLesson(random),
      traceLesson(random),
      driveLesson(),
    );
  }

  /** Choose a clear spot: the narrow digital segment, a few stations on it, a mode to place. */
  function clearSpotLesson(random: ReturnType<typeof systemRandom>): HTMLElement {
    let ex: ClearSpotExercise = clearSpotExercise(random);
    let answered = false;
    const ask = el('p', {});
    const strip = el('div', { class: 'spot-strip', role: 'slider', tabindex: 0, 'aria-label': 'Digital segment — click where to transmit' });
    const result = el('p', { class: 'hint', 'aria-live': 'polite' });
    const next = el('button', { class: 'btn', text: 'New band' });
    const frac = (hz: number): number => (hz - ex.startHz) / (ex.endHz - ex.startHz);
    function bar(hz: number, widthHz: number, cls: string, label: string): HTMLElement {
      const w = (widthHz / (ex.endHz - ex.startHz)) * 100;
      return el('div', { class: cls, style: `left:${String(frac(hz) * 100 - w / 2)}%;width:${String(Math.max(0.6, w))}%`, title: label },
        el('span', { text: label }));
    }
    function draw(): void {
      clear(strip);
      for (let hz = ex.startHz; hz <= ex.endHz; hz += 1000) {
        strip.append(el('div', { class: 'spot-tick', style: `left:${String(frac(hz) * 100)}%` },
          el('span', { text: String((hz / 1000).toFixed(0)) })));
      }
      for (const o of ex.occupants) strip.append(bar(o.frequencyHz, MODES[o.mode].bandwidthHz, 'spot-station', MODES[o.mode].label));
      ask.textContent = `You want to call CQ in ${MODES[ex.mode].label} (about ${String(MODES[ex.mode].bandwidthHz)} Hz wide). `
        + `Click where you would put your signal, between ${formatFrequency(ex.startHz)} and ${formatFrequency(ex.endHz)}.`;
    }
    strip.addEventListener('click', (e) => {
      if (answered) return;
      const box = strip.getBoundingClientRect();
      const s = 10;
      const hz = Math.round((ex.startHz + ((e.clientX - box.left) / box.width) * (ex.endHz - ex.startHz)) / s) * s;
      const j = judgeClearSpot(ex, hz);
      answered = true;
      record('common', 'clear-spot', j.clear);
      strip.append(bar(hz, MODES[ex.mode].bandwidthHz, `spot-mine ${j.clear ? 'good' : 'bad'}`, 'You'));
      if (j.clear) {
        result.textContent = `Clear. ${formatFrequency(hz)} is a good spot.`;
      } else {
        if (j.nearestHz !== null) strip.append(bar(j.nearestHz, MODES[ex.mode].bandwidthHz, 'spot-mine hint-spot', 'Clear'));
        result.textContent = `Not clear: ${j.why}.${j.nearestHz === null ? '' : ` The nearest clear spot was ${formatFrequency(j.nearestHz)}.`} Press New band to try another.`;
      }
    });
    next.addEventListener('click', () => { ex = clearSpotExercise(random); answered = false; result.textContent = ''; draw(); });
    draw();
    return el('div', { class: 'lesson' }, el('h3', { text: 'Choose a clear spot' }), ask, strip, result, next);
  }

  /** Click onto the trace: an idle PSK31-like signal in noise, on the waterfall. */
  function traceLesson(random: ReturnType<typeof systemRandom>): HTMLElement {
    const BINS = 200;
    const canvas = el('canvas', { class: 'digital-waterfall clickable', width: BINS, height: 100, 'aria-label': 'Waterfall, 500 to 2 500 Hz — click the trace' });
    const result = el('p', { class: 'hint', 'aria-live': 'polite' });
    const next = el('button', { class: 'btn', text: 'New signal' });
    let ex: TraceExercise | null = null;
    let answered = false;
    function show(): void {
      ex = traceExercise(random, RATE);
      answered = false;
      result.textContent = '';
      const rows = waterfallRows(ex.audio, RATE, WATERFALL_FROM_HZ, WATERFALL_TO_HZ, BINS, WATERFALL_ROW_MS);
      const g = canvas.getContext('2d');
      if (!g) return;
      let top = -Infinity;
      for (const row of rows) for (const v of row) top = Math.max(top, v);
      const img = g.createImageData(BINS, canvas.height);
      for (let y = 0; y < canvas.height; y += 1) {
        const row = rows[y % rows.length] as Float32Array;
        for (let b = 0; b < BINS; b += 1) {
          const [r, gg, bl] = waterfallColour(((row[b] as number) - (top - 40)) / 40);
          img.data.set([r, gg, bl, 255], (y * BINS + b) * 4);
        }
      }
      g.putImageData(img, 0, 0);
    }
    canvas.addEventListener('click', (e) => {
      if (ex === null || answered) return;
      const box = canvas.getBoundingClientRect();
      const hz = WATERFALL_FROM_HZ + ((e.clientX - box.left) / box.width) * (WATERFALL_TO_HZ - WATERFALL_FROM_HZ);
      const j = judgeTrace(ex, hz);
      answered = true;
      record('common', 'trace', j.verdict === 'on');
      const off = `${String(Math.abs(j.errorHz))} Hz ${j.errorHz > 0 ? 'high' : 'low'}`;
      result.textContent = j.verdict === 'on'
        ? `On it (${off}). The trace was at ${String(ex.audioHz)} Hz.`
        : j.verdict === 'close'
          ? `Close: ${off}. A decoder's AFC might pull in from there, but aim for the middle of the two lines. The trace was at ${String(ex.audioHz)} Hz.`
          : `Missed: ${off}. The trace was at ${String(ex.audioHz)} Hz.`;
      if (j.verdict !== 'on') result.textContent += ' Press New signal to try another.';
    });
    next.addEventListener('click', show);
    show();
    return el('div', { class: 'lesson' },
      el('h3', { text: 'Click onto the trace' }),
      el('p', {}, 'A PSK31 station that is on the air but not sending any text is idle. On the waterfall it shows as two thin, steady lines close together. Find such a signal below and click exactly between the two lines.'),
      el('div', { class: 'digital-scope' }, canvas,
        el('div', { class: 'digital-scale' }, el('span', { text: '500 Hz' }), el('span', { text: '1 500 Hz' }), el('span', { text: '2 500 Hz' }))),
      result, next);
  }

  /** Audio drive: set the level so the signal is strong but not overdriven. */
  function driveLesson(): HTMLElement {
    let drive = 0.2 + Math.random() * 1.8;
    const meter = el('div', { class: 'drive-meter' }, el('div', { class: 'drive-fill' }));
    const reading = el('div', { class: 'row', 'aria-live': 'polite' });
    const result = el('p', { class: 'hint', 'aria-live': 'polite' });
    function show(): void {
      const r = readDrive(drive);
      const fill = meter.firstElementChild as HTMLElement;
      fill.style.width = `${String(Math.min(100, r.peak * 100))}%`;
      fill.className = `drive-fill ${r.verdict}`;
      clear(reading);
      reading.append(
        badge('Output', `${String(Math.round(r.peak * 100))}% of full scale`, r.peak >= 1 ? 'bad' : ''),
        badge('IMD', `${String(r.imdDb)} dB`, r.imdDb > -25 ? 'bad' : 'good'));
    }
    const level = slider({ label: 'Audio drive', min: 0.1, max: 2.5, step: 0.05, value: drive,
      format: (v: number) => `${String(Math.round(v * 100))}%`,
      onInput: (v: number) => { drive = v; result.textContent = ''; show(); } });
    const check = el('button', { class: 'btn primary', text: 'Transmit' });
    check.addEventListener('click', () => {
      const r = readDrive(drive);
      record('common', 'drive', r.verdict === 'clean');
      result.textContent = r.verdict === 'clean'
        ? 'Clean. A strong signal with no splatter: the IMD is well below −25 dB.'
        : r.verdict === 'weak'
          ? 'Clean but weak. You are using under 40% of what the transmitter can give. Turn the drive up.'
          : (r.imdDb > -25
            ? 'Overdriven. The transmitter is clipping, the IMD is worse than −25 dB, and your signal is splattering over your neighbours. '
            : 'Overdriven. The output has reached full scale, so the transmitter has started to clip. The IMD still looks fine, but a little more and it will not. ')
            + 'Turn the drive down until the output stops short of full scale.';
    });
    show();
    return el('div', { class: 'lesson' },
      el('h3', { text: 'Audio drive' }),
      el('p', {}, 'Set the drive so the output is strong but never reaches full scale. Then press Transmit.'),
      level, meter, reading, check, result);
  }

  // ---- practice station ----
  const modes = practiceModes();
  let stopCurrent: (() => void) | null = null;
  if (modes.length > 0) node.append(practiceStation(modes));
  if (modes.some((m) => m.id === 'rtty')) node.append(rttyLessons(), weatherStation());

  function practiceStation(choices: PracticeMode[]): HTMLElement {
    let mode = choices[0] as PracticeMode;
    let strength: Strength = '12';
    type RobotChoice = 'off' | 'answering' | 'calling';
    let robotChoice: RobotChoice = 'off';
    let robot: RobotStation | null = null;
    const random = systemRandom();

    const theirCall = el('input', { type: 'text', 'aria-label': 'Their call', placeholder: 'Their call', size: 10, autocomplete: 'off', spellcheck: 'false' });
    const rst = el('input', { type: 'text', 'aria-label': 'Report', value: '599', size: 4, autocomplete: 'off' });
    const box = el('textarea', { class: 'digital-tx', rows: 3, 'aria-label': 'Transmit box', spellcheck: 'false',
      placeholder: 'Type here, or press a macro. What you send is shown below as a distant station copies it.' });
    const copy = el('pre', { class: 'digital-rx', 'aria-live': 'polite', 'aria-label': 'Receive pane' });
    const status = el('div', { class: 'hint' });
    const canvas = el('canvas', { class: 'digital-waterfall', width: WATERFALL_BINS, height: WATERFALL_ROWS,
      'aria-label': 'Waterfall, 500 to 2 500 Hz' });
    const g = canvas.getContext('2d');
    if (g) { g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height); }
    const sendButton = el('button', { class: 'btn primary', text: 'Send' });
    const stopButton = el('button', { class: 'btn', text: 'Stop', disabled: true });
    const robotStart = el('button', { class: 'btn', text: 'Start the contact', hidden: true });

    const myCall = (): string => readMemberCallsign() ?? ctx.member?.callsign ?? '';

    const macroRow = el('div', { class: 'row' }, ...DEFAULT_MACROS.map((m) => {
      const b = el('button', { class: 'btn', text: m.label, title: m.text.trim() });
      b.addEventListener('click', () => {
        box.value += expandMacro(m.text, { myCall: myCall(), call: theirCall.value, rst: rst.value });
        box.focus();
      });
      return b;
    }));

    function drawRow(row: Float32Array, top: number): void {
      if (!g) return;
      // Scroll down one pixel; newest at the top, as on a radio's waterfall.
      g.drawImage(canvas, 0, 0, canvas.width, canvas.height - 1, 0, 1, canvas.width, canvas.height - 1);
      const img = g.createImageData(canvas.width, 1);
      for (let b = 0; b < canvas.width; b += 1) {
        const [r, gg, bl] = waterfallColour(((row[b] as number) - (top - 60)) / 60);
        img.data.set([r, gg, bl, 255], b * 4);
      }
      g.putImageData(img, 0, 0);
    }

    /**
     * One over on the air: modulated, noised, played, drawn and decoded in
     * step with the sound. Resolves true when it played to the end, false
     * when stopped.
     */
    function playOver(text: string, who: 'mine' | 'them'): Promise<boolean> {
      stopCurrent?.();
      const snrDb = STRENGTHS.find((x) => x.value === strength)?.snrDb ?? null;
      const over = runTextOver(mode.modem, text, { sampleRate: RATE, centreHz: CENTRE_HZ, snrDb, random });
      const rows = waterfallRows(over.audio, RATE, WATERFALL_FROM_HZ, WATERFALL_TO_HZ, WATERFALL_BINS, WATERFALL_ROW_MS);
      let top = -Infinity;
      for (const row of rows) for (const v of row) top = Math.max(top, v);
      let handle: ReturnType<typeof ctx.audio.playSamples>;
      try {
        handle = ctx.audio.playSamples(over.audio, RATE);
      } catch {
        return Promise.resolve(false);
      }
      const audioCtx = ctx.audio.context;
      // Each over starts on its own line, whether or not the last one ended with a new line.
      if (copy.textContent && !copy.textContent.endsWith('\n')) copy.append('\n');
      const line = el('span', { class: `rx-${who}` });
      copy.append(line);
      sendButton.disabled = true;
      stopButton.disabled = false;
      status.textContent = who === 'mine'
        ? `Sending ${mode.label}, ${STRENGTHS.find((x) => x.value === strength)?.label.toLowerCase() ?? ''}.`
        : `Receiving ${robot?.callsign ?? ''}.`;
      return new Promise<boolean>((resolve) => {
        let rowsDrawn = 0;
        let revealed = 0;
        let frame = 0;
        let done = false;
        const finish = (completed: boolean): void => {
          if (done) return;
          done = true;
          window.cancelAnimationFrame(frame);
          handle.stop();
          sendButton.disabled = false;
          stopButton.disabled = true;
          status.textContent = '';
          stopCurrent = null;
          resolve(completed);
        };
        stopCurrent = () => finish(false);
        const tick = (): void => {
          if (done || disposed || audioCtx === null) { finish(false); return; }
          const elapsedS = audioCtx.currentTime - handle.startAt;
          const sample = elapsedS * RATE;
          while (rowsDrawn < rows.length && (rowsDrawn + 1) * WATERFALL_ROW_MS / 1000 <= elapsedS) {
            drawRow(rows[rowsDrawn] as Float32Array, top);
            rowsDrawn += 1;
          }
          while (revealed < over.reveals.length && (over.reveals[revealed]?.atSample ?? Infinity) <= sample) {
            line.textContent = (line.textContent ?? '') + (over.reveals[revealed]?.text ?? '');
            copy.scrollTop = copy.scrollHeight;
            revealed += 1;
          }
          if (sample >= over.audio.length) { finish(true); return; }
          frame = window.requestAnimationFrame(tick);
        };
        frame = window.requestAnimationFrame(tick);
        void handle.finished.then(() => window.setTimeout(() => { if (!done) tick(); }, 50));
      });
    }

    const pause = (ms: number): Promise<void> => new Promise((r) => { window.setTimeout(r, ms); });

    /** The robot's turn, after a pause such as an operator takes to start typing. */
    async function robotReplies(reply: string | null): Promise<void> {
      if (robot === null || reply === null || disposed) return;
      await pause(1500);
      if (robot === null || disposed) return;
      if (!theirCall.value.trim()) theirCall.value = robot.callsign;
      await playOver(reply, 'them');
      if (robot?.done) {
        if (mode.id !== 'test') record(mode.id as ModeId, 'robot-qso', true);
        status.textContent = `Contact with ${robot.callsign} complete.`;
        robot = null;
        robotStart.hidden = robotChoice !== 'answering';
      }
    }

    function newRobot(): void {
      robot = robotChoice === 'off' ? null : textModeRobot(mode.id === 'test' ? 'rtty' : mode.id as ModeId, {
        studentCallsign: myCall() || 'A60X',
        role: robotChoice,
        difficulty: 'machine',
        ragchew: false,
        random,
        wpm: 20,
        hour: new Date().getHours(),
      });
      theirCall.value = '';
    }

    async function send(): Promise<void> {
      const text = sendableText(box.value);
      if (!text.trim()) { status.textContent = 'Nothing to send.'; return; }
      const missing = missingFields(text);
      if (missing.length > 0) {
        status.textContent = `Fill in ${missing.map((f) => (f === 'CALL' ? 'their call' : f === 'MYCALL' ? 'your callsign (sign in on the On air tab)' : 'the report')).join(' and ')} first.`;
        return;
      }
      if (!(await ctx.ensureAudio())) return;
      if (robotChoice === 'calling' && robot === null) newRobot();
      box.value = '';
      const completed = await playOver(text, 'mine');
      if (completed && robot !== null) await robotReplies(robot.hear(text));
    }
    sendButton.addEventListener('click', () => void send());
    stopButton.addEventListener('click', () => stopCurrent?.());
    robotStart.addEventListener('click', () => void (async () => {
      if (!(await ctx.ensureAudio())) return;
      newRobot();
      robotStart.hidden = true;
      await robotReplies(robot?.opening() ?? null);
    })());
    box.addEventListener('keydown', (e) => {
      // Ctrl/Cmd+Enter sends; a plain Enter is a new line, as in a keyboard-mode program.
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); }
    });
    const clearButton = el('button', { class: 'btn', text: 'Clear' });
    clearButton.addEventListener('click', () => { clear(copy); });

    const widthNote = el('span', { class: 'hint' });
    const showWidth = (): void => { widthNote.textContent = `Signal width about ${String(mode.bandwidthHz)} Hz, centred on 1 500 Hz.`; };
    showWidth();

    return el('section', { class: 'panel' },
      el('h2', { text: 'Practice station' }),
      el('p', { class: 'hint' }, 'Send to yourself, or work a robot station. Every signal is decoded as a station at the chosen strength would copy it.'),
      el('div', { class: 'row' },
        select({ label: 'Mode', value: mode.id, choices: choices.map((c) => ({ value: c.id, label: c.label })),
          onChange: (v) => { mode = choices.find((c) => c.id === v) ?? mode; showWidth(); } }),
        select<Strength>({ label: 'Signal', value: strength, choices: STRENGTHS.map((x) => ({ value: x.value, label: x.label })),
          onChange: (v) => { strength = v; } }),
        select<RobotChoice>({ label: 'Robot station', value: robotChoice, choices: [
          { value: 'off', label: 'None: send to yourself' },
          { value: 'answering', label: 'Robot calls CQ, you answer' },
          { value: 'calling', label: 'You call CQ, robot answers' },
        ], onChange: (v) => {
          robotChoice = v;
          robot = null;
          stopCurrent?.();
          robotStart.hidden = v !== 'answering';
        } }),
        el('label', { class: 'field' }, el('span', { class: 'label-row' }, el('span', { text: 'Their call' })), el('span', { class: 'control' }, theirCall)),
        el('label', { class: 'field' }, el('span', { class: 'label-row' }, el('span', { text: 'Report' })), el('span', { class: 'control' }, rst)),
      ),
      robotStart,
      el('div', { class: 'digital-scope' }, canvas,
        el('div', { class: 'digital-scale' }, el('span', { text: '500 Hz' }), el('span', { text: '1 500 Hz' }), el('span', { text: '2 500 Hz' }))),
      widthNote,
      copy,
      macroRow,
      box,
      el('div', { class: 'row' }, sendButton, stopButton, clearButton),
      status,
    );
  }

  /**
   * RTTY lessons (0.16.0): tune mark and space onto the decoder, tell a
   * reversed station, copy a contest exchange into the log. Each plays real
   * RTTY through the modem and the band noise, and the decoder's copy appears
   * as the sound plays, as it would on an RTTY program's screen.
   */
  function rttyLessons(): HTMLElement {
    const random = systemRandom();
    let stop: (() => void) | null = null;
    const stopAll = (): void => { stop?.(); stop = null; };

    /** RTTY audio for `text`: sent at `txHz`, noised, and the decoder's copy at `rxHz` with its reveal times. */
    function over(text: string, txHz: number, rxHz: number, snrDb: number, txReverse = false, rxReverse = false): { audio: Float32Array; reveals: { atSample: number; text: string }[]; copied: string } {
      const clean = rtty.modulate(text, { sampleRate: RATE, centreHz: txHz, reverse: txReverse });
      const audio = addNoise(clean, snrDb, RATE, random);
      const demod = rtty.demodulator({ sampleRate: RATE, centreHz: rxHz, reverse: rxReverse });
      const chunk = Math.round(0.05 * RATE);
      const reveals: { atSample: number; text: string }[] = [];
      let copied = '';
      for (let at = 0; at < audio.length; at += chunk) {
        const end = Math.min(audio.length, at + chunk);
        const got = demod.push(audio.subarray(at, end));
        if (got) { reveals.push({ atSample: end, text: got }); copied += got; }
      }
      return { audio, reveals, copied };
    }

    /** Plays the audio and writes the decoder's copy into `out` in step with it. */
    function play(o: { audio: Float32Array; reveals: { atSample: number; text: string }[] }, out: HTMLElement, done?: () => void): void {
      stopAll();
      out.textContent = '';
      let handle: ReturnType<typeof ctx.audio.playSamples>;
      try { handle = ctx.audio.playSamples(o.audio, RATE); } catch { out.textContent = 'Press Enable sound first.'; return; }
      const audioCtx = ctx.audio.context;
      let revealed = 0;
      let frame = 0;
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        window.cancelAnimationFrame(frame);
        handle.stop();
        stop = null;
        done?.();
      };
      stop = finish;
      const tick = (): void => {
        if (finished || disposed || audioCtx === null) { finish(); return; }
        const sample = (audioCtx.currentTime - handle.startAt) * RATE;
        while (revealed < o.reveals.length && (o.reveals[revealed]?.atSample ?? Infinity) <= sample) {
          out.textContent = (out.textContent ?? '') + (o.reveals[revealed]?.text ?? '');
          revealed += 1;
        }
        if (sample >= o.audio.length) { finish(); return; }
        frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    }

    // ---- Tune the signal
    function tuneLesson(): HTMLElement {
      const FROM = 1150;
      const TO = 1850;
      const BINS = 140;
      let ex: TuneExercise = tuneExercise(random);
      let tuned = 0;
      let answered = false;
      let attempts = 0;
      let spectrum = new Float32Array(BINS);
      const canvas = el('canvas', { class: 'digital-waterfall rtty-tuning', width: BINS * 2, height: 90, 'aria-label': 'Tuning indicator: the signal, and the decoder’s mark and space marks' });
      const screen = el('pre', { class: 'digital-rx', 'aria-live': 'polite', 'aria-label': 'Decoder' });
      const result = el('p', { class: 'hint', 'aria-live': 'polite' });
      const field = slider({ label: 'Receive frequency', min: -250, max: 250, step: 5, value: 0,
        format: (v) => `${v > 0 ? '+' : ''}${String(v)} Hz`,
        onInput: (v) => { tuned = v; draw(); } });
      const listen = el('button', { class: 'btn primary', text: 'Listen' });
      const check = el('button', { class: 'btn', text: 'Check' });
      const next = el('button', { class: 'btn', text: 'New station' });
      function prepare(): void {
        ex = tuneExercise(random);
        answered = false;
        attempts = 0;
        tuned = 0;
        field.setValue(0);
        result.textContent = '';
        screen.textContent = '';
        const audio = addNoise(rtty.modulate(ex.text, { sampleRate: RATE, centreHz: CENTRE_HZ + ex.offsetHz }), 10, RATE, random);
        const rows = waterfallRows(audio, RATE, FROM, TO, BINS, WATERFALL_ROW_MS);
        spectrum = new Float32Array(BINS);
        for (const row of rows) for (let b = 0; b < BINS; b += 1) spectrum[b] = (spectrum[b] as number) + (row[b] as number) / rows.length;
        draw();
      }
      function draw(): void {
        const g = canvas.getContext('2d');
        if (!g) return;
        const w = canvas.width;
        const h = canvas.height;
        g.fillStyle = '#05070a';
        g.fillRect(0, 0, w, h);
        let top = -Infinity;
        let floor = Infinity;
        for (const v of spectrum) { top = Math.max(top, v); floor = Math.min(floor, v); }
        g.strokeStyle = '#38bdf8';
        g.lineWidth = 2;
        g.beginPath();
        spectrum.forEach((v, b) => {
          const x = (b + 0.5) * (w / BINS);
          const y = h - 6 - ((v - floor) / Math.max(1e-6, top - floor)) * (h - 16);
          if (b === 0) g.moveTo(x, y); else g.lineTo(x, y);
        });
        g.stroke();
        const xOf = (hz: number): number => ((hz - FROM) / (TO - FROM)) * w;
        g.strokeStyle = '#f5a524';
        g.lineWidth = 2;
        for (const hz of [CENTRE_HZ + tuned - RTTY_SHIFT_HZ / 2, CENTRE_HZ + tuned + RTTY_SHIFT_HZ / 2]) {
          g.beginPath(); g.moveTo(xOf(hz), 0); g.lineTo(xOf(hz), h); g.stroke();
        }
      }
      listen.addEventListener('click', () => {
        const o = over(ex.text, CENTRE_HZ + ex.offsetHz, CENTRE_HZ + tuned, 10);
        play(o, screen);
      });
      // Check as often as you like until it is tuned; Progress keeps the
      // first try only, so a round is not counted right just by trying again.
      check.addEventListener('click', () => {
        if (answered) return;
        attempts += 1;
        const j = judgeTune(ex, tuned);
        if (attempts === 1) record('rtty', 'rtty-tune', j.ok);
        const off = `${String(Math.abs(j.errorHz))} Hz ${j.errorHz > 0 ? 'high' : 'low'}`;
        if (j.ok) {
          answered = true;
          result.textContent = `Tuned${attempts > 1 ? ` on try ${String(attempts)}` : ''}: ${j.errorHz === 0 ? 'exactly on' : off}. Mark and space both sit on the decoder’s marks, so it copies. Press Listen to hear it, or New station for another.`;
        } else {
          result.textContent = `Not yet: ${off}. Move the receive frequency until the two peaks sit on the two amber marks (within ${String(TUNE_TOLERANCE_HZ)} Hz), then press Check again.`;
        }
      });
      next.addEventListener('click', () => { stopAll(); prepare(); });
      prepare();
      return el('div', { class: 'lesson' },
        el('h3', { text: 'Tune the signal' }),
        el('p', {}, 'An RTTY station is calling, off your frequency. The tuning indicator shows its two tones, mark and space, and the decoder’s two amber marks. Move the receive frequency until the peaks sit on the marks, press Listen to hear and see the copy, then press Check.'),
        el('div', { class: 'digital-scope' }, canvas,
          el('div', { class: 'digital-scale' }, el('span', { text: '1 150 Hz' }), el('span', { text: '1 500 Hz' }), el('span', { text: '1 850 Hz' }))),
        field,
        el('div', { class: 'row' }, listen, check, next),
        screen,
        result);
    }

    // ---- Normal or reversed
    function reverseLesson(): HTMLElement {
      let ex: ReverseExercise = reverseExercise(random);
      let answered = false;
      const screen = el('pre', { class: 'digital-rx', 'aria-live': 'polite', 'aria-label': 'Decoder' });
      const result = el('p', { class: 'hint', 'aria-live': 'polite' });
      const listen = el('button', { class: 'btn primary', text: 'Listen' });
      const normal = el('button', { class: 'btn', text: 'Normal' });
      const reversed = el('button', { class: 'btn', text: 'Reversed' });
      const next = el('button', { class: 'btn', text: 'New station' });
      listen.addEventListener('click', () => play(over(ex.text, CENTRE_HZ, CENTRE_HZ, 10, ex.reversed, false), screen));
      const answer = (saidReversed: boolean): void => {
        if (answered) return;
        answered = true;
        const ok = judgeReverse(ex, saidReversed);
        record('rtty', 'rtty-reverse', ok);
        const fixed = over(ex.text, CENTRE_HZ, CENTRE_HZ, 30, ex.reversed, ex.reversed).copied.trim();
        result.textContent = `${ok ? 'Right' : 'Not this time'}: the station was ${ex.reversed ? 'reversed. With Reverse on, the decoder reads' : 'normal. The decoder reads'} “${fixed}”. Press New station for another.`;
      };
      normal.addEventListener('click', () => answer(false));
      reversed.addEventListener('click', () => answer(true));
      next.addEventListener('click', () => { stopAll(); ex = reverseExercise(random); answered = false; screen.textContent = ''; result.textContent = ''; });
      return el('div', { class: 'lesson' },
        el('h3', { text: 'Normal or reversed' }),
        el('p', {}, 'A station sending with mark and space the wrong way round sounds exactly like any other, but the decoder prints nonsense. Press Listen, watch the copy, and say whether the station is normal or reversed.'),
        el('div', { class: 'row' }, listen, normal, reversed, next),
        screen,
        result);
    }

    // ---- Copy a contest exchange
    function exchangeLesson(): HTMLElement {
      let ex: ExchangeExercise = exchangeExercise(random, readMemberCallsign() ?? ctx.member?.callsign ?? '');
      let snr = 0;
      let answered = false;
      const screen = el('pre', { class: 'digital-rx', 'aria-live': 'polite', 'aria-label': 'Decoder' });
      const result = el('p', { class: 'hint', 'aria-live': 'polite' });
      const call = el('input', { type: 'text', class: 'mono', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Their call', size: 10 });
      const serial = el('input', { type: 'text', class: 'mono', autocomplete: 'off', inputmode: 'numeric', 'aria-label': 'Serial number', size: 5 });
      const listen = el('button', { class: 'btn primary', text: 'Listen' });
      const log = el('button', { class: 'btn', text: 'Log it' });
      const next = el('button', { class: 'btn', text: 'Next station' });
      const fresh = (): void => {
        ex = exchangeExercise(random, readMemberCallsign() ?? ctx.member?.callsign ?? '');
        snr = random.pick([3, 0, -3, -5]);
        answered = false;
        call.value = '';
        serial.value = '';
        screen.textContent = '';
        result.textContent = '';
      };
      listen.addEventListener('click', () => play(over(ex.text, CENTRE_HZ, CENTRE_HZ, snr), screen));
      log.addEventListener('click', () => {
        if (answered) return;
        answered = true;
        const j = judgeExchange(ex, { call: call.value, serial: serial.value });
        record('rtty', 'rtty-exchange', j.ok);
        result.textContent = `${j.ok ? 'In the log' : 'Not quite'}: the station was ${ex.call}, serial ${ex.serial}`
          + `${j.ok ? '.' : ` — ${j.callOk ? 'call right' : 'call wrong'}, ${j.serialOk ? 'serial right' : 'serial wrong'}.`}`
          + ' The report is always 599 in a contest; the serial number is what counts. Press Next station for another.';
      });
      next.addEventListener('click', () => { stopAll(); fresh(); });
      fresh();
      return el('div', { class: 'lesson' },
        el('h3', { text: 'Copy a contest exchange' }),
        el('p', {}, 'In an RTTY contest a station sends your call, the report 599 and its serial number twice, then its own call. Listen, read the decoder through the noise, and log the station’s call and serial number. Noise may garble a character; that is what the second copy is for.'),
        el('div', { class: 'row' }, listen, next),
        screen,
        el('div', { class: 'row rtty-log' },
          el('label', { class: 'field' }, el('span', { class: 'label-row' }, el('span', { text: 'Their call' })), el('span', { class: 'control' }, call)),
          el('label', { class: 'field' }, el('span', { class: 'label-row' }, el('span', { text: 'Serial' })), el('span', { class: 'control' }, serial)),
          log),
        result);
    }

    return el('section', { class: 'panel' },
      el('h2', { text: 'RTTY' }),
      el('p', { class: 'hint', text: 'Three skills every RTTY operator needs. Each round is kept on the Progress tab.' }),
      tuneLesson(),
      reverseLesson(),
      exchangeLesson(),
    );
  }

  /**
   * The practice weather broadcast (Mohammad, 10 Dec 2026): a station that
   * never stops, off your frequency, at the speed and shift weather services
   * use. Tune it, set the decoder's speed and shift to match, and read it.
   * The copy is decoded live from the signal with the settings as they are
   * now, so a wrong setting prints nonsense until it is put right.
   */
  function weatherStation(): HTMLElement {
    const FROM = 800;
    const TO = 2200;
    const BINS = 175;
    const random = systemRandom();
    const offsetHz = (random.int(2) === 0 ? -1 : 1) * (120 + 5 * random.int(25));
    let tuned = 0;
    let baud = DECODER_BAUDS[0] as number;
    let shiftHz = DECODER_SHIFTS[0] as number;
    let reverse = false;
    let running = false;
    let timer = 0;
    let block: Float32Array = new Float32Array(0);
    let blockStart = 0;
    let fedTo = 0;
    let playing: { stop: () => void } | null = null;
    let demod = rtty.demodulator({ sampleRate: RATE, centreHz: CENTRE_HZ });
    const freshDemod = (): void => {
      demod = rtty.demodulator({ sampleRate: RATE, centreHz: CENTRE_HZ + tuned, baud, shiftHz, reverse });
    };
    freshDemod();

    const canvas = el('canvas', { class: 'digital-waterfall rtty-tuning', width: BINS * 2, height: 90, 'aria-label': 'Tuning indicator: the broadcast, and the decoder’s mark and space marks' });
    const screen = el('pre', { class: 'digital-rx wx-rx', 'aria-live': 'off', 'aria-label': 'Decoder' });
    const status = el('p', { class: 'hint', 'aria-live': 'polite' });
    const listen = el('button', { class: 'btn primary', text: 'Listen' });
    const clearBtn = el('button', { class: 'btn', text: 'Clear' });
    const field = slider({ label: 'Receive frequency', min: -400, max: 400, step: 5, value: 0,
      format: (v) => `${v > 0 ? '+' : ''}${String(v)} Hz`,
      onInput: (v) => { tuned = v; freshDemod(); drawMarks(); } });
    const speed = select<string>({ label: 'Speed', value: String(baud),
      choices: DECODER_BAUDS.map((b) => ({ value: String(b), label: `${String(b)} Bd` })),
      onChange: (v) => { baud = Number(v); freshDemod(); showStatus(); } });
    const shift = select<string>({ label: 'Shift', value: String(shiftHz),
      choices: DECODER_SHIFTS.map((h) => ({ value: String(h), label: `${String(h)} Hz` })),
      onChange: (v) => { shiftHz = Number(v); freshDemod(); drawMarks(); showStatus(); } });
    const polarity = select<'normal' | 'reverse'>({ label: 'Mark and space', value: 'normal',
      choices: [{ value: 'normal', label: 'Normal' }, { value: 'reverse', label: 'Reversed' }],
      onChange: (v) => { reverse = v === 'reverse'; freshDemod(); } });

    let spectrum: Float32Array = new Float32Array(BINS);
    function drawMarks(): void {
      const g = canvas.getContext('2d');
      if (!g) return;
      const w = canvas.width;
      const h = canvas.height;
      g.fillStyle = '#05070a';
      g.fillRect(0, 0, w, h);
      let top = -Infinity;
      let floor = Infinity;
      for (const v of spectrum) { top = Math.max(top, v); floor = Math.min(floor, v); }
      if (running && Number.isFinite(top)) {
        g.strokeStyle = '#38bdf8';
        g.lineWidth = 2;
        g.beginPath();
        spectrum.forEach((v, b) => {
          const x = (b + 0.5) * (w / BINS);
          const y = h - 6 - ((v - floor) / Math.max(1e-6, top - floor)) * (h - 16);
          if (b === 0) g.moveTo(x, y); else g.lineTo(x, y);
        });
        g.stroke();
      }
      const xOf = (hz: number): number => ((hz - FROM) / (TO - FROM)) * w;
      g.strokeStyle = '#f5a524';
      g.lineWidth = 2;
      for (const hz of [CENTRE_HZ + tuned - shiftHz / 2, CENTRE_HZ + tuned + shiftHz / 2]) {
        g.beginPath(); g.moveTo(xOf(hz), 0); g.lineTo(xOf(hz), h); g.stroke();
      }
    }
    function showStatus(): void {
      if (!running) { status.textContent = `Decoder set to ${String(baud)} Bd, ${String(shiftHz)} Hz shift. Press Listen to receive ${WX_CALL}.`; return; }
      status.textContent = `Receiving. Decoder set to ${String(baud)} Bd, ${String(shiftHz)} Hz shift.`;
    }
    // The next bulletin is fetched while the current one plays (live weather
    // for the city in Settings, or practice reports); until the first one
    // arrives the station sends a few seconds of RY idle.
    let nextText: string | null = null;
    let fetching = false;
    function prefetch(): void {
      if (fetching || nextText !== null) return;
      fetching = true;
      void nextWeatherBulletin(random).then((b) => { nextText = b.text; }).finally(() => { fetching = false; });
    }
    function nextBlock(nowS: number): void {
      const text = nextText ?? 'RYRYRYRYRYRYRYRYRY\n';
      nextText = null;
      prefetch();
      const clean = rtty.modulate(text, {
        sampleRate: RATE, centreHz: CENTRE_HZ + offsetHz, baud: WX_BAUD, shiftHz: WX_SHIFT_HZ, idleS: 0.05 });
      block = addNoise(clean, 14, RATE, random);
      fedTo = 0;
      blockStart = nowS;
      playing = null;
      const audioCtx = ctx.audio.context;
      if (audioCtx !== null) {
        try {
          const handle = ctx.audio.playSamples(block, RATE);
          playing = handle;
          blockStart = nowS + (handle.startAt - audioCtx.currentTime);
        } catch { /* sound off: the copy still prints */ }
      }
    }
    function tick(): void {
      if (disposed || !screen.isConnected) { stopListening(); return; }
      const nowS = performance.now() / 1000;
      let upTo = Math.floor((nowS - blockStart) * RATE);
      if (upTo >= block.length) {
        if (fedTo < block.length) appendCopy(demod.push(block.subarray(fedTo)));
        nextBlock(nowS);
        upTo = 0;
      }
      if (upTo > fedTo) {
        appendCopy(demod.push(block.subarray(fedTo, upTo)));
        const from = Math.max(0, upTo - Math.round(0.4 * RATE));
        const rows = waterfallRows(block.subarray(from, upTo), RATE, FROM, TO, BINS, WATERFALL_ROW_MS);
        if (rows.length) {
          spectrum = new Float32Array(BINS);
          for (const row of rows) for (let b = 0; b < BINS; b += 1) spectrum[b] = (spectrum[b] as number) + (row[b] as number) / rows.length;
        }
        fedTo = upTo;
        drawMarks();
      }
    }
    function appendCopy(text: string): void {
      if (!text) return;
      const all = (screen.textContent ?? '') + text;
      screen.textContent = all.length > 6000 ? all.slice(-5000) : all;
      screen.scrollTop = screen.scrollHeight;
    }
    function stopListening(): void {
      running = false;
      window.clearInterval(timer);
      playing?.stop();
      playing = null;
      listen.textContent = 'Listen';
      showStatus();
      drawMarks();
    }
    listen.addEventListener('click', () => {
      if (running) { stopListening(); return; }
      running = true;
      listen.textContent = 'Stop';
      freshDemod();
      nextBlock(performance.now() / 1000);
      timer = window.setInterval(tick, 100);
      showStatus();
    });
    clearBtn.addEventListener('click', () => { screen.textContent = ''; });
    drawMarks();
    showStatus();
    return el('section', { class: 'panel' },
      el('h2', { text: 'Weather broadcast' }),
      el('p', {}, `${WX_CALL} sends weather reports in RTTY without a break, as weather stations on the short-wave bands do: the live weather for the city you choose in Settings (data from Open-Meteo), or practice reports when that cannot be reached. It is off your frequency, and it does not use the amateur 45.45 Bd and 170 Hz. Press Listen, move the receive frequency until the two peaks sit on the amber marks, then set the decoder’s speed and shift until the copy reads clearly.`),
      el('div', { class: 'digital-scope' }, canvas,
        el('div', { class: 'digital-scale' }, el('span', { text: '800 Hz' }), el('span', { text: '1 500 Hz' }), el('span', { text: '2 200 Hz' }))),
      field,
      el('div', { class: 'row' }, speed, shift, polarity),
      el('div', { class: 'row' }, listen, clearBtn),
      screen,
      status,
      el('p', { class: 'hint', text: 'Without sound you still see the copy; press Enable sound at the top to hear the tones. The reports are made up for practice; they are not a forecast.' }));
  }

  return {
    node,
    dispose: () => {
      disposed = true;
      stopCurrent?.();
    },
  };
}
