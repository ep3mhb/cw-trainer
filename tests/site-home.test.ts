import { describe, expect, it } from 'vitest';
import { SITE_HOMES, siteHome, siteLang } from '../src/ui/site-home';

/*
 * 0.16.3: the trainer at /app/ sends a new browser to the site's welcome page,
 * and its logo and Help link go back there, in the language last used on the site.
 */
describe('the way back to the site', () => {
  it('goes to the page of the language the site noted', () => {
    expect(siteHome('fa')).toBe('../fa/');
    expect(siteHome('ar')).toBe('../ar/');
    expect(siteHome('en')).toBe('../');
  });
  it('falls back to English for nothing stored or anything unexpected', () => {
    expect(siteLang(null)).toBe('en');
    expect(siteLang('de')).toBe('en');
    expect(siteHome('javascript:alert(1)')).toBe('../');
  });
  it('uses addresses relative to /app/, never another host', () => {
    for (const href of Object.values(SITE_HOMES)) expect(href.startsWith('../')).toBe(true);
  });
});

describe('one language at a time', () => {
  it('names only the visitor’s manual', async () => {
    const { manualFor } = await import('../src/ui/site-home');
    expect(manualFor('fa')).toEqual({ web: './manual/fa/', pdf: '../manual/CW-Trainer-User-Manual-FA.pdf' });
    expect(manualFor('en').pdf).toBe('../manual/CW-Trainer-User-Manual-EN.pdf');
  });
  it('sends other pages of mikroutik.com to the same language', async () => {
    const { langPath } = await import('../src/ui/site-home');
    expect(langPath('https://www.mikroutik.com/caspian-4/', 'ar')).toBe('https://www.mikroutik.com/caspian-4/ar/');
    expect(langPath('https://resonik.mikroutik.com/', 'en')).toBe('https://resonik.mikroutik.com/');
  });
});

describe('?start=<tab> from the site’s buttons', async () => {
  const { takeStart } = await import('../src/ui/site-home');
  it('reads the tab and gives the address without it', () => {
    expect(takeStart('?start=receive', '/app/', '')).toEqual({ start: 'receive', clean: '/app/' });
  });
  it('keeps the hash and any other part of the query', () => {
    expect(takeStart('?x=1&start=air', '/app/', '#air')).toEqual({ start: 'air', clean: '/app/?x=1#air' });
  });
  it('changes nothing when there is no start', () => {
    expect(takeStart('', '/app/', '#send')).toEqual({ start: null, clean: null });
    expect(takeStart('?x=1', '/app/', '')).toEqual({ start: null, clean: null });
  });
});

describe('one front door: what the trainer does when it opens', async () => {
  const { entryAction } = await import('../src/ui/site-home');
  const tabs = new Set(['receive', 'send', 'qso', 'air', 'digital', 'progress', 'settings', 'help']);
  const base = {
    certificate: false, hash: '', confirm: false, start: null as string | null,
    isNew: false, installed: false, visible: (t: string) => tabs.has(t),
  };
  it('sends a browser that has never been here to the site’s page', () => {
    expect(entryAction({ ...base, isNew: true })).toEqual({ kind: 'site' });
    expect(entryAction({ ...base, isNew: true, hash: '#receive' })).toEqual({ kind: 'site' });
  });
  it('never sends an installed app away', () => {
    expect(entryAction({ ...base, isNew: true, installed: true })).toEqual({ kind: 'tab', tab: 'receive' });
  });
  it('opens the tab named by ?start=, even for a new browser, so it cannot loop', () => {
    expect(entryAction({ ...base, isNew: true, start: 'receive' })).toEqual({ kind: 'tab', tab: 'receive' });
    expect(entryAction({ ...base, start: 'air', hash: '#send' })).toEqual({ kind: 'tab', tab: 'air' });
  });
  it('ignores a ?start= that names no tab the visitor can see', () => {
    expect(entryAction({ ...base, start: 'admin', hash: '#send' })).toEqual({ kind: 'tab', tab: 'send' });
    expect(entryAction({ ...base, start: 'nonsense' })).toEqual({ kind: 'tab', tab: 'receive' });
  });
  it('lets errands win over everything', () => {
    expect(entryAction({ ...base, isNew: true, certificate: true, start: 'send' })).toEqual({ kind: 'certificate' });
    expect(entryAction({ ...base, isNew: true, hash: '#reset=abc', start: 'send' })).toEqual({ kind: 'reset' });
    expect(entryAction({ ...base, isNew: true, confirm: true, start: 'send' })).toEqual({ kind: 'confirm' });
  });
  it('opens the tab in the hash for a returning visitor, or Receive', () => {
    expect(entryAction({ ...base, hash: '#progress' })).toEqual({ kind: 'tab', tab: 'progress' });
    expect(entryAction({ ...base, hash: '#admin' })).toEqual({ kind: 'tab', tab: 'receive' });
    expect(entryAction({ ...base })).toEqual({ kind: 'tab', tab: 'receive' });
  });
});
