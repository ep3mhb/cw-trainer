"""Adds a "back to contents" link over the footer word on every page.

    python3 contents-links.py manual.pdf FIRST_PAGE ltr|rtl

Called by build.mjs after Chromium writes the PDF. The contents list starts
on page 2 (page 1 is the cover). Every page from FIRST_PAGE (3) on gets a
link over the coloured "Contents" word in the footer, which sits at the
inline end of the footer: the right side for English, the left side for
Persian and Arabic. Needs pypdf.
"""
import logging
import sys
from pypdf import PdfReader, PdfWriter
from pypdf.annotations import Link
from pypdf.generic import Fit

logging.getLogger('pypdf').setLevel(logging.ERROR)  # Chromium's trailer-size quirk is harmless
MM = 72 / 25.4
path, first, direction = sys.argv[1], int(sys.argv[2]), sys.argv[3]
reader = PdfReader(path)
writer = PdfWriter(clone_from=reader)
for i in range(first - 1, len(writer.pages)):
    w = float(writer.pages[i].mediabox.width)
    # Footer band: 3-13 mm from the bottom (the text sits at about 6-9 mm),
    # covering the word and the page number.
    x0, x1 = (w - 62 * MM, w - 16 * MM) if direction == 'ltr' else (16 * MM, 62 * MM)
    writer.add_annotation(page_number=i, annotation=Link(rect=(x0, 3 * MM, x1, 13 * MM), target_page_index=1, fit=Fit.fit()))
with open(path, 'wb') as f:
    writer.write(f)
print(f"{path}: contents links on pages {first}-{len(writer.pages)}")
