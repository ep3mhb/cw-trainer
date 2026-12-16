/*
 * "More from the same maker" (0.16.2, 14 December 2026, RFD A61).
 *
 * Plain links to the other RESONIK work on mikroutik.com: the ATS Mini
 * firmware, the Caspian 4 build guide and the guides. The same three cards
 * are on the welcome page and under Help > About, and the app footer carries
 * the same places as one line; change them together. Links only: nothing is
 * loaded from those sites, so the privacy promise is unchanged. Mohammad
 * picked this from the mockups of 14 December; the line after a session was
 * left out because it would break the flow of practice.
 */
import { el } from './dom';
import { langPath, siteHome, siteLang } from './site-home';

// 0.16.3: each address is the page in the visitor's language (see site-home.ts).
const cards = (): ReadonlyArray<readonly [href: string, name: string, meta: string]> => [
  [langPath('https://resonik.mikroutik.com/'), 'ATS Mini firmware', 'Decodes CW'],
  [langPath('https://www.mikroutik.com/caspian-4/'), 'Caspian 4', 'Build an HF rig'],
  [langPath('https://www.mikroutik.com/'), 'All guides', 'mikroutik.com'],
];

/** The caption and the row of three cards, in the welcome page's style. */
export function makerCards(): HTMLElement[] {
  return [
    el('p', { class: 'landing-cap', text: 'More from the same maker · mikroutik.com' }),
    el('div', { class: 'landing-manuals maker-links' },
      ...cards().map(([href, name, meta]) =>
        el('a', { class: 'landing-manual', href, target: '_blank', rel: 'noopener' },
          el('span', { class: 'name', text: name }),
          el('span', { class: 'meta', text: meta })))),
  ];
}

/** One line for the app footer. */
export function makerLine(): HTMLElement {
  const a = (href: string, text: string): HTMLElement =>
    el('a', { href, target: '_blank', rel: 'noopener', text });
  return el('p', { class: 'maker-line' }, 'More from the same maker: ',
    a(langPath('https://resonik.mikroutik.com/'), 'ATS Mini firmware'), ' · ',
    a(langPath('https://www.mikroutik.com/caspian-4/'), 'Caspian 4 build guide'), ' · ',
    a(langPath('https://www.mikroutik.com/websdr/'), 'Learn Web SDR'), ' · ',
    a(langPath('https://www.mikroutik.com/'), 'all guides at mikroutik.com'));
}

/**
 * The site's standard footer, as at the foot of cw.mikroutik.com/ (0.16.3): the signature, the maker's
 * line, and the links of the visitor's language. The trainer's own words stay English; the YouTube
 * link shows to visitors from the English site only, as the videos are in English.
 */
export function siteFooter(): HTMLElement {
  const a = (href: string, text: string, attrs: Record<string, string> = {}): HTMLElement =>
    el('a', { href, text, ...attrs });
  const links: Array<HTMLElement | string> = [
    a(langPath('https://www.mikroutik.com/'), 'mikroutik.com'), ' · ',
    a(siteHome(), 'Home page'), ' · ',
    a('https://github.com/ep3mhb/cw-trainer', 'GitHub', { rel: 'noopener' }),
  ];
  if (siteLang() === 'en') links.push(' · ', a('https://www.youtube.com/channel/UCoN1lx99kAzv9XInFAe05xQ', 'YouTube', { target: '_blank', rel: 'noopener' }));
  links.push(' · ', a('https://www.mikroutik.com/privacy.html', 'Privacy notice'));
  const sig = el('p', { class: 'sig' }, '73 de ', el('span', { class: 'lc', text: 'ex' }), ' EP2MHB');
  return el('footer', { class: 'site-foot' },
    el('div', { class: 'wrap' },
      el('div', {},
        sig,
        el('p', { text: 'RESONIK CW Trainer · made by Mohammad Bahrololoum · not affiliated with MikroTik®.' }),
        el('p', {}, ...links)),
      el('span', { class: 'fname', text: 'cw.mikroutik.com' })));
}
