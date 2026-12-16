/**
 * The site's own pages are the trainer's front door (0.16.3).
 *
 * Until 0.16.2 the application carried its own welcome page (the landing
 * view, RFD A38). From 0.16.3 the welcome is the site at cw.mikroutik.com,
 * in English (/), Persian (/fa/) and Arabic (/ar/), and the trainer lives at
 * /app/. Each of those pages notes its language in this browser, so the
 * trainer's way back — the logo, and the link on the Help tab — returns a
 * visitor to the page in the language they came from.
 *
 * The address is relative ("../" from /app/), so a copy of the site served
 * from anywhere else still finds its own pages.
 */

export const SITE_HOMES = { en: '../', fa: '../fa/', ar: '../ar/' } as const;
export type SiteLang = keyof typeof SITE_HOMES;

/** Written by the site's pages on every visit; read here. */
export const SITE_LANG_KEY = 'cw.siteLang';

export function siteLang(stored: string | null = readStored()): SiteLang {
  return stored === 'fa' || stored === 'ar' || stored === 'en' ? stored : 'en';
}

export function siteHome(stored: string | null = readStored()): string {
  return SITE_HOMES[siteLang(stored)];
}

function readStored(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(SITE_LANG_KEY);
  } catch {
    return null; // storage unavailable: English
  }
}

/** The language's name, in English, for the trainer's own (English) text. */
export const LANG_NAMES: Readonly<Record<SiteLang, string>> = { en: 'English', fa: 'Persian', ar: 'Arabic' };

/**
 * The web manual and the A4 PDF of the visitor's language only (0.16.3).
 * Each language is a site of its own, so the trainer names one manual, not three.
 */
export function manualFor(lang: SiteLang = siteLang()): { web: string; pdf: string } {
  return { web: `./manual/${lang}/`, pdf: `../manual/CW-Trainer-User-Manual-${lang.toUpperCase()}.pdf` };
}

/** A page on mikroutik.com or resonik.mikroutik.com in the visitor's language: "" for English, "fa/", "ar/". */
export function langPath(base: string, lang: SiteLang = siteLang()): string {
  return lang === 'en' ? base : `${base}${lang}/`;
}

/**
 * The ?start=<tab> that the site's buttons add (0.16.3), and the address
 * without it. The query is removed at once, so a copied address stays clean;
 * every other part of the query and the hash are kept.
 */
export function takeStart(search: string, pathname: string, hash: string): { start: string | null; clean: string | null } {
  const params = new URLSearchParams(search);
  const start = params.get('start');
  if (start === null) return { start: null, clean: null };
  params.delete('start');
  const rest = params.toString();
  return { start, clean: pathname + (rest === '' ? '' : `?${rest}`) + hash };
}

/**
 * What the trainer does when it opens (0.16.3: one front door).
 *
 * In order: a scanned certificate, a password reset and an e-mail
 * confirmation are errands and always win. Then ?start=<tab> from the site's
 * buttons opens that tab. A browser that has never been here (decided by
 * shouldShowLanding) is sent to the site's welcome page, unless it is an
 * installed app, which has no address bar to come back with. Everything
 * else opens the tab in the hash, or Receive.
 */
export type EntryAction =
  | { kind: 'certificate' }
  | { kind: 'reset' }
  | { kind: 'confirm' }
  | { kind: 'tab'; tab: string }
  | { kind: 'site' };

export function entryAction(o: {
  certificate: boolean;
  hash: string;
  confirm: boolean;
  start: string | null;
  isNew: boolean;
  installed: boolean;
  visible: (tab: string) => boolean;
}): EntryAction {
  if (o.certificate) return { kind: 'certificate' };
  if (o.hash.startsWith('#reset=')) return { kind: 'reset' };
  if (o.confirm) return { kind: 'confirm' };
  if (o.start !== null && o.visible(o.start)) return { kind: 'tab', tab: o.start };
  if (o.isNew && !o.installed) return { kind: 'site' };
  const fromHash = o.hash.replace('#', '');
  return { kind: 'tab', tab: o.visible(fromHash) ? fromHash : 'receive' };
}
