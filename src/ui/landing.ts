/**
 * Who is new here (RFD A38, 0.16.3).
 *
 * Until 0.16.2 this file also drew the application's own welcome page. From
 * 0.16.3 the welcome is the site's own page at cw.mikroutik.com (/, /fa/,
 * /ar/), and a browser this function calls new is sent there (see main.ts
 * and site-home.ts). The decision itself is unchanged, and so are its tests.
 */

/**
 * Whether a browser is new enough here to be shown the view.
 *
 * Decided from what is stored in any case rather than from a flag of its
 * own, as A38 asks: one drill is enough to have a history, and a history is
 * what makes somebody not a first-time visitor. A member signed in on a
 * fresh machine is also not a first-time visitor, which is why the caller
 * passes `signedIn`.
 */
export function shouldShowLanding(
  counts: { sessions: number; attempts: number },
  signedIn: boolean,
  hash = '',
): boolean {
  if (signedIn) return false;
  if (counts.sessions !== 0 || counts.attempts !== 0) return false;
  /*
   * A hash naming a tab is NOT a reason to skip the welcome page for a
   * browser that has never been here.
   *
   * The application writes the current tab into the address bar on every
   * switch, so the address anybody copies and shares is
   * cw.mikroutik.com/#receive rather than the bare domain. Honouring that
   * as "take me straight to Receive" meant the one visitor the page exists
   * for — somebody following a shared link, who has never seen the
   * application — was the one visitor who never saw it. Found by Mohammad
   * testing in a private window on 16 October 2026.
   *
   * A hash that carries real intent still wins: a password reset and a
   * scanned certificate are errands, and interrupting either with a
   * welcome page would be worse than useless. They are handled before this
   * is reached; the guard below is belt and braces, since both are
   * decided by prefix elsewhere and a new one could be added without
   * anybody thinking of this function.
   */
  const errand = hash.startsWith('#reset=') || hash.startsWith('#certificate=') || hash.startsWith('#confirm-email=');
  return !errand;
}
