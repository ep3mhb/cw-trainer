/**
 * On the air (RFP §7): the virtual band, as a member sees it.
 *
 * Everything with a decision in it lives elsewhere and is tested there —
 * what a station sounds like from where the dial sits (core/tuning.ts), when
 * a remote key transition should sound (core/link.ts), who gives way when two
 * members call at once (core/signalling.ts). This file draws a dial, a band
 * and a key, and joins those modules to the server (net/socket.ts), to a data
 * channel (net/peer.ts) and to the loudspeaker (core/audio.ts).
 *
 * The one design rule from §7 that shapes the whole layout: this is a tuning
 * interface, not a list of users. The band strip is the primary control; the
 * list of stations under it is a legend for the strip, ordered by how loud
 * each one is where you are tuned, and a station too faint to hear is not in
 * it — you find them by tuning, as on the air.
 */

import type { Voice } from '../core/audio';
import { BAND_PRESETS, type BandPreset, type BandSettings } from '../core/band';
import { BandChain } from '../core/band-audio';
import { crowdNow, keyedAt, makeCrowd, planOver, type CrowdStation } from '../core/band-crowd';
import { describeIdentifier } from '../core/callsign';
import { decode, type KeyEvent } from '../core/decoder';
import { DEFAULT_LINK, KeyLink, SLOW_BUFFER_MS, type KeyPacket } from '../core/link';
import { SymbolLink, packetiseText, type SymbolPacket } from '../core/digital-link';
import { addNoise } from '../core/dsp';
import { MODES, MODE_ORDER, builtModes, type ModeId } from '../core/modes';
import { cwOverRunning, rttyOverRunning } from '../core/tx-lock';
import { RttyDemodulator, rtty, rttyCanSend, RTTY_BAUD, RTTY_SHIFT_HZ } from '../core/modems/rtty';
import { TurnKeeper } from '../core/turn';
import { DECODER_BAUDS, DECODER_SHIFTS, WX_BAUD, WX_CALL, WX_ON_AIR_HZ, WX_ON_AIR_STRENGTH, WX_SHIFT_HZ } from '../core/weather-rtty';
import { nextWeatherBulletin } from '../net/weather';
import type { IceServer, IcePolicy, PeerState, ServerMessage, Signal } from '../core/signalling';
import { MAX_TRANSCRIPT } from '../core/signalling';
import {
  bandScan, clearSpot, describeSignal, formatFrequency, nextSignal,
  receptionOf, snap, tune, type BandPlan, type Reception, type Station,
} from '../core/tuning';
import { systemRandom } from '../core/random';
import { api, ApiError, type ContactRecord, type MemberInfo } from '../net/api';
import { emailNotice, showRegisteredDialog } from './email-confirm';
import { Contact } from '../net/peer';
import { readSession, writeMemberCallsign, writeSession } from '../net/session';
import { BandSocket, type SocketState } from '../net/socket';
import { adifExport, adifFileName } from '../core/adif';
import { badge, clear, downloadText, el, failureText, select, sentence } from './dom';
import { keyInput } from './keyinput';
import { tuningKnob } from './knob';
import { KeyTrace, spectrumRow, waterfallColour } from '../core/spectrum';
import { buildFaceplate, type Faceplate } from './radio/faceplate';
import { afPosition, afVolume, effectiveSkin, readBandPreset, readRadioSkin, writeBandPreset } from './radio/skins';
import { MeterBallistics, S9_DB, SMETER_MAX_DB, combineDb, noiseDb, sLabel, signalDb } from '../core/smeter';
import type { Ctx, View } from './context';

declare const __APP_VERSION__: string;

/** RTTY on the air is built at 8 kHz, like the Digital tab, and resampled by the browser. */
const RTTY_RATE = 8000;
const RTTY_CHAR_MS = (7.5 / RTTY_BAUD) * 1000;

/**
 * The modes On air offers (A60): CW always, then each text mode once its
 * release is out. `?digital-test` adds RTTY early, for the hand test.
 */
function onAirModes(): ModeId[] {
  const modes = builtModes(__APP_VERSION__).filter((id) => id === 'cw' || id === 'rtty');
  if (!modes.includes('rtty') && new URLSearchParams(window.location.search).has('digital-test')) modes.push('rtty');
  return modes;
}
/** Short names for the MODE keys, as a transceiver prints them. */
const MODE_KEY_LABEL: Record<ModeId, string> = { cw: 'CW', rtty: 'RTTY', psk31: 'PSK31', hell: 'HELL', sstv: 'SSTV', ft8: 'FT8' };
const TUNE_STEPS = [-1000, -100, -10, 10, 100, 1000];
/** r29: how wide a CW signal is drawn, in Hz (the old CW_WIDTH_FRAC across the 40 kHz CW segment), so it keeps its width at any zoom. */
const CW_DRAWN_HZ = 88;

/** A station we can hear, with the machinery that plays it. */
interface Heard {
  link: KeyLink;
  voice: Voice | null;
  /** Their key as the display should show it, at play-out time. */
  trace: KeyTrace;
}

export function bandView(ctx: Ctx): View {
  const node = el('div', { class: 'view band-view' });
  let disposed = false;
  let member: MemberInfo | null = null;
  /** The server did not answer at all, as distinct from "you are not signed in". */
  let unreachable = false;

  async function whoAmI(): Promise<void> {
    unreachable = false;
    if (readSession() === null) {
      member = null;
      return;
    }
    try {
      member = (await api.me()).member;
      writeMemberCallsign(member.callsign, member.name);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        writeSession(null);
        writeMemberCallsign(null);
      } else if (error instanceof ApiError && error.status === 0) {
        // Status 0 is this application's own word for "no answer": the
        // request never got a reply, or it ran past the deadline in
        // net/api.ts. The member's token is untouched and still good.
        unreachable = true;
      }
      member = null;
    }
  }

  /**
   * Shown instead of the sign-in form when the server did not answer.
   * The old behaviour was to fall back to the sign-in form, which told a
   * member who was signed in that they were not — and before 0.7.3 a request
   * that never returned left the tab on "Checking your session…" for good.
   */
  function unreachablePanel(): HTMLElement {
    const retry = el('button', { class: 'btn primary', text: 'Retry' });
    retry.addEventListener('click', () => {
      retry.disabled = true;
      retry.textContent = 'Trying…';
      void whoAmI().then(render);
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'On the air' }),
      el('p', { class: 'notice bad', text: 'Cannot reach the server.' }),
      el('p', { class: 'hint' },
        'You are still signed in on this device; nothing has been lost. The server may be down or your '
        + 'connection may be off. Everything on the other tabs works without it.'),
      el('div', { class: 'row' }, retry));
  }

  // ------------------------------------------------------------------
  // Account panel: sign in, register, or finish a reset from a mailed link.
  // ------------------------------------------------------------------
  function accountPanel(): HTMLElement {
    const panel = el('section', { class: 'panel' }, el('h2', { text: 'Sign in to the band' }));
    const message = el('p', { class: 'notice', hidden: true });
    const say = (text: string, tone: '' | 'bad' | 'good' = ''): void => {
      message.hidden = false;
      message.className = `notice ${tone}`.trim();
      message.textContent = text;
    };
    const field = (label: string, input: HTMLInputElement): HTMLLabelElement =>
      el('label', { class: 'field' },
        el('span', { class: 'label-row' }, el('span', { text: label })),
        el('span', { class: 'control' }, input));

    const email = el('input', { type: 'email', autocomplete: 'username', placeholder: 'you@example.com' });
    const password = el('input', { type: 'password', autocomplete: 'current-password' });
    const signIn = el('button', { class: 'btn primary', text: 'Sign in' });
    const forgot = el('button', { class: 'btn', text: 'Forgotten password' });

    const rName = el('input', { type: 'text', autocomplete: 'name', placeholder: 'as you want it heard' });
    const rEmail = el('input', { type: 'email', autocomplete: 'email' });
    const rPassword = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'at least 10 characters' });
    const rCall = el('input', { type: 'text', autocomplete: 'off', placeholder: 'leave blank if not licensed yet' });
    /*
     * RFD A37. Unticked, and it stays unticked unless the member reaches
     * for it: having an account does not imply wanting practice history on
     * somebody else's machine. Some members will want the report and the
     * portability; some would rather their fumbling stayed on their own
     * computer, and the only way to know is to ask.
     */
    const rKeep = el('input', { type: 'checkbox' });
    // RFD A55: a field no person sees or reaches. A bot filling in every
    // input fills this one too, and the server refuses the registration.
    const rTrap = el('input', { type: 'text', name: 'website', autocomplete: 'off', tabindex: '-1', 'aria-hidden': 'true' });
    const register = el('button', { class: 'btn', text: 'Create account' });

    const resetToken = /#reset=([A-Za-z0-9_-]+)/.exec(window.location.hash)?.[1] ?? null;
    const newPassword = el('input', { type: 'password', autocomplete: 'new-password' });
    const doReset = el('button', { class: 'btn primary', text: 'Set new password' });

    const busy = (on: boolean): void => {
      for (const b of [signIn, forgot, register, doReset]) b.disabled = on;
    };
    const attempt = (work: () => Promise<void>, failure: string): void => {
      void (async () => {
        busy(true);
        try {
          await work();
        } catch (error) {
          say(failureText(error, failure), 'bad');
        } finally {
          busy(false);
        }
      })();
    };

    signIn.addEventListener('click', () => attempt(async () => {
      const r = await api.login(email.value.trim(), password.value);
      writeSession(r.token);
      writeMemberCallsign(r.member.callsign, r.member.name);
      member = r.member;
      render();
    }, 'Sign-in failed.'));

    forgot.addEventListener('click', () => {
      if (!email.value.trim()) {
        say('Type your email address first, then press this again.', 'bad');
        return;
      }
      attempt(async () => {
        say((await api.resetRequest(email.value.trim())).message, 'good');
      }, 'could not request a reset');
    });

    register.addEventListener('click', () => attempt(async () => {
      const input: {
        name: string; email: string; password: string; callsign?: string; keepRecords?: boolean; website?: string;
      } = {
        name: rName.value.trim(), email: rEmail.value.trim(), password: rPassword.value,
      };
      if (rCall.value.trim()) input.callsign = rCall.value.trim();
      if (rKeep.checked) input.keepRecords = true;
      if (rTrap.value !== '') input.website = rTrap.value;
      const r = await api.register(input);
      writeSession(r.token);
      writeMemberCallsign(r.member.callsign, r.member.name);
      member = r.member;
      // RFD A55: the server has mailed a confirmation link, or says it could not.
      const mail = r.confirmationSent === undefined ? ''
        : r.confirmationSent
          ? ` A confirmation link is on its way to ${r.member.email} from noreply@mikroutik.com. If it is not in your inbox, look in your spam folder.`
          : ' The confirmation email could not be sent just now. Use “Send the link again” below.';
      ctx.toast((r.member.training
        ? `Welcome. Your training identifier is ${r.member.callsign}.`
        : r.member.verified
          ? `Welcome, ${r.member.callsign}.`
          : `Welcome, ${r.member.callsign}.`) + mail, 'good');
      render();
      // RFD A56: a window that stays until closed, naming the sender and the spam folder.
      if (r.confirmationSent !== undefined) showRegisteredDialog(r.member.email, r.confirmationSent);
    }, 'could not create the account'));

    doReset.addEventListener('click', () => {
      if (resetToken === null) return;
      attempt(async () => {
        const r = await api.resetConfirm(resetToken, newPassword.value);
        writeSession(r.token);
        writeMemberCallsign(r.member.callsign, r.member.name);
        member = r.member;
        window.location.hash = '';
        ctx.toast('Password changed. Every other device has been signed out.', 'good');
        render();
      }, 'that link did not work');
    });

    if (resetToken !== null) {
      panel.append(
        el('p', { class: 'hint', text: 'You followed a reset link. Choose a new password; it signs out every other device.' }),
        field('New password', newPassword),
        el('div', { class: 'row' }, doReset),
        message,
      );
      return panel;
    }

    panel.append(
      el('p', { class: 'hint' },
        'Live contacts need an account. Everything else in this application works without one and stays on this device.'),
      field('Email', email),
      field('Password', password),
      el('div', { class: 'row' }, signIn, forgot),
      message,
      el('h3', { text: 'New here?' }),
      el('p', { class: 'hint' },
        'A link from noreply@mikroutik.com is emailed to you to confirm your address (look in your spam folder if it '
        + 'does not arrive); the band opens to you once you have. Give your callsign '
        + 'if you hold one — it is confirmed together with your address, and an administrator can withdraw it if it '
        + 'turns out not to be yours. If you are not licensed, leave it blank and you will be issued a '
        + 'training identifier: it begins A0, a series no real station can ever hold, and is labelled as training '
        + 'wherever it appears.'),
      field('Name', rName),
      field('Email', rEmail),
      field('Password', rPassword),
      field('Callsign (optional)', rCall),
      // Left-aligned like the hint under it, using the same .check row as Settings' checkboxes.
      el('label', { class: 'check', style: 'margin: 6px 0 2px' }, rKeep, el('span', { text: 'Keep my training records on the server' })),
      el('p', { class: 'hint' },
        'Optional, and off unless you tick it. With it on, a summary of each practice session is kept on the '
        + 'server so you can see your progress from any computer or phone and carry on where you left off. '
        + 'Your keystrokes are never sent — only how many characters you attempted and how many you got right. '
        + 'Nobody else can see it, not even an administrator. You can turn it off later under “Your account” on the Settings tab, and '
        + 'turning it off deletes everything already stored.'),
      el('div', { class: 'register-trap', style: 'position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden' }, rTrap),
      el('div', { class: 'row' }, register),
    );
    return panel;
  }

  // ------------------------------------------------------------------
  // The band itself.
  // ------------------------------------------------------------------
  function bandPanel(me: MemberInfo, mode: ModeId = 'cw'): HTMLElement & { dispose: () => void } {
    // Each mode has its own segment of the band (A60); the dial stays inside it.
    const PLAN = MODES[mode].segment;
    /**
     * What the scope shows (r29, Mohammad): every signal on the band, whatever the radio's mode. In CW the
     * glass covers the whole practice band, 7 000 to 7 050 kHz, so the digital segment and A0WX show beside
     * the CW stations; in RTTY it stays zoomed on the 10 kHz digital segment, where RTTY needs the detail,
     * and shows any other signal inside it. The mode still decides where the dial may go and what is
     * decoded and heard.
     */
    let VIEW_CORE: { startHz: number; endHz: number } = mode === 'cw' ? { startHz: 7_000_000, endHz: 7_050_000 } : PLAN;
    /**
     * r35 (Mohammad: "at both ends I can not see the frequency indicator"): the glass shows a little
     * beyond the part it covers, so the dial marker and passband stay whole at 7 000 and 7 050 kHz.
     * The extra is shaded as outside the band; the dial still stops at the band edges.
     */
    const padView = (v: { startHz: number; endHz: number }): { startHz: number; endHz: number } => {
      const pad = v.endHz - v.startHz > 20_000 ? 2500 : 500;
      return { startHz: v.startHz - pad, endHz: v.endHz + pad };
    };
    let VIEW = padView(VIEW_CORE);
    /**
     * r32 (Mohammad: "not realistic as per actual radios"): the dial tunes the whole practice band in any
     * mode; the mode only says how the radio demodulates. The mode's segment (PLAN) stays as the band
     * plan: it is marked on the scale, Find a clear spot looks inside it, and you transmit (CQ, the key,
     * RTTY Send) only inside it.
     */
    const BAND: Readonly<BandPlan> = { name: '40 m practice band', startHz: 7_000_000, endHz: 7_050_000, stepHz: PLAN.stepHz, guardHz: PLAN.guardHz };
    const inSegment = (hz: number = dialHz): boolean => hz >= PLAN.startHz && hz <= PLAN.endHz;
    /** RTTY zooms on its 10 kHz segment while the dial is in it, and shows the whole band elsewhere. */
    let viewChanged = false;
    function updateView(): void {
      const next = mode === 'cw' || !inSegment() ? { startHz: BAND.startHz, endHz: BAND.endHz } : PLAN;
      if (next.startHz !== VIEW_CORE.startHz || next.endHz !== VIEW_CORE.endHz) { VIEW_CORE = next; VIEW = padView(next); viewChanged = true; history.length = 0; }
    }
    const wrap = el('div');
    const random = systemRandom();

    let dialHz = snap(pendingDialHz ?? (mode === 'cw' ? 7_018_000 : (PLAN.startHz + PLAN.endHz) / 2), BAND);
    pendingDialHz = null;
    let band: BandSettings = { ...BAND_PRESETS[readBandPreset()] };
    const RTTY_CENTRE_HZ = 1500;
    const rttyPane = el('pre', { class: 'digital-rx', 'aria-live': 'polite', 'aria-label': 'RTTY receive pane' });
    // The radio drawn on this tab (Settings > Radio interface).
    const skin = effectiveSkin(readRadioSkin(), window.innerWidth);
    let fp: Faceplate | null = null;
    /** The radio's POWER switch; only the drawn radios have one. */
    // The radio starts switched off each time the tab opens (Mohammad, 11 Dec 2026); a mode change keeps it as it was.
    let powered = radioOn;
    let lastFaceSync = 0;
    /** The last rows of the spectrum, newest first, for the 3D waterfall. */
    const history: Float32Array[] = [];

    /**
     * The band-conditions chain under every remote station (§7). Noise and
     * static come from the chain and pass through its receiver filter, so
     * narrowing the filter quietens the band exactly as on the Receive tab.
     * The stations themselves join the chain at its live input: they fade
     * with the band (QSB) but bypass the filter, because their level from
     * where the dial sits is already the receiver model in tuning.ts (the
     * same figures the Heard list shows), and filtering them twice would make
     * the display and the ear disagree.
     */
    let chain: BandChain | null = null;
    let chainTick: number | null = null;
    let chainCtx: AudioContext | null = null;
    function ensureChain(): AudioNode | undefined {
      const audioCtx = ctx.audio.context;
      // r25: after an audio restart (device change, stalled clock) the old chain belongs to a closed
      // context; connecting to it threw, and RTTY and the weather station went silent for good.
      if (chain !== null && chainCtx !== audioCtx) stopChain();
      if (chain !== null) return chain.liveInput;
      if (audioCtx === null) return undefined;
      chainCtx = audioCtx;
      chain = new BandChain(audioCtx, band);
      ctx.audio.connectChain(chain);
      chain.setCentreHz(ctx.settings.audio.pitchHz);
      chain.start();
      chainTick = window.setInterval(() => chain?.tick(), 25);
      return chain.liveInput;
    }
    function stopChain(): void {
      if (chainTick !== null) window.clearInterval(chainTick);
      chainTick = null;
      chain?.stop();
      chain = null;
    }
    const receiver = (): { dialHz: number; pitchHz: number } => ({ dialHz, pitchHz: ctx.settings.audio.pitchHz });

    let stations: Station[] = [];
    let selfId = '';
    let ice: IceServer[] = [];
    let icePolicy: IcePolicy = 'relay';
    let socketState: SocketState = 'closed';
    let socketDetail = '';
    let spotHz: number | null = null;
    let calling = false;

    const heard = new Map<string, Heard>();
    let contact: Contact | null = null;
    let partnerId: string | null = null;
    let contactWords = '';
    let txSeq = 0;
    /** Whose over it is in the current contact (§7: over to over). */
    const turn = new TurnKeeper();
    /**
     * What each heard station has sent, as played, so a report can carry a
     * transcript (§7 "report abuse from within a contact"). Decoded only at
     * the moment of a report — never shown during a contact, because copying
     * by ear is the skill this application exists to teach.
     */
    const sentByPeer = new Map<string, KeyEvent[]>();
    const TRANSCRIPT_EVENTS = 4000;
    /**
     * A60: text a station sent in a digital mode, by either route, each chunk
     * once. 0.16.0 builds no text mode, so nothing here is played or shown
     * yet; it is kept, as CW keying is, only so that a report about a station
     * carries what it sent. The first text mode (0.16.0) plays it.
     */
    const symbolLinks = new Map<string, SymbolLink>();
    const textByPeer = new Map<string, string>();
    const nowMs = (): number => ctx.audio.now * 1000;

    // ---- status ----
    const statusRow = el('div', { class: 'row' });
    const idInfo = describeIdentifier(me.callsign);
    function renderStatus(): void {
      clear(statusRow);
      // A drawn radio shows all this itself (callsign plate, band state, ON AIR, dial), so only a
      // contact in progress is listed above it (Mohammad, 11 Dec 2026).
      if (fp) {
        if (contactWords) statusRow.append(badge('Contact', contactWords, contact?.open ? 'good' : ''));
        statusRow.hidden = !contactWords;
        return;
      }
      statusRow.append(
        badge('You', idInfo.training ? `${idInfo.text} (training)` : me.verified ? idInfo.text : `${idInfo.text} (unconfirmed)`,
          idInfo.training ? 'warn' : me.verified ? '' : 'bad'),
        badge('Band', (socketDetail || socketState) + (socketState === 'open' && socket.rttMs > 0 ? ` · ${String(socket.rttMs)} ms` : ''),
          socketState === 'open' ? 'good' : socketState === 'refused' ? 'bad' : 'warn'),
        badge('On air', String(stations.length)),
        badge('Dial', formatFrequency(dialHz)),
      );
      if (contactWords) statusRow.append(badge('Contact', contactWords, contact?.open ? 'good' : ''));
    }

    // ---- dial ----
    const readout = el('div', {
      class: 'dial-readout', text: formatFrequency(dialHz), tabindex: 0, role: 'slider',
      'aria-valuemin': BAND.startHz, 'aria-valuemax': BAND.endHz, 'aria-valuenow': dialHz, 'aria-label': 'Frequency',
    });
    const range = el('input', {
      type: 'range', min: BAND.startHz, max: BAND.endHz, step: PLAN.stepHz, value: dialHz, 'aria-label': 'Tune',
    });
    /**
     * The band scope: §7's "tuning interface, not a list of users", drawn.
     * Every station is a bar whose height is its strength, labelled with its
     * callsign; the shaded passband around the red dial line is what the
     * receiver can hear; a drag across it tunes. The Heard list under it is
     * the legend, never the control.
     */
    const scope = el('div', { class: 'band-scope', tabindex: 0, role: 'slider', 'aria-label': 'Band — drag to tune',
      'aria-valuemin': BAND.startHz, 'aria-valuemax': BAND.endHz, 'aria-valuenow': dialHz });
    /**
     * The panadapter behind the scope: a spectrum along the top and a
     * waterfall beneath, drawn from what the receiver knows (core/spectrum).
     * A CW signal is only there while its key is down, so the waterfall
     * shows the code as it is sent. The DOM marks and labels sit over it.
     */
    const scopeCanvas = el('canvas', { class: 'scope-canvas', 'aria-hidden': 'true' });
    const knob = tuningKnob({
      label: 'Tuning knob', stepHz: PLAN.stepHz, min: BAND.startHz, max: BAND.endHz,
      onStep: (detents) => step(detents),
    });

    /**
     * The S-meter (0.16.0): the strongest signal sending in the passband, on
     * the band noise the filter lets through (core/smeter). Drawn with the
     * panadapter, in the same frame.
     */
    const METER_SEGS = 44;
    const meterSegs = Array.from({ length: METER_SEGS }, (_, i) =>
      el('i', { class: i >= Math.round((METER_SEGS * S9_DB) / SMETER_MAX_DB) ? 'over' : undefined }));
    const meterValue = el('span', { class: 'smeter-value', text: 'S1' });
    const meter = el('div', { class: 'smeter', role: 'meter', 'aria-label': 'S-meter', 'aria-valuemin': 0, 'aria-valuemax': SMETER_MAX_DB, 'aria-valuenow': 0, 'aria-valuetext': 'S1' },
      el('span', { class: 'smeter-label', text: 'S-meter' }),
      el('div', { class: 'smeter-scale' },
        el('div', { class: 'smeter-ticks', 'aria-hidden': 'true' },
          ...([[0, '1'], [12, '3'], [24, '5'], [36, '7'], [48, '9'], [68, '+20'], [88, '+40 dB']] as const).map(([db, label]) =>
            el('span', { class: db > S9_DB ? 'over' : undefined, style: `left:${String((db / SMETER_MAX_DB) * 100)}%`, text: label }))),
        el('div', { class: 'smeter-bar', 'aria-hidden': 'true' }, ...meterSegs)),
      meterValue);
    const needle = new MeterBallistics();
    let meterAtMs = 0;
    let meterLit = -1;
    /** When each station's RTTY is sounding, in audio-clock seconds. */
    const rttyOnAir = new Map<string, { from: number; to: number; page?: boolean }>();
    /**
     * How an RTTY signal looks on the waterfall (Mohammad, 10 Dec 2026: "not
     * as real"). Each row covers a bit or two, so the energy sits now on mark,
     * now on space, now on both: two broken, dotted lines rather than two
     * solid ones. Keying spreads some energy between and just outside the
     * tones, and the level drifts a little, as with a real signal's fading.
     */
    const rttyLook = new Map<string, { markShare: number; phase: number }>();
    let specAvg: Float32Array = new Float32Array(0);
    function rttyTraces(id: string, hz: number, level: number, span: number, nowMs: number, shiftHz = RTTY_SHIFT_HZ): { frac: number; level: number; on: boolean; widthFrac?: number }[] {
      const look = rttyLook.get(id) ?? { markShare: 0.6, phase: Math.random() * Math.PI * 2 };
      const bit = Math.random() < 0.58 ? 1 : 0;
      look.markShare = 0.35 * look.markShare + 0.65 * bit;
      rttyLook.set(id, look);
      const fade = 0.78 + 0.22 * Math.sin(nowMs / 1700 + look.phase);
      const base = Math.min(0.95, level) * fade;
      const frac = (f: number): number => (f - VIEW.startHz) / span;
      const toneWidth = (Math.min(shiftHz, 2 * RTTY_SHIFT_HZ) * 0.13) / span;
      return [
        { frac: frac(hz + shiftHz / 2), level: base * (0.3 + 0.7 * look.markShare), on: true, widthFrac: toneWidth },
        { frac: frac(hz - shiftHz / 2), level: base * (0.3 + 0.7 * (1 - look.markShare)), on: true, widthFrac: toneWidth },
        // Keying sidebands: a low haze across the shift and a little beyond it.
        { frac: frac(hz), level: base * (0.12 + 0.16 * Math.random()), on: true, widthFrac: (shiftHz * 0.42) / span },
      ];
    }
    /** Key under which this station's own RTTY is kept in `rttyOnAir`. */
    const SELF_KEY = '\u0000self';
    /** Key and station of the practice weather broadcast (see `wxPump`). */
    const WX_KEY = '\u0000wx';
    const wxStation: Station = { id: WX_KEY, callsign: WX_CALL, frequencyHz: WX_ON_AIR_HZ, strength: WX_ON_AIR_STRENGTH, transmitting: true, calling: false, mode: 'rtty' };
    /** Whether a station's RTTY is sounding now, by the clock it was scheduled on. */
    function rttySounding(id: string): boolean {
      const t = rttyOnAir.get(id);
      return rttyOverRunning(t?.page ? performance.now() / 1000 : ctx.audio.now, t);
    }
    function updateMeter(nowMs: number): void {
      const audioNowMs = ctx.audio.now * 1000;
      let target = noiseDb(band.noise, band.filterHz);
      for (const s of others()) {
        let on: boolean;
        if (mode === 'rtty') {
          on = rttySounding(s.id);
        } else {
          const h = heard.get(s.id);
          on = h ? h.trace.at(audioNowMs) : s.transmitting;
        }
        if (!on) continue;
        const r = receptionOf(s, receiver(), band);
        if (r.level > 0) target = combineDb(target, signalDb(r.level));
      }
      // r36: the busy band's practice stations read on the meter while their key is down.
      for (const c of crowdStations()) {
        if (!c.transmitting) continue;
        const r = receptionOf(c, receiver(), band);
        if (r.level > 0) target = combineDb(target, signalDb(r.level));
      }
      // A0WX never stops (RY between bulletins): it reads on the meter the moment you tune onto it (r33).
      if (wxOn()) {
        const r = receptionOf(wxStation, receiver(), band);
        if (r.level > 0) target = combineDb(target, signalDb(r.level));
      }
      const v = needle.step(target, meterAtMs ? nowMs - meterAtMs : 1000);
      meterAtMs = nowMs;
      // While you transmit the radio's meter reads output power, as a real one does.
      if (fp) fp.meter(powered ? v : 0, powered && spotHz !== null && transmitting() ? 0.72 : null);
      const lit = Math.round((v / SMETER_MAX_DB) * METER_SEGS);
      if (lit !== meterLit) {
        meterSegs.forEach((seg, i) => seg.classList.toggle('on', i < lit));
        meterLit = lit;
      }
      const label = sLabel(v);
      if (meterValue.textContent !== label) {
        meterValue.textContent = label;
        meter.setAttribute('aria-valuenow', String(Math.round(v)));
        meter.setAttribute('aria-valuetext', label);
      }
    }

    function setDial(hz: number): void {
      // While you transmit the dial is locked, as many radios lock the VFO
      // in transmit: your signal cannot slide across the band mid-over
      // (Mohammad, 10 Dec 2026).
      if (spotHz !== null && transmitting()) {
        range.value = String(dialHz);
        knob.setValue(dialHz);
        showTxLock();
        return;
      }
      dialHz = snap(hz, BAND);
      updateView();
      // r33: match the decoder to A0WX as the dial arrives, so its first characters print clean.
      if (panelReady) matchWxDecoder();
      // On the band, where you transmit follows your dial, as on a radio; outside the mode's segment you
      // only listen, and your spot stays where you last were inside it (r32).
      if (spotHz !== null && spotHz !== dialHz && inSegment()) {
        spotHz = dialHz;
        window.clearTimeout(respotTimer);
        respotTimer = window.setTimeout(() => {
          if (spotHz !== null && socketState === 'open') socket.send({ kind: 'spot', frequencyHz: spotHz, calling, mode });
        }, 150);
      }
      readout.textContent = formatFrequency(dialHz);
      readout.setAttribute('aria-valuenow', String(dialHz));
      range.value = String(dialHz);
      knob.setValue(dialHz);
      retune();
      renderStrip();
      renderStations();
      renderStatus();
      renderControls();
    }
    let respotTimer = 0;
    let wxWasNear = false;
    let panelReady = false;
    let lastKeyAt = 0;
    /** Whether you are transmitting now: an RTTY over sounding, or CW keying. */
    function transmitting(): boolean {
      if (mode === 'rtty') return rttySounding(SELF_KEY);
      const now = ctx.audio.now * 1000;
      return cwOverRunning(now, myTrace.at(now), lastKeyAt);
    }
    const txLock = el('p', { class: 'tx-lock', role: 'status', text: 'TX — tuning locked until your over ends.' });
    txLock.hidden = true;
    let txLockUntil = 0;
    function showTxLock(): void { txLockUntil = performance.now() + 1500; txLock.hidden = false; }
    const step = (detents: number): void => setDial(tune(dialHz, detents, BAND));

    range.addEventListener('input', () => setDial(Number(range.value)));
    const onTuneKey = (e: KeyboardEvent): void => {
      const big = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { step(big); e.preventDefault(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { step(-big); e.preventDefault(); }
      else if (e.key === 'PageUp') { step(100); e.preventDefault(); }
      else if (e.key === 'PageDown') { step(-100); e.preventDefault(); }
    };
    const onTuneWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const size = e.shiftKey ? 10 : 1;
      step(e.deltaY < 0 ? size : -size);
    };
    readout.addEventListener('keydown', onTuneKey);
    readout.addEventListener('wheel', onTuneWheel, { passive: false });
    scope.addEventListener('keydown', onTuneKey);
    scope.addEventListener('wheel', onTuneWheel, { passive: false });

    // Drag across the scope to tune, as a finger on a dial. A press on a
    // station's bar lands exactly on it (see renderStrip); a press anywhere
    // else lands where the finger is.
    const hzAt = (clientX: number): number => {
      const box = scope.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      return VIEW.startHz + frac * (VIEW.endHz - VIEW.startHz);
    };
    let dragging = false;
    scope.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).classList.contains('band-mark')) return;
      dragging = true;
      scope.setPointerCapture(e.pointerId);
      setDial(hzAt(e.clientX));
      scope.focus();
    });
    scope.addEventListener('pointermove', (e) => { if (dragging) setDial(hzAt(e.clientX)); });
    const stopDrag = (): void => { dragging = false; };
    scope.addEventListener('pointerup', stopDrag);
    scope.addEventListener('pointercancel', stopDrag);

    const stepButton = (d: number): HTMLButtonElement => {
      const label = Math.abs(d) >= 1000 ? `${String(Math.abs(d) / 1000)}k` : String(Math.abs(d));
      const b = el('button', { class: 'btn step', text: `${d > 0 ? '+' : '−'}${label}`,
        title: `${d > 0 ? 'Up' : 'Down'} ${Math.abs(d) >= 1000 ? `${String(Math.abs(d) / 1000)} kHz` : `${String(Math.abs(d))} Hz`}` });
      b.addEventListener('click', () => setDial(dialHz + d));
      return b;
    };
    const downSteps = el('div', { class: 'dial-group' }, ...TUNE_STEPS.filter((d) => d < 0).map(stepButton));
    const upSteps = el('div', { class: 'dial-group' }, ...TUNE_STEPS.filter((d) => d > 0).map(stepButton));
    const scanDown = el('button', { class: 'btn', text: '◂ Next', title: 'Next signal down the band' });
    const scanUp = el('button', { class: 'btn', text: 'Next ▸', title: 'Next signal up the band' });
    // Next finds the A0WX weather broadcast too, as a scan on a real radio would.
    // r32: Next scans the whole band, as the dial does.
    const scanList = (): Station[] => [...others(), ...(wxOn() ? [wxStation] : []), ...crowdStations()];
    scanDown.addEventListener('click', () => { const s = nextSignal(scanList(), receiver(), band, -1); if (s) setDial(s.frequencyHz); });
    scanUp.addEventListener('click', () => { const s = nextSignal(scanList(), receiver(), band, 1); if (s) setDial(s.frequencyHz); });

    const others = (): Station[] => stations.filter((s) => s.id !== selfId);

    /** A press on a station's mark tunes to it; the radio stays in the mode you chose (r32). */
    function tuneTo(s: Station): void { setDial(s.frequencyHz); }

    function renderStrip(): void {
      clear(scope);
      scope.append(scopeCanvas);
      scope.setAttribute('aria-valuenow', String(dialHz));
      const span = VIEW.endHz - VIEW.startHz;
      const frac = (hz: number): number => (hz - VIEW.startHz) / span;
      const x = (hz: number): string => `${String(frac(hz) * 100)}%`;
      // Ticks every kHz, labelled every 5, inside the band only (r35: the glass shows a little past it).
      const tickFrom = Math.max(BAND.startHz, Math.ceil(VIEW.startHz / 1000) * 1000);
      const tickTo = Math.min(BAND.endHz, VIEW.endHz);
      // r37: a narrow glass (the handheld, a phone) labels every 10 kHz, so the numbers do not run together.
      const labelEvery = scope.clientWidth > 0 && scope.clientWidth < 520 && span > 20_000 ? 10_000 : 5000;
      for (let hz = tickFrom; hz <= tickTo; hz += 1000) {
        const major = hz % 5000 === 0;
        scope.append(el('div', { class: `scope-tick${major ? ' major' : ''}`, style: `left:${x(hz)}` }));
        const room = (f: number): boolean => (scope.clientWidth > 0 ? f * scope.clientWidth > 22 && (1 - f) * scope.clientWidth > 22 : f > 0.04 && f < 0.96);
        if (hz % labelEvery === 0 && room(frac(hz))) {
          scope.append(el('span', { class: 'scope-tick-label', text: (hz / 1000).toFixed(0), style: `left:${x(hz)}` }));
        }
      }
      // The passband: the flat top of the receiver's filter, either side of
      // the dial. Signals outside it are still heard, fading with distance.
      // r21 (Mohammad): drawn the WebSDR way, in a black strip under the waterfall, not as a line
      // and shading over it. See passbandStrip().
      scope.append(passbandStrip(frac));
      // r35: outside the band, shaded, where the glass shows past an edge.
      if (VIEW.startHz < BAND.startHz) scope.append(el('div', { class: 'scope-oob', style: `left:0; width:${x(BAND.startHz)}`, 'aria-hidden': 'true' }));
      if (VIEW.endHz > BAND.endHz) scope.append(el('div', { class: 'scope-oob', style: `left:${x(BAND.endHz)}; right:0`, 'aria-hidden': 'true' }));
      // r29: where the shown band holds more than this mode's segment, mark the other part (in CW, the
      // digital segment above 7 040 kHz) so it reads as a neighbour you can see but not tune in this mode.
      if (VIEW.endHz > 7_040_000 && VIEW.startHz < 7_040_000) {
        scope.append(el('div', { class: 'scope-seg', style: `left:${x(7_040_000)}; width:${String((frac(Math.min(VIEW.endHz, BAND.endHz)) - frac(7_040_000)) * 100)}%`, 'aria-hidden': 'true' },
          el('span', { text: 'DIGITAL' })));
      }
      // Stations. Bars are drawn one per station; labels are drawn one per
      // CLUSTER — stations within a label's width of each other share one,
      // naming the strongest two and counting the rest — so five members on
      // one frequency read as a pile-up, not as five labels printed over each
      // other. The Heard list underneath carries the full detail.
      const sorted = [...stations, ...(wxOn() ? [wxStation] : [])].sort((a, b) => a.frequencyHz - b.frequencyHz);
      const CLUSTER = 0.05;
      const clusters: Station[][] = [];
      for (const s of sorted) {
        const last = clusters[clusters.length - 1];
        if (last && frac(s.frequencyHz) - frac((last[0] as Station).frequencyHz) < CLUSTER) last.push(s);
        else clusters.push([s]);
      }
      for (const s of sorted) {
        // 12 Dec (Mohammad, r41): "remove the marker on all radios". A0WX keeps its label and waterfall trace;
        // tune to it with the dial, the step keys, Next or a click on the waterfall.
        if (s.id === WX_KEY) continue;
        const r = receptionOf(s, receiver(), band);
        const classes = ['band-mark'];
        if (r.audible) classes.push('audible');
        if (s.transmitting) classes.push('tx');
        if (s.calling) classes.push('cq');
        if (s.id === selfId) classes.push('me');
        const mark = el('button', {
          class: classes.join(' '),
          title: `${s.callsign} — ${formatFrequency(s.frequencyHz)}${s.calling ? ' — calling CQ' : ''}`,
          'aria-label': `${s.callsign} at ${formatFrequency(s.frequencyHz)}`,
          style: `left:${x(s.frequencyHz)}; --level:${String(Math.max(0.15, s.strength))}`,
        });
        if (s.id !== selfId) mark.addEventListener('click', () => { tuneTo(s); });
        scope.append(mark);
      }
      let lastLabelFrac = -1;
      let tier = 0;
      for (const group of clusters) {
        // Strongest first; "you" is named last so the others read first.
        const named = [...group].sort((a, b) => (a.id === selfId ? 1 : 0) - (b.id === selfId ? 1 : 0) || b.strength - a.strength);
        const centre = named.reduce((sum, s) => sum + frac(s.frequencyHz), 0) / named.length;
        const words = named.slice(0, 2).map((s) => (s.id === selfId ? 'you' : s.callsign));
        const more = named.length - words.length;
        tier = centre - lastLabelFrac < 0.09 ? (tier + 1) % 3 : 0;
        lastLabelFrac = centre;
        const labelClasses = ['band-mark-label'];
        if (named.some((s) => s.calling)) labelClasses.push('cq');
        if (named.length === 1 && named[0]?.id === selfId) labelClasses.push('me');
        const edge = centre < 0.06 ? 'transform:none' : centre > 0.94 ? 'transform:translateX(-100%)' : '';
        scope.append(el('span', {
          class: labelClasses.join(' '),
          text: words.join(', ') + (more > 0 ? ` +${String(more)}` : ''),
          title: named.map((s) => `${s.callsign} — ${formatFrequency(s.frequencyHz)}`).join('\n'),
          style: `left:${String(centre * 100)}%; top:${String(0.25 + tier * 0.95)}rem; ${edge}`,
        }));
      }
    }

    /**
     * The receiver's passband as WebSDR draws it (r21, Mohammad's screenshots): a yellow outline in a
     * black strip under the waterfall, its width the receive filter at this zoom, with a thin yellow
     * line at the tuned frequency. CW gets the peaked bell of a narrow CW filter centred on the dial;
     * RTTY gets a flat-topped trapezoid wide enough for both tones (shift + 2 x baud), also centred,
     * because this radio's dial reads the middle of mark and space. The strip follows the dial, the
     * mode and the filter, in 2D and 3D.
     */
    function passbandStrip(frac: (hz: number) => number): HTMLElement {
      const strip = el('div', { class: 'scope-pbstrip', 'aria-hidden': 'true' });
      const W = Math.max(100, Math.round(scope.clientWidth) || 600);
      const H = 22;
      const px = (hz: number): number => frac(hz) * W;
      const cx = px(dialHz);
      const base = H - 4;
      const top = 5;
      let d: string;
      if (mode === 'cw') {
        const half = Math.max(5, px(dialHz + band.filterHz / 2) - cx);
        const skirt = half * 2.2;
        const pts: string[] = [];
        for (let i = 0; i <= 24; i += 1) {
          const t = -1 + (2 * i) / 24;
          const g = Math.exp(-(((t * skirt) / half) ** 2) * 0.693);
          pts.push(`${(cx + t * skirt).toFixed(1)},${(base - (base - top) * g).toFixed(1)}`);
        }
        d = `M${(cx - skirt - 10).toFixed(1)},${String(base)} L${pts.join(' L')} L${(cx + skirt + 10).toFixed(1)},${String(base)}`;
      } else {
        const bw = decoderShift + 2 * decoderBaud;
        const half = Math.max(7, px(dialHz + bw / 2) - cx);
        const slope = Math.max(3, half * 0.35);
        d = `M${(cx - half - slope - 8).toFixed(1)},${String(base)} L${(cx - half - slope).toFixed(1)},${String(base)} `
          + `L${(cx - half).toFixed(1)},${String(top)} L${(cx + half).toFixed(1)},${String(top)} `
          + `L${(cx + half + slope).toFixed(1)},${String(base)} L${(cx + half + slope + 8).toFixed(1)},${String(base)}`;
      }
      strip.innerHTML = `<svg viewBox="0 0 ${String(W)} ${String(H)}" width="100%" height="100%" preserveAspectRatio="none">`
        + `<path d="${d}" fill="none" stroke="#ffe23a" stroke-width="1.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
        + `<line x1="${cx.toFixed(1)}" y1="1" x2="${cx.toFixed(1)}" y2="${String(H - 1)}" stroke="#ffe23a" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>`;
      return strip;
    }

    // ---- the panadapter ----
    /** Our own key, as the display shows it: at the time each element sounds. */
    const myTrace = new KeyTrace();
    // A third of the glass for the spectrum, the rest for the waterfall,
    // which moves one pixel per frame at ~30 frames a second: a dit at
    // 18 WPM is two pixels, a dah six, and the glass holds about five
    // seconds of the band.
    const SPECTRUM_FRAC = 0.32;
    const ROW_PX = 1;
    let frameHandle: number | null = null;
    let lastFrameMs = 0;
    // Slower when the member asked for less motion; the code still shows.
    const FRAME_MS = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 100 : 40;
    // The waterfall's history lives in two offscreen canvases that alternate:
    // each frame the old one is drawn one row lower into the other. Drawing a
    // canvas onto ITSELF, the obvious way, makes Safari read the pixels back
    // every frame and the page crawls (reported the hour it shipped).
    let wfA = document.createElement('canvas');
    let wfB = document.createElement('canvas');
    // Only draw while the glass is on screen.
    let scopeVisible = true;
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) scopeVisible = e.isIntersecting;
    });
    seen.observe(scope);
    function sizeCanvas(): boolean {
      const w = Math.min(900, Math.max(1, Math.round(scope.clientWidth)));
      const h = Math.max(1, Math.round(scopeCanvas.clientHeight || scope.clientHeight));
      if (scopeCanvas.width !== w || scopeCanvas.height !== h) {
        scopeCanvas.width = w;
        scopeCanvas.height = h;
        return true;
      }
      return false;
    }
    /**
     * The 3D waterfall (2D / 3D key, 0.16.0): the last rows of the spectrum
     * as ridges in perspective, oldest at the back, newest across the front.
     */
    const W3_ROWS = 46;
    function draw3d(g: CanvasRenderingContext2D, w: number, h: number): void {
      g.fillStyle = '#02040a';
      g.fillRect(0, 0, w, h);
      const cx = w / 2; const top = h * 0.1; const bot = h * 0.98;
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      g.lineWidth = 1;
      for (let i = 0; i <= 10; i += 1) {
        g.beginPath(); g.moveTo(cx + (i / 10 - 0.5) * w * 0.55, top); g.lineTo(cx + (i / 10 - 0.5) * w, bot); g.stroke();
      }
      const M = 180;
      const n = history.length;
      for (let k = n - 1; k >= 0; k -= 1) {
        const r = history[k] as Float32Array;
        const t = 1 - k / Math.max(1, W3_ROWS - 1);
        const z = t ** 1.6;
        const y0 = top + (bot - top) * z;
        const half = w * (0.275 + 0.225 * z);
        const amp = h * (0.1 + 0.28 * z);
        const xs: number[] = []; const ys: number[] = []; const vs: number[] = [];
        for (let i = 0; i <= M; i += 1) {
          const fx = i / M;
          const v = r[Math.min(r.length - 1, Math.round(fx * (r.length - 1)))] as number;
          xs.push(cx + (fx - 0.5) * 2 * half); ys.push(y0 - v * amp); vs.push(v);
        }
        g.beginPath(); g.moveTo(xs[0] as number, y0);
        for (let i = 0; i <= M; i += 1) g.lineTo(xs[i] as number, ys[i] as number);
        g.lineTo(xs[M] as number, y0); g.closePath();
        g.fillStyle = '#02040a'; g.fill();
        // One stroke per level band keeps this cheap: four colours a row.
        g.lineWidth = 1 + 1.4 * z;
        for (let b = 0; b < 4; b += 1) {
          const [cr, cg, cb] = waterfallColour((b + 0.6) / 4);
          g.strokeStyle = `rgba(${String(cr)},${String(cg)},${String(cb)},${(0.35 + 0.65 * z).toFixed(2)})`;
          g.beginPath();
          for (let i = 1; i <= M; i += 1) {
            const lv = Math.min(3, Math.floor(Math.max(vs[i - 1] as number, vs[i] as number) * 4));
            if (lv !== b) continue;
            g.moveTo(xs[i - 1] as number, ys[i - 1] as number); g.lineTo(xs[i] as number, ys[i] as number);
          }
          g.stroke();
        }
      }
      // The dial line through the front row.
      const dx = cx + ((dialHz - VIEW.startHz) / (VIEW.endHz - VIEW.startHz) - 0.5) * w;
      g.fillStyle = '#ff4a2a'; g.fillRect(dx - 1, bot - h * 0.4, 2, h * 0.4);
    }
    function drawFrame(nowMs: number): void {
      frameHandle = window.requestAnimationFrame(drawFrame);
      if (nowMs - lastFrameMs < FRAME_MS) return;
      lastFrameMs = nowMs;
      if (document.visibilityState !== 'visible') return;
      // The meter and the radio's display run even while the scope is scrolled out of view.
      updateMeter(nowMs);
      txLock.hidden = !(spotHz !== null && transmitting()) && performance.now() > txLockUntil;
      if (fp && nowMs - lastFaceSync > 200) { lastFaceSync = nowMs; syncFace(); }
      if (!scopeCanvas.isConnected) return;
      const g = scopeCanvas.getContext('2d');
      if (!g) return;
      if (!scopeVisible) return;
      const resized = sizeCanvas();
      const w = scopeCanvas.width;
      const h = scopeCanvas.height;
      const specH = Math.round(h * SPECTRUM_FRAC);
      const wfH = h - specH;
      if (resized || viewChanged || wfA.width !== w || wfA.height !== wfH) {
        viewChanged = false;
        for (const c of [wfA, wfB]) {
          c.width = w; c.height = wfH;
          const cg = c.getContext('2d');
          if (cg) { cg.fillStyle = '#000028'; cg.fillRect(0, 0, w, wfH); }
        }
      }
      const span = VIEW.endHz - VIEW.startHz;
      const audioNow = ctx.audio.now * 1000;
      // r29: each station is drawn as its own mode looks, whatever mode this radio is in. An RTTY
      // station is two tones, mark and space, RTTY_SHIFT_HZ apart: two traces. Outside RTTY this
      // receiver does not play their text, so the server's "transmitting" says when they are sending.
      const list = stations.flatMap((s) => {
        const h2 = heard.get(s.id);
        const level = Math.max(0, Math.min(1, s.strength));
        const sm = s.mode ?? 'cw';
        if (sm === 'rtty') {
          const on = rttySounding(s.id === selfId ? SELF_KEY : s.id) || (mode !== 'rtty' && s.transmitting);
          return on ? rttyTraces(s.id, s.frequencyHz, level, span, nowMs) : [];
        }
        const on = s.id === selfId && sm === mode ? myTrace.at(audioNow) : h2 ? h2.trace.at(audioNow) : s.transmitting;
        return [{ frac: (s.frequencyHz - VIEW.startHz) / span, level, on, widthFrac: (sm === 'cw' ? CW_DRAWN_HZ : MODES[sm].bandwidthHz) / span }];
      });
      if (wxOn()) list.push(...rttyTraces(WX_KEY, WX_ON_AIR_HZ, WX_ON_AIR_STRENGTH, span, nowMs, WX_SHIFT_HZ));
      for (const c of crowdStations()) {
        if (c.mode === 'rtty') { if (c.transmitting) list.push(...rttyTraces(c.id, c.frequencyHz, c.strength, span, nowMs)); }
        else list.push({ frac: (c.frequencyHz - VIEW.startHz) / span, level: c.strength, on: c.transmitting, widthFrac: CW_DRAWN_HZ / span });
      }
      // r36: a static crash heard in the speaker flashes the waterfall row with it.
      const lc = chain?.lastCrash;
      const tNow = ctx.audio.now;
      const crash = lc && tNow >= lc.atS && tNow <= lc.endS + 0.05 ? Math.min(0.5, lc.level * 0.9) : 0;
      const row = spectrumRow({ bins: w, stations: list, noise: band.noise, random: Math.random, crash });
      history.unshift(row);
      if (history.length > W3_ROWS) history.length = W3_ROWS;
      if (fp?.w3()) { draw3d(g, w, h); return; }

      // Waterfall: the previous history one row lower into the other buffer,
      // the new row at the top, then the result onto the glass.
      const wg = wfB.getContext('2d');
      if (!wg) return;
      wg.drawImage(wfA, 0, ROW_PX);
      const line = wg.createImageData(w, ROW_PX);
      for (let x = 0; x < w; x += 1) {
        const [r, gg, b] = waterfallColour(row[x] as number);
        for (let y = 0; y < ROW_PX; y += 1) {
          const o = (y * w + x) * 4;
          line.data[o] = r; line.data[o + 1] = gg; line.data[o + 2] = b; line.data[o + 3] = 255;
        }
      }
      wg.putImageData(line, 0, 0);
      [wfA, wfB] = [wfB, wfA];
      g.drawImage(wfA, 0, specH);

      // Spectrum: the row as a filled trace, amber on glass.
      g.fillStyle = '#07090b';
      g.fillRect(0, 0, w, specH);
      g.beginPath();
      g.moveTo(0, specH);
      // In RTTY the trace is averaged over the last second or so, as an RTTY
      // program shows it: rounded mark and space peaks on a raised plateau of
      // keying sidebands, over a smooth floor. CW keeps the live row.
      let shown: Float32Array = row;
      if (mode === 'rtty') {
        if (specAvg.length !== w) specAvg = Float32Array.from(row);
        for (let x = 0; x < w; x += 1) specAvg[x] = 0.88 * (specAvg[x] as number) + 0.12 * (row[x] as number);
        shown = specAvg;
      }
      for (let x = 0; x < w; x += 1) g.lineTo(x, specH - (shown[x] as number) * (specH - 4));
      g.lineTo(w, specH);
      g.closePath();
      const fill = g.createLinearGradient(0, 0, 0, specH);
      fill.addColorStop(0, 'rgba(255,181,69,0.85)');
      fill.addColorStop(1, 'rgba(255,181,69,0.12)');
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = 'rgba(255,225,170,0.9)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x < w; x += 1) {
        const y = specH - (row[x] as number) * (specH - 4);
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      // A hairline between spectrum and waterfall.
      g.fillStyle = 'rgba(255,181,69,0.35)';
      g.fillRect(0, specH - 1, w, 1);
    }
    frameHandle = window.requestAnimationFrame(drawFrame);

    // ---- heard ----
    const stationList = el('div', { class: 'station-list' });
    function renderStations(): void {
      clear(stationList);
      const scan: Reception[] = bandScan(others(), receiver(), band);
      if (scan.length === 0) {
        // A CQ is meant to be found: name the callers who are off the dial and
        // where they are. A station merely on the band can still be missed.
        const callers = others().filter((s) => s.calling);
        if (callers.length > 0) {
          for (const s of callers) {
            const go = el('button', { class: 'btn primary', text: `Tune to ${s.callsign}` });
            go.addEventListener('click', () => setDial(s.frequencyHz));
            stationList.append(el('div', { class: 'station-row' },
              el('div', { class: 'station-main' },
                el('b', { class: 'mono', text: s.callsign }),
                el('span', { class: 'badge good', text: 'CQ' }),
                el('span', { class: 'hint', text: `calling at ${formatFrequency(s.frequencyHz)} — off your dial` })),
              el('div', { class: 'row' }, go)));
          }
          return;
        }
        stationList.append(el('p', { class: 'hint', text: others().length === 0
          ? 'Nobody else is on the band. Call CQ and see who comes back.'
          : 'Nothing audible here. Tune across the band, or use Next signal.' }));
        return;
      }
      for (const r of scan) {
        const id = describeIdentifier(r.station.callsign);
        const isPartner = r.station.id === partnerId;
        const actions = el('div', { class: 'row' });
        const button = (text: string, cls: string, onClick: () => void): void => {
          const b = el('button', { class: cls, text });
          b.addEventListener('click', onClick);
          actions.append(b);
        };
        if (r.offsetHz !== 0) button('Zero-beat', 'btn', () => setDial(r.station.frequencyHz));
        if (!isPartner && contact === null) {
          button(r.station.calling ? 'Answer' : 'Call', 'btn primary', () => void startContact(r.station));
        }
        if (isPartner) button('End contact', 'btn danger', () => endContact('you ended the contact'));
        button('Report', 'btn', () => report(r.station));
        if (me.role === 'admin') {
          button('Mute', 'btn danger', () => moderate(r.station, 'mute'));
          button('Remove', 'btn danger', () => moderate(r.station, 'remove'));
        }
        stationList.append(
          el('div', { class: `station-row${isPartner ? ' partner' : ''}` },
            el('div', { class: 'station-main' },
              el('b', { class: 'mono', text: id.text }),
              id.training ? el('span', { class: 'badge warn', text: 'training' }) : null,
              r.station.unconfirmed ? el('span', { class: 'badge bad', text: 'unconfirmed', title: 'This callsign has not yet been confirmed by an administrator; a contact with it is not exportable.' }) : null,
              r.station.calling ? el('span', { class: 'badge good', text: 'CQ' }) : null,
              r.station.transmitting ? el('span', { class: 'badge', text: 'keying' }) : null,
              el('span', { class: 's-meter', title: describeSignal(r), style: `--level:${String(Math.min(1, r.level))}` }, el('i')),
              el('span', { class: 'hint',
                text: `${formatFrequency(r.station.frequencyHz)} · ${String(Math.round(r.audioHz))} Hz · ${describeSignal(r)}` }),
              aboutLine(r.station),
              linkLine(r.station.id)),
            actions,
          ),
        );
      }
    }

    /**
     * Who they are, as their profile has it (§8): name, QTH, grid, rig,
     * antenna, licence — whatever they filled in, nothing for what they left
     * blank. This is what you would be told in the exchange; seeing it is not
     * the same as copying it, so it is a small line, not a card.
     */
    function aboutLine(s: Station): HTMLElement | null {
      const a = s.about;
      if (!a) return null;
      const parts = [a.name, a.qth, a.grid, a.rig, a.antenna, a.licence].filter((x): x is string => Boolean(x));
      if (parts.length === 0) return null;
      return el('span', { class: 'hint about-line', text: parts.join(' · ') });
    }

    /**
     * What the link to one station is doing, in words a member can act on.
     * Empty until something has been heard. A bad connection is named as a
     * connection (late, missing, a grown buffer), never left to sound like
     * bad sending. The buffer is shown once it has grown past the floor, so
     * a member who finds the exchange slow can see the delay is the
     * connection's, and how much of it there is.
     */
    function linkLine(peerId: string): HTMLElement {
      const h = heard.get(peerId);
      const line = el('span', { class: 'hint link-line', 'data-peer': peerId });
      if (!h || h.link.stats.received === 0) return line;
      const st = h.link.stats;
      const trouble = st.lateDropped + st.missing + (st.bufferMs >= SLOW_BUFFER_MS ? 1 : 0);
      line.textContent = `link: ${String(st.received)} received`
        + (st.latePlayed ? `, ${String(st.latePlayed)} late` : '')
        + (st.lateDropped ? `, ${String(st.lateDropped)} skipped` : '')
        + (st.missing ? `, ${String(st.missing)} missing` : '')
        + (st.bufferMs > DEFAULT_LINK.bufferMs ? ` · delay ${String(st.bufferMs)} ms` : '')
        + (h.voice ? ` · playing at ${String(Math.round(h.voice.pitchHz))} Hz` : '');
      if (trouble > 0) line.classList.add('bad');
      return line;
    }

    function refreshLinkLines(): void {
      for (const old of Array.from(stationList.querySelectorAll('.link-line'))) {
        old.replaceWith(linkLine(old.getAttribute('data-peer') ?? ''));
      }
    }

    // ---- listening ----
    function ensureHeard(peerId: string): Heard {
      let h = heard.get(peerId);
      if (!h) {
        h = { link: new KeyLink(), voice: null, trace: new KeyTrace() };
        heard.set(peerId, h);
      }
      return h;
    }

    let retuneTimer: number | null = null;
    /** Coalesce a slider drag into one cross-fade a few tens of ms later. */
    function retune(): void {
      if (retuneTimer !== null) return;
      retuneTimer = window.setTimeout(() => {
        retuneTimer = null;
        retuneNow();
      }, 40);
    }
    function retuneNow(): void {
      for (const [peerId, h] of heard) {
        const s = stations.find((x) => x.id === peerId);
        if (!s || !h.voice) continue;
        const r = receptionOf(s, receiver(), band);
        h.voice.setPitch(r.audioHz);
        h.voice.setLevel(r.audible ? r.level : 0);
      }
      refreshLinkLines();
    }

    function hearPacket(peerId: string, packet: KeyPacket): void {
      const s = stations.find((x) => x.id === peerId);
      if (!s || !ctx.audio.isRunning) return;
      const h = ensureHeard(peerId);
      const scheduled = h.link.receive(packet, ctx.audio.now * 1000);
      if (!scheduled || scheduled.disposition === 'duplicate') return;
      const r = receptionOf(s, receiver(), band);
      if (!h.voice) {
        try {
          h.voice = ctx.audio.voice(r.audioHz, r.audible ? r.level : 0, ensureChain());
        } catch {
          return;
        }
      }
      h.voice.keyAt(scheduled.playAtMs / 1000, scheduled.down);
      h.trace.push(scheduled.playAtMs, scheduled.down);
      if (peerId === partnerId) turn.theirKey(scheduled.playAtMs, scheduled.down);
      const sent = sentByPeer.get(peerId) ?? [];
      sent.push({ down: scheduled.down, t: scheduled.playAtMs });
      if (sent.length > TRANSCRIPT_EVENTS) sent.splice(0, sent.length - TRANSCRIPT_EVENTS);
      sentByPeer.set(peerId, sent);
      if (!scheduled.down) refreshLinkLines();
    }

    function hearSymbols(peerId: string, packet: SymbolPacket): void {
      if (!stations.some((x) => x.id === peerId)) return;
      let link = symbolLinks.get(peerId);
      if (!link) {
        link = new SymbolLink();
        symbolLinks.set(peerId, link);
      }
      // The same chunk may come by the server and by the data channel.
      if (link.receive(packet, nowMs()).disposition === 'duplicate') return;
      textByPeer.set(peerId, ((textByPeer.get(peerId) ?? '') + packet.text).slice(-MAX_TRANSCRIPT));
      // r32: an RTTY signal is heard in any mode, as on a real radio; it is decoded only in RTTY.
      if (packet.mode === 'rtty') playRtty(peerId, packet.text);
    }

    /**
     * RTTY from another station (A60: content, not audio). This browser
     * modulates what they sent at the audio frequency their offset from the
     * dial gives, plays it into the band, and decodes it with a receiver
     * tuned to the dial: on frequency it copies, a little off it garbles,
     * as on a radio. The copy shown is decoded from the signal at the strength
     * this receiver hears it, so a weak station prints with errors.
     */
    const rttyNextAt = new Map<string, number>();
    const rttyNextQuiet = new Map<string, number>();
    let rttyCtx: AudioContext | null = null;
    /**
     * The audio context RTTY may schedule on, or null to run on the page clock (r25). A new context
     * after an audio restart starts its clock at zero, so every time kept against the old one is
     * dropped; a context that is not running gets no audio (its clock stands still).
     */
    function rttyAudio(): AudioContext | null {
      const c = ctx.audio.context;
      if (c !== rttyCtx) {
        rttyCtx = c;
        rttyNextAt.clear();
        for (const [k, v] of rttyOnAir) if (!v.page) rttyOnAir.delete(k);
        selfNextAt = 0;
      }
      return c !== null && c.state === 'running' ? c : null;
    }
    const soundHint = el('p', { class: 'hint', text: 'Sound is off, so you see the copy but do not hear the signal. Press Enable sound at the top to hear it.' });
    soundHint.hidden = true;
    const rttyDemods = new Map<string, RttyDemodulator>();
    /** The receiver's decoder speed and shift, as an RTTY program sets them. */
    let decoderBaud = RTTY_BAUD;
    let decoderShift = RTTY_SHIFT_HZ;

    /**
     * The practice weather broadcast on the air (Mohammad, 10 Dec 2026): A0WX
     * sends without a break near the top of the RTTY segment, at 50 Bd and
     * 450 Hz like the Digital tab's station. It is made here, in each
     * receiver, not sent by the server: everyone on the band hears the same
     * station on the same frequency. Leaving the band silences it, as it
     * does every other station.
     */
    // r29: A0WX is on the band in every mode (drawn and labelled); it is decoded and heard only in RTTY.
    function wxOn(): boolean { return !left; }
    /**
     * Tuning onto A0WX sets the decoder to the station's 50 Bd / 450 Hz (r25): at the members' usual
     * 45.45 Bd / 170 Hz its copy is only garbage. Once, on arrival; tap the readings to change it back.
     */
    let wxNear = false;
    function matchWxDecoder(): void {
      const near = mode === 'rtty' && wxOn() && Math.abs(dialHz - WX_ON_AIR_HZ) <= 150;
      if (near && !wxNear && (decoderBaud !== WX_BAUD || decoderShift !== WX_SHIFT_HZ)) {
        decoderBaud = WX_BAUD;
        decoderShift = WX_SHIFT_HZ;
        rttyDemods.clear();
        renderStrip();
        ctx.toast(`Decoder set to ${String(WX_BAUD)} Bd · ${String(WX_SHIFT_HZ)} Hz for ${WX_CALL}.`);
      }
      wxNear = near;
    }
    let wxQueue = '';
    let wxFetching = false;
    function wxPump(): void {
      if (!wxOn()) { wxQueue = ''; return; }
      // r33: tuning onto A0WX from far away drops the silent page-clock schedule, so its tones start
      // within one pump instead of after the queued quiet stretch.
      const wxNearNow = Math.abs(dialHz - WX_ON_AIR_HZ) <= 1200;
      if (wxNearNow && !wxWasNear) rttyNextQuiet.delete(WX_KEY);
      wxWasNear = wxNearNow;
      const audioCtx = rttyAudio();
      const pageNow = performance.now() / 1000;
      const ahead = Math.max(
        audioCtx ? (rttyNextAt.get(WX_KEY) ?? 0) - audioCtx.currentTime : 0,
        (rttyNextQuiet.get(WX_KEY) ?? 0) - pageNow);
      // A schedule more than a few seconds ahead can only be left over from another clock: drop it.
      if (ahead > 8) { rttyNextAt.delete(WX_KEY); rttyNextQuiet.delete(WX_KEY); return; }
      if (ahead > 1.5) return;
      // The next bulletin is fetched while this one is still going out, so
      // the station never stops; until the first arrives it sends RY idle.
      if (wxQueue.length < 60 && !wxFetching) {
        wxFetching = true;
        void nextWeatherBulletin(random).then((b) => { wxQueue += b.text; }).finally(() => { wxFetching = false; });
      }
      if (wxQueue === '') wxQueue = 'RYRYRYRYRY';
      // A few characters at a time, so a retune is heard at once.
      const piece = wxQueue.slice(0, 10);
      wxQueue = wxQueue.slice(10);
      playRtty(WX_KEY, piece, { baud: WX_BAUD, shiftHz: WX_SHIFT_HZ });
    }
    const wxTimer = window.setInterval(wxPump, 400);

    /**
     * r36 (Mohammad: "contest noise is not realistic at all"): with the NOISE switch on BUSY the band
     * fills with practice contest stations, as a real contest weekend does: CW stations calling CQ TEST
     * and sending exchanges at their own speed, strength, fading and drift across the CW part, and a few
     * RTTY stations sending bursts in the digital part. Made in each receiver, like A0WX; never members.
     */
    const crand = (): number => Math.random();
    let crowd: CrowdStation[] = [];
    interface RttyCrowd { id: string; hz: number; strength: number; burstEndS: number; nextBurstS: number; plannedToS: number; bits: [number, number, boolean][] }
    let rttyCrowd: RttyCrowd[] = [];
    const crowdVoices = new Map<string, Voice[]>();
    let crowdClockAudio = false;
    const crowdClock = (): number => (crowdClockAudio ? ctx.audio.now : performance.now() / 1000);
    const crowdOn = (): boolean => !left && powered && readBandPreset() === 'contest';
    const crowdStation = (c: CrowdStation, tS: number): Station => {
      const n = crowdNow(c, tS);
      return { id: c.id, callsign: c.call, frequencyHz: Math.round(n.hz), strength: n.level, transmitting: keyedAt(c, tS), calling: false, mode: 'cw' };
    };
    function crowdStations(): Station[] {
      if (!crowd.length) return [];
      const t = crowdClock();
      return [...crowd.map((c) => crowdStation(c, t)),
        ...rttyCrowd.map((r): Station => ({ id: r.id, callsign: '', frequencyHz: r.hz, strength: r.strength, transmitting: t < r.burstEndS, calling: false, mode: 'rtty' }))];
    }
    function dropCrowdVoices(): void {
      for (const vs of crowdVoices.values()) for (const v of vs) v.dispose();
      crowdVoices.clear();
    }
    function crowdPump(): void {
      if (!crowdOn()) { if (crowd.length) { crowd = []; rttyCrowd = []; dropCrowdVoices(); } return; }
      const audioNow = ctx.audio.isRunning;
      if (audioNow !== crowdClockAudio) { crowdClockAudio = audioNow; dropCrowdVoices(); for (const c of crowd) { c.keyed = []; c.busyUntilS = 0; } for (const r of rttyCrowd) { r.bits = []; r.plannedToS = 0; r.nextBurstS = 0; r.burstEndS = 0; } }
      const now = crowdClock();
      if (!crowd.length) {
        const avoid = [...stations.map((x) => x.frequencyHz), WX_ON_AIR_HZ];
        crowd = makeCrowd(crand, 7_000_000, 7_040_000, 14, avoid);
        rttyCrowd = [7_041_200, 7_043_100, 7_045_600].map((hz, i) => ({ id: `\u0000rcrowd${String(i)}`, hz: hz + Math.round((crand() - 0.5) * 400), strength: 0.25 + crand() * 0.45, burstEndS: 0, nextBurstS: now + crand() * 4, plannedToS: 0, bits: [] }));
        // Stagger the first calls so the band does not start in unison.
        for (const c of crowd) c.busyUntilS = now + crand() * 5;
      }
      const chainIn = audioNow ? ensureChain() : undefined;
      for (const c of crowd) {
        const added = planOver(c, now + 0.25, crand);
        if (!chainIn) continue;
        const st = crowdStation(c, now);
        const r = receptionOf(st, receiver(), band);
        let vs = crowdVoices.get(c.id);
        if (!vs) { try { vs = [ctx.audio.voice(r.audioHz, 0, chainIn)]; crowdVoices.set(c.id, vs); } catch { continue; } }
        const v = vs[0] as Voice;
        v.setPitch(Math.round(r.audioHz / 2) * 2);
        v.setLevel(r.audible ? r.level : 0);
        for (const [a, b] of added) { v.keyAt(a, true); v.keyAt(b, false); }
      }
      // RTTY bursts: mark and space as two tones keyed alternately, 45.45 Bd, 170 Hz shift.
      const BIT = 1 / 45.45;
      for (const rc of rttyCrowd) {
        if (now >= rc.burstEndS && now >= rc.nextBurstS) { rc.burstEndS = now + 0.3 + 4 + crand() * 8; rc.nextBurstS = rc.burstEndS + 3 + crand() * 9; rc.plannedToS = now + 0.3; }
        if (!chainIn || rc.plannedToS >= rc.burstEndS) continue;
        const centre: Station = { id: rc.id, callsign: '', frequencyHz: rc.hz, strength: rc.strength, transmitting: true, calling: false, mode: 'rtty' };
        const rm = receptionOf({ ...centre, frequencyHz: rc.hz + 85 }, receiver(), band);
        const rs = receptionOf({ ...centre, frequencyHz: rc.hz - 85 }, receiver(), band);
        let vs = crowdVoices.get(rc.id);
        if (!vs) { try { vs = [ctx.audio.voice(rm.audioHz, 0, chainIn), ctx.audio.voice(rs.audioHz, 0, chainIn)]; crowdVoices.set(rc.id, vs); } catch { continue; } }
        const [vm, vsp] = vs as [Voice, Voice];
        vm.setPitch(rm.audioHz); vsp.setPitch(rs.audioHz);
        vm.setLevel(rm.audible ? rm.level * 0.8 : 0); vsp.setLevel(rs.audible ? rs.level * 0.8 : 0);
        // Plan about a second ahead, one bit at a time; idle mark at the end.
        const until = Math.min(rc.burstEndS, now + 1.2);
        let mark = true;
        for (let t = rc.plannedToS; t < until; t += BIT) {
          mark = crand() < 0.55;
          vm.keyAt(t, mark); vsp.keyAt(t, !mark);
        }
        rc.plannedToS = until;
        if (until >= rc.burstEndS) { vm.keyAt(until, false); vsp.keyAt(until, false); }
      }
    }
    const crowdTimer = window.setInterval(crowdPump, 250);
    function playRtty(peerId: string, text: string, sends?: { baud: number; shiftHz: number }): void {
      const station = peerId === WX_KEY ? wxStation : stations.find((x) => x.id === peerId);
      const audioCtx = rttyAudio();
      if (!station || !text) return;
      const offsetHz = station.frequencyHz - dialHz;
      const txOptions = { sampleRate: RTTY_RATE, centreHz: RTTY_CENTRE_HZ + offsetHz, idleS: 0.1, ...(sends ?? {}) };
      if (Math.abs(offsetHz) > 1200) {
        // Outside the audio passband: nothing to hear or decode. The weather
        // station still shows on the glass, as a broadcaster you can see
        // and tune to; it keeps its own time on the page clock.
        if (peerId === WX_KEY) {
          const lengthS = rtty.modulate(text, txOptions).length / RTTY_RATE;
          const pageNow = performance.now() / 1000;
          const startAt = Math.max(pageNow, rttyNextQuiet.get(peerId) ?? 0);
          rttyNextQuiet.set(peerId, startAt + lengthS);
          rttyOnAir.set(peerId, { from: startAt, to: startAt + lengthS, page: true });
        }
        return;
      }
      const clean = rtty.modulate(text, txOptions);
      const strength = Math.max(0, Math.min(1, station.strength));
      const snrDb = 20 * Math.log10(Math.max(0.01, strength)) + 12;
      const noisy = addNoise(clean, snrDb, RTTY_RATE, random);
      let demod = rttyDemods.get(peerId);
      if (!demod) { demod = rtty.demodulator({ sampleRate: RTTY_RATE, centreHz: RTTY_CENTRE_HZ, baud: decoderBaud, shiftHz: decoderShift }); rttyDemods.set(peerId, demod); }
      const lengthS = clean.length / RTTY_RATE;
      // The copy is decoded from the signal whether or not sound is on: a
      // member who has not pressed Enable sound still sees the text. Without
      // sound the timing runs on the page clock, kept apart from the audio
      // clock so the two never mix.
      let startAt: number;
      let clockNow: () => number;
      if (audioCtx !== null) {
        const input = ensureChain();
        const buffer = audioCtx.createBuffer(1, clean.length, RTTY_RATE);
        buffer.getChannelData(0).set(clean);
        const source = audioCtx.createBufferSource();
        source.buffer = buffer;
        const gain = audioCtx.createGain();
        gain.gain.value = 0.35 * strength;
        source.connect(gain);
        gain.connect(input ?? audioCtx.destination);
        startAt = Math.max(audioCtx.currentTime + 0.05, rttyNextAt.get(peerId) ?? 0);
        source.start(startAt);
        rttyNextAt.set(peerId, startAt + lengthS);
        const sounding = rttyOnAir.get(peerId);
        rttyOnAir.set(peerId, { from: sounding && sounding.to >= startAt - 0.01 ? sounding.from : startAt, to: startAt + lengthS });
        clockNow = () => audioCtx.currentTime;
      } else {
        const pageNow = performance.now() / 1000;
        startAt = Math.max(pageNow + 0.05, rttyNextQuiet.get(peerId) ?? 0);
        rttyNextQuiet.set(peerId, startAt + lengthS);
        rttyOnAir.set(peerId, { from: startAt, to: startAt + lengthS, page: true });
        clockNow = () => performance.now() / 1000;
        soundHint.hidden = false;
      }
      if (mode !== 'rtty') return;
      const chunk = Math.round(0.05 * RTTY_RATE);
      for (let at = 0; at < noisy.length; at += chunk) {
        const end = Math.min(noisy.length, at + chunk);
        const got = demod.push(noisy.subarray(at, end));
        if (!got) continue;
        const delayMs = (startAt - clockNow() + end / RTTY_RATE) * 1000;
        window.setTimeout(() => { if (!wrap.isConnected) return; showRtty(got, 'them'); }, Math.max(0, delayMs));
      }
    }

    /** Tell the server what this receiver has heard from each station. */
    function reportLinks(): void {
      renderStatus();
      if (socketState !== 'open') return;
      const agent = navigator.userAgent.slice(0, 200);
      for (const [peerId, h] of heard) {
        const st = h.link.stats;
        if (st.received === 0) continue;
        socket.send({
          kind: 'link', peer: peerId,
          received: st.received, latePlayed: st.latePlayed, lateDropped: st.lateDropped, missing: st.missing,
          offsetMs: st.offsetMs, resyncs: st.resyncs, playingHz: h.voice ? h.voice.pitchHz : 0,
          bufferMs: st.bufferMs, agent,
        });
      }
    }
    const reportTimer = window.setInterval(reportLinks, 10_000);

    // Back to the foreground (a phone unlocked, a tab re-selected): if the
    // socket died meanwhile, reconnect now rather than after the backoff.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') socket.nudge();
    };
    document.addEventListener('visibilitychange', onVisible);

    /** Follow the turn: the pad says whose over it is, and the row lamps it. */
    const turnLamp = el('span', { class: 'badge turn-lamp', hidden: true });
    function renderTurn(): void {
      if (contact === null || !key.armed) {
        key.setHeld(false);
        turnLamp.hidden = true;
        return;
      }
      const whose = turn.at(nowMs());
      key.setHeld(whose === 'theirs');
      turnLamp.hidden = false;
      turnLamp.className = `badge turn-lamp ${whose === 'theirs' ? 'warn' : whose === 'mine' ? 'good' : ''}`;
      turnLamp.textContent = whose === 'theirs' ? 'their over' : whose === 'mine' ? 'your over' : 'either may send';
    }
    const turnTimer = window.setInterval(renderTurn, 250);

    function forget(peerId: string): void {
      const h = heard.get(peerId);
      if (h) {
        h.voice?.dispose();
        heard.delete(peerId);
      }
      sentByPeer.delete(peerId);
      symbolLinks.delete(peerId);
      rttyDemods.delete(peerId);
      rttyNextAt.delete(peerId);
      textByPeer.delete(peerId);
    }

    /** What a station sent, decoded as a machine would copy it, for a report. */
    function transcriptOf(peerId: string): string {
      const sent = sentByPeer.get(peerId);
      let cw = '';
      if (sent && sent.length >= 2) {
        try {
          cw = decode([...sent].sort((a, b) => a.t - b.t), { tolerance: 0.5 }).text;
        } catch {
          cw = '';
        }
      }
      const text = textByPeer.get(peerId) ?? '';
      return (cw && text ? `${cw}\n[digital] ${text}` : cw || (text ? `[digital] ${text}` : '')).slice(0, MAX_TRANSCRIPT);
    }

    // ---- socket ----
    const socket = new BandSocket({
      token: readSession() ?? '',
      onState: (state, detail) => {
        socketState = state;
        socketDetail = detail;
        if (state === 'open' && ctx.audio.isRunning) ensureChain();
        renderStatus();
        renderControls();
        if (state === 'refused') {
          ctx.toast(`The band refused the connection: ${detail}.`, 'bad');
          if (detail.includes('sign in')) {
            writeSession(null);
            member = null;
            render();
          }
        }
      },
      onMessage: (m) => onServer(m),
    });

    let welcomed = false;
    function onServer(m: ServerMessage): void {
      switch (m.kind) {
        case 'welcome':
          selfId = m.you;
          ice = m.ice;
          icePolicy = m.icePolicy;
          if (welcomed) {
            // A reconnect, not the first hello. The server has forgotten us:
            // our old peer id, our spot, and any contact we were in. Found on
            // an iPhone, 21 September 2026 — the socket dies when the phone
            // locks, the page came back showing a contact and a frequency the
            // server no longer knew about, and nobody else could see us.
            if (contact !== null) endContact('the connection to the server dropped and came back', false);
            if (spotHz !== null) socket.send({ kind: 'spot', frequencyHz: spotHz, calling, mode });
          }
          welcomed = true;
          break;
        case 'band':
          stations = m.stations;
          for (const id of Array.from(heard.keys())) if (!stations.some((s) => s.id === id)) forget(id);
          retune();
          renderStrip();
          renderStations();
          renderStatus();
          break;
        case 'keying':
          // Our partner's keying arrives over the data channel; the server
          // copy is for everyone else. Never play it twice.
          if (m.peer === partnerId && contact?.open) return;
          hearPacket(m.peer, { seq: m.seq, t: m.t, down: m.down });
          break;
        case 'symbols':
          // As for keying: our partner's chunks come over the channel.
          if (m.peer === partnerId && contact?.open) return;
          hearSymbols(m.peer, { k: 'sym', seq: m.seq, t: m.t, mode: m.mode, text: m.text, ...(m.end ? { end: true as const } : {}) });
          break;
        case 'signal':
          onSignal(m.from, m.payload);
          break;
        case 'gone':
          reportLinks();
          forget(m.peer);
          if (m.peer === partnerId) endContact('the other station left the band', false);
          break;
        case 'moderated':
          if (m.peer === selfId) {
            ctx.toast(m.action === 'muted'
              ? `An administrator (${m.by}) has muted you for 24 hours.`
              : `An administrator (${m.by}) has removed you from the band.`, 'bad');
          }
          break;
        case 'error':
          if (m.code === 'band-full') ctx.toast('Someone is close to that frequency. Tune a little away before calling CQ.', 'warn');
          else if (m.code === 'muted') ctx.toast('You are muted and cannot transmit at the moment.', 'bad');
          else if (m.code === 'rate-limited') ctx.toast('Slow down — the server is dropping messages.', 'warn');
          else if (m.code !== 'not-authorised') ctx.toast(`The server says: ${sentence(m.detail || m.code)}`, 'warn');
          break;
        default:
          break;
      }
    }

    // ---- transmitting ----
    const key = keyInput({
      ctx,
      // Over to over: while the other station in a contact is sending, or
      // has just stopped, our key is held. Outside a contact everyone may
      // call at once, as on a band.
      // r32: and only inside the mode's segment of the band plan.
      gate: () => inSegment() && (contact === null || turn.mayKey(nowMs())),
      onHeld: () => {
        if (!inSegment()) { key.setHeld(true, `Outside the ${MODES[mode].label} part of the band: tune to ${formatFrequency(PLAN.startHz)} to ${formatFrequency(PLAN.endHz)} to send`); return; }
        const wait = Math.ceil(turn.heldForMs(nowMs()) / 1000);
        key.setHeld(true, `Their over — wait${wait > 0 ? ` (${String(wait)} s)` : ''}`);
      },
      onEvent: (event) => {
        myTrace.push(event.t + key.epochMs, event.down);
        lastKeyAt = Math.max(lastKeyAt, event.t + key.epochMs);
        turn.myKey(event.t + key.epochMs);
        const t = event.t + key.epochMs;
        const seq = txSeq++;
        // Same packet by both routes: the band hears it via the server, the
        // partner via the channel, and a receiver getting both keeps one.
        socket.send({ kind: 'key', seq, t, down: event.down });
        contact?.sendKey(seq, t, event.down);
      },
    });

    const cqButton = el('button', { class: 'btn primary', text: 'Call CQ here' });
    const listenButton = el('button', { class: 'btn', text: 'Listen here' });
    const clearSpotButton = el('button', { class: 'btn', text: 'Find a clear spot' });
    const leaveButton = el('button', { class: 'btn danger', text: 'Leave the band' });
    const joinButton = el('button', { class: 'btn primary', text: 'Join the band' });

    async function spot(asCaller: boolean): Promise<void> {
      if (!inSegment()) {
        ctx.toast(asCaller
          ? `${MODES[mode].label} calls belong in ${formatFrequency(PLAN.startHz)} to ${formatFrequency(PLAN.endHz)}. Tune there to call CQ.`
          : `You hear this frequency already. Your spot is shown only inside the ${MODES[mode].label} part, ${formatFrequency(PLAN.startHz)} to ${formatFrequency(PLAN.endHz)}.`, 'warn');
        return;
      }
      if (asCaller && mode === 'cw' ? !(await key.arm()) : !(await ctx.ensureAudio())) return;
      // The band has a noise floor whether or not anyone is keying.
      ensureChain();
      spotHz = dialHz;
      calling = asCaller;
      socket.send({ kind: 'spot', frequencyHz: dialHz, calling: asCaller, mode });
      renderControls();
    }
    cqButton.addEventListener('click', () => void spot(true));
    listenButton.addEventListener('click', () => void spot(false));
    clearSpotButton.addEventListener('click', () => {
      const hz = clearSpot(others(), random, PLAN);
      if (hz === null) ctx.toast('The band is full — no clear spot at all. Try again in a minute.', 'warn');
      else setDial(hz);
    });
    leaveButton.addEventListener('click', () => {
      reportLinks();
      endContact('you left the band');
      socket.close();
      key.disarm();
      spotHz = null;
      calling = false;
      // Off the air: nothing heard, nobody listed, own over finished. The
      // scope keeps its noise and the meter falls back to it.
      for (const id of Array.from(heard.keys())) forget(id);
      stations = [];
      rttyOnAir.clear();
      left = true;
      renderStatus();
      renderStrip();
      renderStations();
      renderControls();
    });
    // Off at the start: not on the band until POWER is pressed.
    let left = !powered;
    joinButton.addEventListener('click', () => {
      left = false;
      welcomed = false;
      socket.connect();
      renderControls();
    });

    const controls = el('div', { class: 'row' });
    function renderControls(): void {
      clear(controls);
      const on = socketState === 'open';
      cqButton.disabled = !on;
      listenButton.disabled = !on;
      clearSpotButton.disabled = !on;
      leaveButton.disabled = socketState === 'closed' || socketState === 'refused';
      cqButton.textContent = calling && spotHz === dialHz ? 'Calling CQ here' : 'Call CQ here';
      if (left && socketState === 'closed') {
        // The way back. Tuning still works while off the air.
        controls.append(joinButton, el('span', { class: 'hint', text: 'You left the band: nobody hears you and you hear nobody. Join to come back.' }));
        return;
      }
      controls.append(clearSpotButton, listenButton, cqButton, leaveButton);
    }

    // ---- the contact ----
    function onSignal(from: string, payload: Signal): void {
      if (contact === null) {
        if (payload.kind !== 'offer') return;
        partnerId = from;
        contact = makeContact(from);
        const who = stations.find((s) => s.id === from)?.callsign ?? 'a station';
        ctx.toast(`${who} is calling you.`, 'good');
        void key.arm().then(() => ensureChain());
      }
      if (from !== partnerId) return;
      contact.receive(payload);
    }

    function makeContact(peerId: string): Contact {
      ensureHeard(peerId);
      turn.reset();
      return new Contact({
        selfId, peerId, ice, icePolicy,
        signal: (payload) => { socket.send({ kind: 'signal', to: peerId, payload }); },
        onPacket: (packet) => hearPacket(peerId, packet),
        onSymbols: (packet) => hearSymbols(peerId, packet),
        onPhase: (state: PeerState, words) => {
          contactWords = words;
          renderStatus();
          renderStations();
          if (state.phase === 'failed') {
            // The transport spike's obligation: name the network, never the operator.
            ctx.toast(`Could not connect: ${state.reason || 'the network refused'}. This is the connection, not your sending.`, 'bad');
          }
          if (state.phase === 'closed' || state.phase === 'failed') {
            // Before the partner is forgotten: this is the receiver's last
            // word on what the contact sounded like.
            reportLinks();
            contact = null;
            partnerId = null;
            contactWords = '';
            renderStatus();
            renderStations();
          }
        },
        onLog: (line) => { if (import.meta.env.DEV) console.debug('[contact]', line); },
      });
    }

    async function startContact(station: Station): Promise<void> {
      if (contact !== null || socketState !== 'open') return;
      if (!(await key.arm())) return;
      ensureChain();
      setDial(station.frequencyHz);
      spotHz = dialHz;
      calling = false;
      socket.send({ kind: 'spot', frequencyHz: dialHz, calling: false });
      partnerId = station.id;
      contact = makeContact(station.id);
      contact.invite();
      renderControls();
      renderStations();
    }

    function endContact(why: string, sendBye = true): void {
      if (contact === null) return;
      reportLinks();
      const c = contact;
      contact = null;
      partnerId = null;
      contactWords = '';
      if (sendBye) c.hangUp();
      ctx.toast(`Contact ended: ${why}.`);
      renderStatus();
      renderStations();
      window.setTimeout(() => void loadLog(), 1500);
    }

    function report(station: Station): void {
      const reason = window.prompt(`Report ${station.callsign} to the administrators. What happened?`);
      if (reason === null || reason.trim() === '') return;
      const transcript = transcriptOf(station.id);
      socket.send({ kind: 'report', about: station.id, reason: reason.trim(), transcript });
      ctx.toast(transcript
        ? 'Report sent, with a transcript of what they sent. An administrator will look at it.'
        : 'Report sent. An administrator will look at it.', 'good');
    }

    function moderate(station: Station, action: 'mute' | 'remove'): void {
      const reason = window.prompt(`${action === 'mute' ? 'Mute' : 'Remove'} ${station.callsign}. Reason (logged):`);
      if (reason === null) return;
      socket.send({ kind: 'moderate', peer: station.id, action, reason: reason.trim() });
    }

    // ---- band conditions ----
    const presetSelect = select<BandPreset>({
      label: 'Band conditions',
      value: readBandPreset(),
      choices: (Object.keys(BAND_PRESETS) as BandPreset[]).map((k) => ({ value: k, label: k })),
      onChange: (v) => { writeBandPreset(v); band = { ...BAND_PRESETS[v] }; chain?.update(band); retune(); renderStrip(); renderStations(); },
    });

    // ---- the log (§7: both sides get the contact; ADIF export) ----
    const logList = el('div', { class: 'log-list' });
    const logNote = el('p', { class: 'hint', text: 'Loading your contacts…' });
    const exportButton = el('button', { class: 'btn', text: 'Export ADIF' });
    const refreshLog = el('button', { class: 'btn', text: 'Refresh' });
    let logged: ContactRecord[] = [];
    const whenText = (iso: string): string => {
      const d = new Date(iso);
      return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    };
    const durationText = (c: ContactRecord): string => {
      if (c.endedAt === null) return 'open';
      const s = Math.max(0, Math.round((new Date(c.endedAt).getTime() - new Date(c.startedAt).getTime()) / 1000));
      return s < 60 ? `${String(s)} s` : `${String(Math.floor(s / 60))} min ${String(s % 60).padStart(2, '0')} s`;
    };
    function renderLog(): void {
      clear(logList);
      const recent = [...logged].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 12);
      const exportable = logged.filter((c) => c.exportable && c.endedAt !== null).length;
      exportButton.disabled = exportable === 0;
      logNote.textContent = logged.length === 0
        ? 'No contacts yet. The first one you work goes in here, and in the other station\u2019s log.'
        : `${String(logged.length)} contact${logged.length === 1 ? '' : 's'}; ${String(exportable)} exportable`
          + (exportable < logged.length ? ' — a contact with a training identifier stays in this log but is not exported, because A0 is not a callsign.' : '.')
          + (recent.length < logged.length ? ` Showing the latest ${String(recent.length)}.` : '');
      for (const c of recent) {
        const other = c.aCallsign === me.callsign ? c.bCallsign : c.aCallsign;
        const oid = describeIdentifier(other);
        // The exchange, as the member wrote it down (§7): RST sent, RST
        // received, a note. Saved when a field is left; RST as sent on CW
        // (5NN) is accepted and shown as digits.
        const rstIn = (label: string, value: string): HTMLInputElement =>
          el('input', { type: 'text', class: 'rst', value, placeholder: label, 'aria-label': `${label} to ${oid.text}`, maxlength: 3, size: 4 });
        const sent = rstIn('RST sent', c.rstSent);
        const rcvd = rstIn('RST rcvd', c.rstRcvd);
        const note = el('input', { type: 'text', class: 'log-note', value: c.note, placeholder: 'note', 'aria-label': `note on the contact with ${oid.text}`, maxlength: 500 });
        const status = el('span', { class: 'hint log-status' });
        const save = async (): Promise<void> => {
          if (sent.value === c.rstSent && rcvd.value === c.rstRcvd && note.value === c.note) return;
          try {
            const r = await api.noteContact(c.id, { rstSent: sent.value, rstRcvd: rcvd.value, note: note.value });
            c.rstSent = r.rstSent; c.rstRcvd = r.rstRcvd; c.note = r.note;
            sent.value = r.rstSent; rcvd.value = r.rstRcvd;
            status.textContent = 'saved';
            status.classList.remove('bad');
          } catch (error) {
            status.textContent = failureText(error, 'Not saved.');
            status.classList.add('bad');
          }
        };
        for (const input of [sent, rcvd, note]) {
          input.addEventListener('blur', () => void save());
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); });
        }
        logList.append(el('div', { class: 'log-row' },
          el('span', { class: 'mono', text: whenText(c.startedAt) }),
          el('b', { class: 'mono', text: oid.text }),
          oid.training ? el('span', { class: 'badge warn', text: 'training' }) : null,
          el('span', { class: 'hint', text: `${formatFrequency(c.frequencyHz)} · ${durationText(c)}` }),
          c.exportable ? null : el('span', { class: 'hint', text: 'not exported' }),
          el('span', { class: 'log-exchange' }, sent, rcvd, note, status),
        ));
      }
    }
    async function loadLog(): Promise<void> {
      try {
        logged = (await api.contacts()).contacts;
      } catch {
        logNote.textContent = 'Could not load your contacts from the server just now.';
        return;
      }
      renderLog();
    }
    refreshLog.addEventListener('click', () => void loadLog());
    exportButton.addEventListener('click', () => {
      const now = new Date();
      const out = adifExport(logged, {
        myCallsign: me.callsign, programId: 'RESONIK CW Trainer',
        programVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev', now,
      });
      downloadText(adifFileName(me.callsign, now), out.text, 'text/plain');
      ctx.toast(`${String(out.exported)} contact${out.exported === 1 ? '' : 's'} exported`
        + (out.withheld > 0 ? `; ${String(out.withheld)} with a training identifier left out` : '') + '.', 'good');
    });

    const signOut = el('button', { class: 'btn', text: 'Sign out' });
    signOut.addEventListener('click', () => void (async () => {
      socket.close();
      try { await api.logout(); } catch { /* the token is going anyway */ }
      writeSession(null);
      writeMemberCallsign(null);
      member = null;
      render();
    })());

    /*
     * RFD A43. Everything about the account used to be here, in a
     * collapsed panel below the log. It is in Settings now, beside the
     * member's local data, and this tab keeps only what putting somebody
     * on the band actually needs.
     */
    /**
     * The MODE keys on the radio (A60, Mohammad 10 Dec 2026): one key per
     * mode, as on a transceiver. Modes this build offers can be pressed;
     * the ones still to come stay on the panel, dimmed, with the version
     * that brings them. Pressing a key moves you to that mode's segment.
     */
    function modeBank(): HTMLElement {
      const ready = onAirModes();
      const keys = MODE_ORDER.map((m) => {
        const live = ready.includes(m);
        const b = el('button', {
          type: 'button',
          class: `mode-key${m === mode ? ' on' : ''}${live ? '' : ' later'}`,
          'aria-pressed': String(m === mode),
          title: live ? MODES[m].label : `${MODES[m].label}: coming in version ${MODES[m].since}`,
        }, el('span', { text: MODE_KEY_LABEL[m] }));
        if (live) {
          b.addEventListener('click', () => { if (m !== mode) { pendingDialHz = dialHz; onAirMode = m; render(); } });
        } else {
          b.disabled = true;
          b.append(el('small', { text: `in ${MODES[m].since.replace(/\.0$/, '')}` }));
        }
        return b;
      });
      return el('div', { class: 'mode-bank', role: 'group', 'aria-label': 'Mode' },
        el('span', { class: 'mode-bank-label', text: 'Mode' }), ...keys);
    }

    /** One line under the radio's heading on where the chosen mode lives. */
    function modeRow(): HTMLElement {
      return el('p', { class: 'hint', text: mode === 'cw'
        ? 'CW is sent with your key below.'
        : `${MODES[mode].label} is sent in its part of the band, ${formatFrequency(PLAN.startHz)} to ${formatFrequency(PLAN.endHz)}. You can tune anywhere; changing mode keeps your frequency.` });
    }

    function showRtty(text: string, who: 'mine' | 'them'): void {
      fp?.decode(text, who);
      const last = rttyPane.lastElementChild;
      if (last instanceof HTMLElement && last.classList.contains(`rx-${who}`)) last.textContent = (last.textContent ?? '') + text;
      else {
        if (rttyPane.textContent && !rttyPane.textContent.endsWith('\n')) rttyPane.append('\n');
        rttyPane.append(el('span', { class: `rx-${who}`, text }));
      }
      rttyPane.scrollTop = rttyPane.scrollHeight;
    }

    /**
     * Your own RTTY, as a transceiver's monitor gives it: you hear your mark
     * and space tones, quietly, and your two-tone trace shows on your own
     * waterfall at your frequency while you send (Mohammad, 10 Dec 2026).
     */
    let selfNextAt = 0;
    let selfNextQuiet = 0;
    function monitorOwn(text: string): void {
      const clean = rtty.modulate(text, { sampleRate: RTTY_RATE, centreHz: RTTY_CENTRE_HZ, idleS: 0.1 });
      const lengthS = clean.length / RTTY_RATE;
      const audioCtx = rttyAudio();
      if (audioCtx !== null) {
        const buffer = audioCtx.createBuffer(1, clean.length, RTTY_RATE);
        buffer.getChannelData(0).set(clean);
        const source = audioCtx.createBufferSource();
        source.buffer = buffer;
        const gain = audioCtx.createGain();
        gain.gain.value = 0.18;
        source.connect(gain);
        gain.connect(ensureChain() ?? audioCtx.destination);
        const startAt = Math.max(audioCtx.currentTime + 0.05, selfNextAt);
        source.start(startAt);
        selfNextAt = startAt + lengthS;
        rttyOnAir.set(SELF_KEY, { from: startAt, to: selfNextAt });
      } else {
        const pageNow = performance.now() / 1000;
        const startAt = Math.max(pageNow + 0.05, selfNextQuiet);
        selfNextQuiet = startAt + lengthS;
        rttyOnAir.set(SELF_KEY, { from: startAt, to: selfNextQuiet, page: true });
      }
    }

    /** RTTY in place of the key: a receive pane and a transmit box, as an RTTY program has. */
    function rttyPanel(): HTMLElement {
      const box = el('textarea', { class: 'digital-tx', rows: 3, 'aria-label': 'Transmit box', spellcheck: 'false' });
      const send = el('button', { class: 'btn primary', text: 'Send' });
      const note = el('span', { class: 'hint' });
      const doSend = (): void => {
        const typed = [...box.value.toUpperCase()];
        if (box.value.trim() === '') { note.textContent = 'Type a message first.'; return; }
        const cannot = [...new Set(typed.filter((c) => c !== '\n' && c !== '\r' && !rttyCanSend(c)))];
        const text = typed.filter((c) => c === '\n' || rttyCanSend(c)).join('').replace(/ {2,}/g, ' ').trimEnd();
        if (!text) { note.textContent = `RTTY cannot send these characters: ${cannot.join(' ')}`; return; }
        if (socketState !== 'open') { note.textContent = 'Not connected to the band yet. Wait until Band shows “on the band”, then press Send again.'; return; }
        if (!inSegment()) { note.textContent = `RTTY is sent in ${formatFrequency(PLAN.startHz)} to ${formatFrequency(PLAN.endHz)}. Tune there to send.`; return; }
        // Sending puts you on the air where your dial is, as keying a radio
        // does: no need to press Call CQ or Listen first (Mohammad, 10 Dec 2026).
        if (spotHz !== dialHz) {
          spotHz = dialHz;
          socket.send({ kind: 'spot', frequencyHz: dialHz, calling, mode });
          renderControls();
          void ctx.ensureAudio().then((ok) => { if (ok) ensureChain(); });
        }
        const packets = packetiseText(`${text}\n`, 'rtty', nowMs(), RTTY_CHAR_MS, txSeq, true);
        txSeq += packets.length;
        for (const p of packets) {
          socket.send({ kind: 'sym', seq: p.seq, t: p.t, mode: 'rtty', text: p.text, ...(p.end ? { end: true as const } : {}) });
          contact?.sendDigital(p);
        }
        monitorOwn(text);
        showRtty(`${text}\n`, 'mine');
        box.value = '';
        note.textContent = cannot.length ? `Sent on ${formatFrequency(dialHz)}. Left out, because RTTY has no such characters: ${cannot.join(' ')}` : `Sent on ${formatFrequency(dialHz)}.`;
      };
      send.addEventListener('click', doSend);
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doSend(); } });
      return el('section', { class: 'panel' },
        el('h2', { text: 'RTTY' }),
        el('p', { class: 'hint', text: 'What you send goes to everyone on the band. Each receiver builds the RTTY signal itself and decodes it as its own radio would: tune exactly onto a station to copy it.' }),
        fp ? el('p', { class: 'hint', text: 'Decoder speed and shift are on the radio: tap the Bd and Hz readings in its display to step through them.' }) : el('div', { class: 'row' },
          select({ label: 'Speed', value: String(decoderBaud), choices: DECODER_BAUDS.map((b) => ({ value: String(b), label: `${String(b)} Bd` })),
            onChange: (v) => { decoderBaud = Number(v); rttyDemods.clear(); } }),
          select({ label: 'Shift', value: String(decoderShift), choices: DECODER_SHIFTS.map((h) => ({ value: String(h), label: `${String(h)} Hz` })),
            onChange: (v) => { decoderShift = Number(v); rttyDemods.clear(); } })),
        el('p', { class: 'hint', text: `Members send at 45.45 Bd with 170 Hz shift. ${WX_CALL}, the practice weather broadcast, sends without a break on ${formatFrequency(WX_ON_AIR_HZ)} at ${String(WX_BAUD)} Bd with ${String(WX_SHIFT_HZ)} Hz shift: tune to it and the decoder switches to match, so the reports print. Set it back to read members.` }),
        fp ? el('p', { class: 'hint', text: 'What you copy prints on the radio\'s display above, as on a real transceiver. Your own text shows in italics.' }) : rttyPane,
        soundHint,
        fp ? '' : el('p', { class: 'hint rx-legend' },
          el('span', { class: 'rx-key-them', text: 'Amber' }), ': received from other stations. ',
          el('span', { class: 'rx-key-mine', text: 'Grey' }), ': what you sent.'),
        box,
        el('div', { class: 'row' }, send, note));
    }

    const accountPanelNode = el('section', { class: 'panel' },
      el('h2', { text: 'Signed in' }),
      el('p', { class: 'hint' },
        el('span', { text: `${me.name} · ${idInfo.training ? `training identifier ${idInfo.text}` : idInfo.text}` }),
        el('span', { text: me.verified || idInfo.training ? '' : ', not yet confirmed' })),
      emailNotice(ctx, me),
      el('p', { class: 'hint', text:
        'Your profile, password, certificates, training records and the button that closes your '
        + 'account are all on the Settings tab.' }),
    );

    {
      fp = buildFaceplate(skin, {
        tune: (hz) => { setDial(dialHz + hz); },
        next: (dir) => { (dir < 0 ? scanDown : scanUp).click(); },
        mode: (m) => { if (m !== mode) { pendingDialHz = dialHz; onAirMode = m; render(); } },
        find: () => { clearSpotButton.click(); },
        listen: () => { listenButton.click(); },
        cq: () => { cqButton.click(); },
        // POWER is a real power switch (Mohammad, 11 Dec 2026): off takes you off the band, silences the
        // band noise and darkens the radio; on lights it and joins the band again.
        power: () => {
          if (powered) { powered = false; radioOn = false; if (!left) leaveButton.click(); stopChain(); }
          else {
            powered = true; radioOn = true;
            // The press is a user gesture, so the sound can start with it: no second step needed.
            void ctx.ensureAudio().then((ok) => { if (ok && powered && socketState === 'open') ensureChain(); });
            if (left) joinButton.click();
          }
          syncFace();
        },
        leave: () => { (left ? joinButton : leaveButton).click(); },
        // RTTY decoder settings live on the radio (Mohammad, 11 Dec 2026): each tap steps to the next value.
        rtty: (what) => {
          if (what === 'baud') decoderBaud = DECODER_BAUDS[(DECODER_BAUDS.indexOf(decoderBaud) + 1) % DECODER_BAUDS.length] ?? decoderBaud;
          else decoderShift = DECODER_SHIFTS[(DECODER_SHIFTS.indexOf(decoderShift) + 1) % DECODER_SHIFTS.length] ?? decoderShift;
          rttyDemods.clear();
          renderStrip();
          syncFace();
        },
        // r26 (Mohammad): NOISE is a 4-position switch, one position per band-condition preset.
        noise: (index) => {
          const node = presetSelect.querySelector('select');
          if (!node || index < 0 || index >= node.options.length || index === node.selectedIndex) return;
          node.selectedIndex = index;
          node.dispatchEvent(new Event('change'));
        },
        // r26: AF GAIN is a volume pot with an audio (log) taper over 40 dB; fully left is silence.
        volume: (position) => {
          const v = afVolume(position);
          ctx.settings.audio.volume = v;
          ctx.audio.update({ volume: v });
          void ctx.saveSettings();
        },
      });
      if (fp.slot) fp.slot.append(scope);
    }
    /** The radio's display and keys, from the band's state (a few times a second). */
    function syncFace(): void {
      matchWxDecoder();
      if (!fp) return;
      const ready = onAirModes();
      const tx = spotHz !== null && transmitting();
      fp.set({
        freqHz: dialHz,
        mode,
        modes: MODE_ORDER.map((m) => ({ id: m, label: MODE_KEY_LABEL[m], live: ready.includes(m), since: MODES[m].since })),
        baud: decoderBaud,
        shift: decoderShift,
        rate: mode === 'rtty' ? `${String(decoderBaud)} Bd · ${String(decoderShift)} Hz` : `FIL ${String(band.filterHz)} Hz`,
        call: idInfo.text,
        bandText: left ? 'left the band' : socketState === 'open' ? `on the band${socket.rttMs > 0 ? ` · ${String(socket.rttMs)} ms` : ''}` : (socketDetail || socketState),
        plateCall: idInfo.text,
        plateNote: idInfo.training ? 'training' : me.verified ? '' : 'unconfirmed',
        onAir: stations.length,
        left,
        canAct: socketState === 'open' && powered,
        powered,
        calling: calling && spotHz === dialHz,
        tx,
        lockFlash: !tx && performance.now() < txLockUntil,
        segment: [VIEW_CORE.startHz, VIEW_CORE.endHz],
        bandName: '40 m',
        noise: presetSelect.querySelector('select')?.value ?? '',
        afPos: afPosition(ctx.settings.audio.volume),
        noiseIndex: presetSelect.querySelector('select')?.selectedIndex ?? 0,
      });
    }

    const noticeLine = el('div', { class: 'rf-notices', 'aria-live': 'polite' });
    if (fp) ctx.toastHost = noticeLine;
    const radioSection = fp
      ? el('section', { class: 'panel' },
        el('h2', { text: 'On the air' }),
        fp.node,
        el('p', { class: 'rf-version', text: `CW · Digital · version ${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'}` }),
        // r35 (Mohammad): messages, the contact line and the mode note sit under the radio, in a reserved
        // place, so nothing above the radio comes and goes and the radio never moves while you work.
        noticeLine,
        statusRow,
        modeRow(),
        el('p', { class: 'hint', text: 'Drag the main dial round, use the wheel over it, or the step keys. Drag across the waterfall to jump. AF GAIN is the volume and NOISE the band conditions: turn them with a drag or the wheel. METER, 2D / 3D and LAMP are switches. The radio is chosen in Settings.' }),
        el('div', { class: 'rf-classic-controls', hidden: true }, controls))
      : null;
    if (fp) syncFace();

    wrap.append(
      radioSection ?? el('section', { class: 'panel' },
        el('h2', { text: 'On the air' }),
        modeRow(),
        statusRow,
        scope,
        el('div', { class: 'band-legend' },
          el('span', { class: 'l-audible', text: 'audible from your dial' }),
          el('span', { class: 'l-cq', text: 'calling CQ' }),
          el('span', { class: 'l-tx', text: 'keying' }),
          el('span', { class: 'l-me', text: 'you' }),
          el('span', { class: 'l-pass', text: 'your passband' })),
        el('div', { class: 'vfo' },
          el('div', { class: 'vfo-main' },
            modeBank(),
            el('div', { class: 'dial-row' }, scanDown, downSteps, readout, upSteps, scanUp),
            range,
            meter,
            txLock),
          knob.node),
        el('p', { class: 'hint' },
          'Drag across the band, use the slider, the wheel, or the arrow keys on the readout (Shift for 100 Hz, '
          + 'Page keys for 1 kHz). A station sounds at your sidetone pitch when you are on it, higher when your dial '
          + 'is low. You can miss one — that is the point.'),
        controls,
      ),
      el('section', { class: 'panel' },
        el('h2', { text: 'Heard' }),
        el('p', { class: 'hint', text: 'Strongest first, from where your dial is. Stations you cannot hear are not listed.' }),
        stationList,
        // r35 (Mohammad): on the drawn radios the NOISE switch shows and sets band conditions, and Settings
        // has them too; this list stays for the plain layout only.
        fp ? '' : presetSelect,
      ),
      mode === 'rtty' ? rttyPanel() : el('section', { class: 'panel' },
        el('h2', { text: 'Your key' }),
        el('div', { class: 'row' }, key.lamp, turnLamp,
          el('span', { class: 'hint', text: 'Armed by Call CQ or Answer. Everyone on the band hears what you send; your contact hears it over the direct channel. In a contact your key is held while the other station is sending — contacts are over to over.' })),
        key.pad,
      ),
      el('section', { class: 'panel' },
        el('h2', { text: 'Your log' }),
        logNote,
        logList,
        el('div', { class: 'row' }, exportButton, refreshLog, el('span', { class: 'hint', style: 'margin:0',
          text: 'ADIF is the file every logging program imports. Each record says it was a practice contact, not an on-air QSO.' })),
      ),
      accountPanelNode,
      el('div', { class: 'row end' }, signOut),
    );
    void loadLog();

    renderStatus();
    renderStrip();
    renderStations();
    renderControls();
    panelReady = true;
    if (powered) socket.connect();

    return Object.assign(wrap, {
      dispose: () => {
        if (frameHandle !== null) window.cancelAnimationFrame(frameHandle);
        seen.disconnect();
        document.removeEventListener('visibilitychange', onVisible);
        window.clearInterval(reportTimer);
        window.clearInterval(turnTimer);
        window.clearInterval(wxTimer);
        window.clearInterval(crowdTimer);
        dropCrowdVoices();
        reportLinks();
        endContact('you left the tab');
        socket.close();
        key.dispose();
        for (const id of Array.from(heard.keys())) forget(id);
        stopChain();
      },
    });
  }

  // ------------------------------------------------------------------
  /**
   * RFD A57: a member whose address is not confirmed sees this instead of
   * the band. The server refuses them anyway, but drawing the band under a
   * refusal looked like being on the air, and the reminder ended up at the
   * foot of the page. No connection is attempted from here.
   */
  function unconfirmedPanel(me: MemberInfo): HTMLElement {
    const idInfo = describeIdentifier(me.callsign);
    const recheck = el('button', { class: 'btn primary', text: 'I have confirmed — check again' });
    const signOut = el('button', { class: 'btn', text: 'Sign out' });
    recheck.addEventListener('click', () => void (async () => {
      recheck.disabled = true;
      await whoAmI();
      render();
      if (member !== null && member.emailConfirmed === false) {
        ctx.toast('Not confirmed yet. Open the link in the email first, then check again.', 'warn');
      }
    })());
    signOut.addEventListener('click', () => void (async () => {
      try { await api.logout(); } catch { /* the token is going anyway */ }
      writeSession(null);
      writeMemberCallsign(null);
      member = null;
      render();
    })());
    return el('section', { class: 'panel' },
      el('h2', { text: 'Not on the air yet' }),
      el('p', { class: 'hint', text:
        `${me.name} · ${idInfo.training ? `training identifier ${idInfo.text}` : idInfo.text}. `
        + 'The band opens to you once you have confirmed your email address. Every other tab works meanwhile.' }),
      emailNotice(ctx, me),
      el('div', { class: 'row' }, recheck, signOut),
    );
  }

  let currentDispose: (() => void) | null = null;
  /** The mode chosen on On air; kept while the tab is open. */
  let onAirMode: ModeId = 'cw';
  /** r29: where the dial goes when a mode change comes from a press on a station of that mode. */
  let pendingDialHz: number | null = null;
  /** The radio's POWER state; off whenever the tab opens, kept across mode changes. */
  let radioOn = false;
  function render(): void {
    if (disposed) return;
    currentDispose?.();
    currentDispose = null;
    clear(node);
    ctx.setMember(member);
    if (member === null) {
      node.append(unreachable ? unreachablePanel() : accountPanel());
      return;
    }
    if (member.emailConfirmed === false) {
      node.append(unconfirmedPanel(member));
      return;
    }
    const panel = bandPanel(member, onAirModes().includes(onAirMode) ? onAirMode : 'cw');
    currentDispose = panel.dispose;
    node.append(panel);
  }

  node.append(el('section', { class: 'panel' }, el('p', { class: 'hint', text: 'Checking your session…' })));
  void whoAmI().then(render);

  return {
    node,
    dispose: () => {
      disposed = true;
      currentDispose?.();
    },
  };
}
