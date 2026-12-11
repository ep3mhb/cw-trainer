# Draws the manual's cover panorama: a busy 40 m band, CW below 7 040 kHz and
# RTTY, PSK31 and Feld Hell above, in the app's own waterfall colours.
# An illustration, not a screenshot. Run from anywhere: python3 cover-band.py
import os
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
from PIL import Image, ImageDraw, ImageFont
rng = np.random.default_rng(16)
W, WF, SP = 3000, 1150, 330          # width, waterfall rows, spectrum height
F0, F1 = 7020.0, 7050.0             # kHz
HZPX = (F1 - F0) * 1000 / W         # 10 Hz per px
ROW_S = 0.018                        # seconds per waterfall row
x = np.arange(W)
def px(khz): return (khz - F0) * 1000 / HZPX

MORSE = {'A':'.-','B':'-...','C':'-.-.','D':'-..','E':'.','F':'..-.','G':'--.','H':'....','I':'..','J':'.---','K':'-.-','L':'.-..','M':'--','N':'-.','O':'---','P':'.--.','Q':'--.-','R':'.-.','S':'...','T':'-','U':'..-','V':'...-','W':'.--','X':'-..-','Y':'-.--','Z':'--..','0':'-----','1':'.----','2':'..---','3':'...--','4':'....-','5':'.....','6':'-....','7':'--...','8':'---..','9':'----.','/':'-..-.','?':'..--..'}
def keying(text, wpm, n):
    dot = 1.2 / wpm; seq = []
    for w in text.split(' '):
        for c in w:
            for s in MORSE[c]:
                seq += [(1, dot*(1 if s=='.' else 3)), (0, dot)]
            seq[-1] = (0, dot*3)
        seq[-1] = (0, dot*7)
    on = np.zeros(n); t = rng.uniform(0, 4); total = sum(d for _, d in seq)
    times = np.arange(n) * ROW_S
    # play the sequence repeatedly from a random phase
    edges = []; acc = 0
    for v, d in seq: edges.append((acc, acc+d, v)); acc += d
    for i, tt in enumerate(times):
        p = (tt + t) % (total + rng.uniform(0, 0) + 2.0)
        if p >= total: continue
        for a, b, v in edges:
            if a <= p < b: on[i] = v; break
    return on

def calls():
    pre = ['G','DL','F','EA','I','OK','SP','HA','YO','LZ','OH','SM','ON','PA','UR','4X','9K','A6','EP','JA']
    return pre[rng.integers(len(pre))] + str(rng.integers(1,10)) + ''.join(chr(65+rng.integers(26)) for _ in range(rng.integers(2,4)))

wf = np.zeros((WF, W))
# noise floor
wf += 0.10 * (0.55 + rng.random((WF, W)) * 0.9)
def add(row_amp, centre, sigma):
    g = np.exp(-0.5 * ((x - centre) / sigma) ** 2)
    np.maximum(wf, row_amp[:, None] * g[None, :], out=wf)

def fade(level):
    t = np.arange(WF) * ROW_S
    return level * (0.8 + 0.2 * np.sin(2*np.pi*t/rng.uniform(4, 9) + rng.uniform(0, 6)))

# CW stations
for f in [7020.6, 7021.3, 7021.8, 7022.5, 7023.05, 7023.9, 7024.4, 7025.0, 7025.7, 7026.4, 7027.3, 7028.1, 7028.8, 7029.9, 7030.5, 7031.2, 7032.0, 7032.6, 7033.3, 7034.0, 7034.8, 7035.5, 7036.3, 7037.0, 7037.9, 7038.6, 7039.1]:
    me, him = calls(), calls()
    txt = rng.choice([f'CQ CQ DE {me} {me} K', f'{him} DE {me} 599 5NN TU', f'CQ TEST {me}', f'{him} DE {me} R TNX FER QSO 73'])
    on = keying(txt, rng.integers(14, 30), WF)
    lvl = fade(rng.uniform(0.35, 0.95))
    # some stations stop part way (end of over)
    if rng.random() < 0.4:
        a = rng.integers(0, WF); on[a:a+rng.integers(150, 500)] = 0
    add(on * (0.25 + lvl * 0.75), px(f), 2.2)

# RTTY: two tones 170 Hz apart, one or the other each bit (22 ms)
for f, lvl in [(7041.2, 0.85), (7043.6, 0.6), (7047.3, 0.75)]:
    bits = rng.integers(0, 2, WF)
    a = fade(lvl)
    mark = (bits == 1) * (0.25 + a * 0.75); space = (bits == 0) * (0.25 + a * 0.75)
    # a pause between overs on one of them
    if f == 7043.6: mark[300:520] = 0; space[300:520] = 0
    add(mark, px(f) + 8.5, 2.0); add(space, px(f) - 8.5, 2.0)
# PSK31: narrow, continuous, two faint tracks when idle
for f, lvl in [(7040.35, 0.7), (7040.8, 0.45), (7042.45, 0.55)]:
    a = fade(lvl) * (0.85 + 0.15 * rng.random(WF))
    add(0.2 + a * 0.75, px(f), 1.2)
# Feld Hell: about 245 Hz wide, columns of text pixels
for f, lvl in [(7045.6, 0.7)]:
    a = fade(lvl); c = px(f)
    for k in range(-12, 13):
        on = (rng.random(WF // 6 + 1) < 0.45).repeat(6)[:WF]
        add(on * (0.2 + a * 0.6), c + k, 0.9)

# small horizontal blur like a receiver's bins
k = np.exp(-0.5 * (np.arange(-3, 4) / 1.0) ** 2); k /= k.sum()
wf = np.apply_along_axis(lambda r: np.convolve(r, k, 'same'), 1, wf)
wf = np.clip(wf, 0, 1)

def colour(v):
    out = np.zeros(v.shape + (3,))
    m = v < 0.25; t = v / 0.25; out[m] = np.stack([0*t, 10*t, 40+120*t], -1)[m]
    m = (v >= .25) & (v < .5); t = (v-.25)/.25; out[m] = np.stack([0*t, 10+190*t, 160+80*t], -1)[m]
    m = (v >= .5) & (v < .75); t = (v-.5)/.25; out[m] = np.stack([255*t, 200+55*t, 240+0*t], -1)[m]
    m = v >= .75; t = (v-.75)/.25; out[m] = np.stack([255+0*t, 255+0*t, 240-200*t], -1)[m]
    return out.astype(np.uint8)

SCALE = 70; SEG = 70; H = SP + WF + SCALE + SEG
img = Image.new('RGB', (W, H), (7, 9, 11))
img.paste(Image.fromarray(colour(wf)), (0, SP))
d = ImageDraw.Draw(img, 'RGBA')
# spectrum from the newest rows (averaged)
row = wf[:14].max(0)
ys = SP - row * (SP - 10)
poly = [(0, SP)] + list(zip(x.tolist(), ys.tolist())) + [(W, SP)]
grad = Image.new('RGBA', (W, SP))
gd = ImageDraw.Draw(grad)
for y in range(SP):
    a = int(255 * (0.12 + 0.73 * (1 - y / SP))); gd.line([(0, y), (W, y)], fill=(255, 181, 69, a))
mask = Image.new('L', (W, SP)); ImageDraw.Draw(mask).polygon(poly, fill=255)
img.paste(grad, (0, 0), Image.composite(grad, Image.new('RGBA', (W, SP)), mask).split()[3])
d.line(list(zip(x.tolist(), ys.tolist())), fill=(255, 225, 170, 230), width=2)
d.rectangle([0, SP-2, W, SP], fill=(255, 181, 69, 90))
# frequency scale
mono = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', 44)
sans = ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 44)
y0 = SP + WF
d.rectangle([0, y0, W, y0 + SCALE], fill=(7, 9, 11))
for khz in np.arange(F0, F1 + 0.01, 0.5):
    X = px(khz); major = abs(khz - round(khz / 5) * 5) < 1e-6
    d.line([(X, y0), (X, y0 + (26 if major else 12))], fill=(150, 120, 70), width=3 if major else 2)
    if major and F0 < khz < F1:
        d.text((X, y0 + 30), f'{khz:.0f}', font=mono, fill=(170, 140, 90), anchor='mt')
# segment bar
ys0 = y0 + SCALE
def seg(a, b, label, col):
    d.rectangle([px(a) + 2, ys0 + 10, px(b) - 2, ys0 + SEG - 10], fill=col + (60,), outline=col + (200,), width=2)
    d.text(((px(a) + px(b)) / 2, ys0 + SEG / 2), label, font=sans, fill=col + (255,), anchor='mm')
seg(F0, 7040, 'CW', (255, 181, 69))
seg(7040, F1, 'DIGITAL  ·  RTTY · PSK31 · HELL', (120, 200, 255))
# small mode tags over the spectrum
tag = ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 40)
for f, t, yy in [(7041.2, 'RTTY', 14), (7043.6, 'RTTY', 14), (7047.3, 'RTTY', 14), (7040.58, 'PSK31', 66), (7042.45, 'PSK31', 66), (7045.6, 'HELL', 14)]:
    d.text((px(f), yy), t, font=tag, fill=(140, 210, 255, 255), anchor='mt')
img.save(os.path.join(HERE, 'real-world', 'cover-band.png'))
img.convert('RGB').resize((1600, round(H * 1600 / W)), Image.LANCZOS).save(os.path.join(HERE, 'shots-jpg', 'cover-band.jpg'), quality=90)
print(img.size)
