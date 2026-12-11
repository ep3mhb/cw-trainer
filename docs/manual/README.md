# The user manual

Three PDFs and a web edition, one source: English, Persian and Arabic. The three `content-<lang>.mjs` files hold the text as
plain data (chapters → sections → blocks); `build.mjs` renders them to HTML
with the panel's own colours, lets Chromium paginate, reads the result back
once to learn which page each heading landed on, and renders again with those
numbers in the contents list. The Morse chart, the Q-code, abbreviation and
prosign tables and the glossary are imported from the application's own data
(`src/data/reference.ts`, `src/core/morse.ts`), so they cannot drift from what
the app sends. The Persian and Arabic files each carry their own translations of those tables.
Arabic is set in Noto Sans Arabic rather than Vazirmatn: Vazirmatn draws Arabic
correctly but with Persian letterforms, which an Arabic reader notices. Arabic
uses Western numerals (0–9), as Gulf technical writing does and because the
figures sit beside Latin values like WPM and 599.

The built PDFs ship with the client at `public/manual/` and are linked from the
Help tab's About panel. They are not precached by the service worker (about
8 MB together); the fetch handler caches them on first open.

## Rebuilding

Needs Node 22 (for `--experimental-strip-types`), Playwright's Chromium and
`pdftotext`/`pdfinfo` (poppler).

```sh
cd docs/manual
npm install            # fonts, pinned in this folder's package.json

# 1. Screenshots — against the local stack (server on :8080, preview on :4173,
#    ADMIN_CALLSIGN=T3ST; see docs/TESTING.md). Writes docs/manual/shots/.
#    The server also needs APP_ORIGIN=http://localhost:4173 and
#    PUBLIC_ORIGIN=http://localhost:8080 (CORS), and since 0.11 the T3ST
#    account must have email_confirmed = true in the database before it can
#    join the band and see ADMIN (10 December 2026).
PW_EXECUTABLE=<chromium> node --experimental-strip-types screenshots.mjs
PW_EXECUTABLE=<chromium> node screenshot-log.mjs <email of a member with a logged contact>
PW_EXECUTABLE=<chromium> node exam-offer-shot.mjs      # figure 5
#    Then the crops and the JPEG conversion (needs Pillow):
python3 crops.py

# 2. PDFs
PW_EXECUTABLE=<chromium> node --experimental-strip-types build.mjs en fa ar
cp out/CW-Trainer-User-Manual-EN-*.pdf ../../public/manual/CW-Trainer-User-Manual-EN.pdf
cp out/CW-Trainer-User-Manual-FA-*.pdf ../../public/manual/CW-Trainer-User-Manual-FA.pdf
cp out/CW-Trainer-User-Manual-AR-*.pdf ../../public/manual/CW-Trainer-User-Manual-AR.pdf
```

### The web edition (0.15.5, RFD A59)

`build-html.mjs` renders the same three content files as one HTML page per
chapter, plus a contents page, into `public/manual/en|fa|ar/`, with the
figures in `public/manual/img/`, the fonts in `public/manual/fonts/` and one
stylesheet, `public/manual/manual.css`. It mirrors `build.mjs` block for
block and throws on a block type it does not know.

```sh
node --experimental-strip-types build-html.mjs en fa ar
```

It writes the list of page addresses to `out/sitemap-urls.txt`; they go in
`hosting/www-cw/sitemap.xml`. The service worker leaves `/manual/` out of the
precache and out of its "the page" rule — a chapter treated as the page was
stored as the application's own `index.html` and served as the application
offline (shown by `tests/e2e/manual-offline.mjs`, which fails without the
rule).

### Figures when the local stack is not to hand

The figures are the PDF's own: for 0.15.5 they were taken back out of the
0.14.3 PDFs with `pdfimages -j` (26 figures plus the cover picture, in
document order) into `shots-jpg/`, named after the `src` of each `fig` block,
and both editions were built from those. Retake them with the steps above
when the screens they show change.

Bump `VERSION` in both content files when the application version changes;
it is printed on the cover and in the footer. Playwright comes from the
application's own devDependencies, one level up.

The figures are not in the repository (`.gitignore`), so there is no way to
change the text and keep the old pictures: any rebuild retakes all of them,
and that needs the local stack running.

**Figure 6, the certificate**, is taken by sitting the final exam through the
API and decoding the server's own timing stream back into characters — the
same round trip `server/tests/exam.test.ts` uses to prove the stream is
honest. It is the only way a script can sit that exam, because the characters
are never sent to the browser by design. This is why `screenshots.mjs` now
needs `--experimental-strip-types`: it imports `src/core/decoder.ts`. If the
capture fails it says so and sets a non-zero exit code, rather than leaving a
hole to be found in the finished PDF.

**Figure 5, the exam offer**, is taken by `exam-offer-shot.mjs`, run after
`screenshots.mjs` and before `crops.py`. The panel appears only after a
session that genuinely meets the rule, and nothing in the page exposes what
is being sent (`currentAnswer` is a closure variable, deliberately). So the
drill is made *reproducible* rather than readable: `systemRandom()` seeds
mulberry32 from `Math.random()`, so pinning `Math.random` in the page makes
every session generate the identical drill. One throwaway session reads the
text off the marked-copy line, then a second real session is answered
correctly and earns the offer. What is photographed is a true qualifying
session at 100%.

### The local stack needs two things it does not need in production

Both were found the hard way on 11 October 2026, and both make the contact
figures (8, 12, 13, 14, 15, 16, 17) impossible without them:

- **`ICE_POLICY=all` on the signalling server.** The default is `relay`, and a
  local stack has no TURN server in front of it, so the contact sits on
  "connecting" for ever.
- **`--disable-features=WebRtcHideLocalIpsWithMdns`** in the browser launch
  (already in `screenshots.mjs`). Chrome replaces host ICE candidates with
  mDNS `.local` names, which nothing resolves when both browsers are on one
  machine with no mDNS responder.

A full local stack for the figures therefore starts as:

```sh
DATABASE_URL=... TURN_SECRET=x TURN_URI=turn:127.0.0.1:3478 \
  ADMIN_CALLSIGN=T3ST ICE_POLICY=all node server/dist/server.js
```

## Dry-running the build without the stack

The figures need the local stack, but the *layout* does not. Drop grey
placeholder JPEGs named after every `src` into `shots-jpg/` and `build.mjs`
runs as normal: pagination, the contents list, figure numbering and the
cross-references are all exercised. It catches a mis-numbered figure or a
broken chapter reference without a database anywhere near it.

The marker spans (`mrk4d1end`) are rendered in **pass 1 only**. They are 1px
absolutely-positioned white text used to learn which page each heading lands
on, and until 11 October 2026 they survived into the shipped PDFs — 57 of
them in the 0.7.3 English manual — where `pdftotext`, and therefore Google,
read them as text sitting beside every heading. Omitting them from pass 2
cannot move anything, because absolutely-positioned content takes no layout
space; this was confirmed by building both ways and comparing page counts
(56 and 49) and section placements (66) exactly.

## Writing rules

- Control names are given in **bold**, exactly as on screen, in both
  languages — the Persian manual keeps the English labels so a reader can find
  the control.
- Navigation (10 December 2026, as in the other RESONIK manuals): every
  entry on the contents page is a link that jumps to its chapter or section,
  and every page after the contents page carries a coloured **Contents** word
  in the footer that links back to it. `build.mjs` makes the first with
  ordinary `#c{n}` / `#s{n.m}` links, the second with `contents-links.py`
  (python3 + pypdf) after Chromium writes the PDF. The web edition does the
  same with the contents list on every page. Keep both when changing the build.
- Digital modes (10 December 2026, Mohammad): every mode's section opens
  with how the mode works in the real world: how it works on the air, the
  equipment needed (transceiver, sound-card interface or the radio's own
  USB audio, software, antenna), and where possible a photo from a source
  that allows reuse (public domain or a Creative Commons licence), credited
  in the caption with author, licence and source. Then how to use it in the
  trainer. Terms come from `docs/digital-modes-wordlist.md`; the glossary
  entries for a mode name their sources (for RTTY: ITU-T S.1, ITU-T
  Recommendations, ARRL).
- Inline markup: `**bold**`, `` `code` `` (LTR, isolated), `<kbd>Key</kbd>`.
- Block types: string (paragraph), `note` (kinds: default, `warn`, `good`),
  `steps`, `ul`, `fig`/`figrow`, `table` (with `mono` column indexes), `pre`
  (lines starting `#` are comments), `dl`, `kv`, `morse`.

## A note on where this can be rebuilt (17 October 2026)

Playwright's Chromium cannot be downloaded on the Mac's Linux VM, so the
figures and the PDFs are built in the cloud container instead, which has
Chromium at `/opt/pw-browsers/chromium` and PostgreSQL 16. The VM has
node, npm, `pdftotext`, `pdfinfo`, python3 and Pillow — only the browser
is missing.

Two things that are easy to get wrong there:

- The signalling server must run with `ICE_POLICY=all`. The live server
  uses `relay`, which needs a TURN server; without one, the two browser
  contexts never connect and every figure from the contact onwards fails.
- `npm run build` cannot run inside the mounted folder — removing the old
  `dist` needs an unlink the mount does not permit. Copy the application
  to a scratch directory outside `mnt/`, symlink `node_modules`, and build
  there.

## The version on the cover is not the release number

The covers and `VERSION` in `content-{en,fa,ar}.mjs` read **0.11.0**, while the
release that carried those PDFs was **0.11.1**. This is deliberate as of
19 October 2026 and is not to be "fixed".

The two numbers mean different things. The cover states **the version of the
application the manual describes**. 0.11.0 is when the last user-visible change
happened — the account moving from On air to Settings (A43). 0.11.1 changed no
behaviour at all; its version moved only because the service worker's cache
name is derived from the precache list, the manuals are deliberately not in
that list, and without a version bump the old PDFs would have survived
`activate` for ever. 0.12.0 (structured data) is invisible to members too.

It diverged by accident rather than by decision — the content was written while
the release was still going to be 0.11.0 — but the result is honest, and
re-labelling costs a full three-language rebuild with every figure retaken for
the sake of a number on a cover.

**The rule, so this stops being accidental:** bump `VERSION` when the manual's
*content* changes to describe a new state of the application, not when it
happens to ship inside a release. A reader comparing the cover to Help → About
may therefore see two different numbers, and that is correct.

## Page layout (10 Dec 2026, Mohammad: "act as newspaper editor")

- No page is left mostly empty in the middle of a chapter. `build.mjs` lays the pages out automatically: when a page ends early because a figure did not fit, the figure is moved below the text that follows it, or scaled to fit the gap if it loses little (never below about 60 %). A chapter that would end with a few lines alone on a page is set slightly tighter (line spacing, figure height). The build log lists each change as `layout <lang> rN: ...`.
- Headings stay with what follows them; paragraphs keep at least 3 lines at a page top or bottom.
- Cover: no frame around the upper part (same background as the page). The cover picture is `shots-jpg/cover-radio.jpg`: the On air radio (status row, band, readout, S-meter, knob, buttons) drawn by `cover-art/radio.html` around a busy-band panorama from `cover-art/radio_band.py`, screenshot with `cover-art/shot.mjs`. It is an illustration in the app's style, not a screenshot (paths in those files are the cloud container's). `cover-band.py` / `cover-band.jpg` are the first, band-only version.

## Technical terms in translation (10 Dec 2026, Mohammad)

Standing rule: standard technical Persian (and Arabic), with internationally
recognised radio terms kept in parentheses, e.g. «نشانگر شدت سیگنال (S-meter)»,
«نوسان‌ساز فرکانس متغیر (VFO)», «صدای راهنمای ارسال (Sidetone)», «فراخوان عمومی (CQ)».
The term table is Section 0 of `docs/digital-modes-wordlist.md`. In RTL text,
write "+20 dB over S9" as `S9+20` so the sign stays on the left of the number.
Audible pitch in Persian is «زیرتر» / «بم‌تر», never «بالاتر» / «پایین‌تر» (those remain for radio frequency, speed and meter readings).

## UI labels in Persian and Arabic (10 Dec 2026, Mohammad)

English interface labels go on their own lines with a gloss (`kv` block: label, gloss); the
prose around them is uninterrupted RTL text that uses the gloss, with no English inside the
sentence. An English on-screen message goes on its own line (`pre`). Older chapters still put
**English labels** inline in Persian/Arabic sentences; convert them when a section is revised.

## Before a review PDF is sent (10 Dec 2026, Mohammad)
The full checklist is in `Mikroutik/CLAUDE.md`, section "Manuals and review PDFs". In short:
retake every screenshot affected by a UI change, with realistic content in panes (never empty
black boxes); check cover, version, footer and every "coming in version X" line against the
release plan; every English section present in FA and AR with matching figure numbers; no
near-empty pages or stranded headings; RTL section numbers keep their space before a Latin
title (build.mjs isolates `h2 .n`); translations complete and in his term table; show new UI
or images to him before they go in a PDF.

## 0.16.0 radios and RTTY (11 Dec 2026)

Chapter 7 rewritten for the three On air radios (desk, field, handheld): power, display, scope, tuning, AF GAIN / NOISE / LAMP, messages under the radio. Chapter 8.5 RTTY complete in EN, FA and AR (on air, decode in the display, A0WX). Settings 10.2 Radio interface and 10.3 Weather broadcast added, so later Settings sections moved by two (key mapping 10.5, records 10.8). Figures retaken from the 0.16.0 local kit with `shots-0.16.mjs` (app :4180, server :8090, Node Playwright), converted as in crops.py (0.75 above 800 px). knob/vfo/scope figures retired to archive/shots-2026-12-11-before-radios. Figure numbers are sequential in document order in all three files.
