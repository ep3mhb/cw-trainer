Radio faceplates (0.16.0): how the app's radios were made from the approved mockups

Source: the r23 mockups in the project files (radio-mockups-2026-12-10/r23-lcd-decode/source):
radio.html (desk + handheld), mockc.html (field portable), walkie.html.

1. dump.mjs   loads each mockup in Chromium and saves its rendered markup and CSS (dump.json).
2. scope.mjs  scopes the CSS to the app's radio classes (.rf-desk, .rf-field, .rf-walkie) ->
              src/ui/radio/faceplates.css. Afterwards #lrx/#ltx become .lamp.lamp[data-r=lrx]/[data-r=ltx].
3. tpl.mjs    cleans the markup (ids -> data-r, scope slot, empty decode) -> src/ui/radio/templates.ts.
4. rnd.py     renders the knob and socket sprites into public/radio (run with NODIM=1 so the
              main dial has no baked-in dimple: the app draws a turning dimple over it).
              stepknob.png (walkie top knob) comes from the mockups' stepknob.py.

Paths inside the scripts point at the container used on 11 Dec 2026; change them before re-running.
faceplate.ts and faceplate-extra.css are written by hand and are not regenerated.

Settings previews (r37, Mohammad: the Settings thumbnails must be identical to the final radios)
5. make-previews.mjs  takes the Settings > Radio interface previews from the running app (desk, field,
              handheld; switched on, tuned to A0WX) as transparent PNGs in public/radio. Run from app/ with
              STATE=<signed-in Playwright storage state> APP_URL=http://127.0.0.1:4180/ (CHROME=<path> optional).
6. inline-images.py   writes src/ui/radio/image-data.ts (pictures as data URLs) and PREVIEW_SOURCES_HASH,
              the hash of the radio code (faceplate.ts, faceplates.css, faceplate-extra.css, templates.ts,
              meter-svg.ts) the previews were taken from.
After any change to the radio's look: rebuild, run 5, then 6. tests/radio-skins.test.ts fails until you do.
