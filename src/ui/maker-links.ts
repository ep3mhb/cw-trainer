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

const CARDS: ReadonlyArray<readonly [href: string, name: string, meta: string]> = [
  ['https://resonik.mikroutik.com/', 'ATS Mini firmware', 'Decodes CW'],
  ['https://www.mikroutik.com/caspian-4/', 'Caspian 4', 'Build an HF rig'],
  ['https://www.mikroutik.com/', 'All guides', 'EN · FA · AR'],
];

/** The caption and the row of three cards, in the welcome page's style. */
export function makerCards(): HTMLElement[] {
  return [
    el('p', { class: 'landing-cap', text: 'More from the same maker · mikroutik.com' }),
    el('div', { class: 'landing-manuals maker-links' },
      ...CARDS.map(([href, name, meta]) =>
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
    a('https://resonik.mikroutik.com/', 'ATS Mini firmware'), ' · ',
    a('https://www.mikroutik.com/caspian-4/', 'Caspian 4 build guide'), ' · ',
    a('https://www.mikroutik.com/websdr/', 'Learn Web SDR'), ' · ',
    a('https://www.mikroutik.com/', 'all guides at mikroutik.com'));
}
