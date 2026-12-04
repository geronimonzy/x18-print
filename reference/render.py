"""Draw the test card (sunrise over mountains) as a 384 x 600, 1-bit PNG.

    python render.py test/fixtures/card      # writes test/fixtures/card.png

Needs Pillow and the DejaVu fonts. After changing the card, run fixtures.py too.
"""
import math, random, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, K = 384, 600, 3            # printer width, height, supersample factor
w, h = W * K, H * K
random.seed(7)
img = Image.new("L", (w, h), 255)
d = ImageDraw.Draw(img)
FONT = "/usr/share/fonts/truetype/dejavu/"

def ridge(y0, amp, rough, seed):
    rnd = random.Random(seed)
    pts, y = [], y0
    phase = [rnd.random() * 6.28 for _ in range(4)]
    for x in range(0, w + K * 4, K * 4):
        t = x / w
        y = y0 - amp * (0.55 * math.sin(t * 5.1 + phase[0]) + 0.3 * math.sin(t * 11.3 + phase[1])
                        + 0.15 * math.sin(t * 23.0 + phase[2])) - rough * rnd.random()
        pts.append((x, y))
    return pts

# --- scene box
top, horizon, bottom = 40 * K, 330 * K, 470 * K
L, R = 16 * K, w - 16 * K

# sky: soft vertical gradient (light) so it dithers delicately
for y in range(top, horizon):
    t = (y - top) / (horizon - top)
    d.line([(L, y), (R, y)], fill=int(235 + 20 * t))

# sun + rays
sx, sy, sr = w // 2, horizon - 40 * K, 58 * K
for i in range(36):
    a = i * math.pi / 18
    r1, r2 = sr + 10 * K, sr + (60 if i % 2 == 0 else 38) * K
    d.line([(sx + r1 * math.cos(a), sy + r1 * math.sin(a)),
            (sx + r2 * math.cos(a), sy + r2 * math.sin(a))], fill=150, width=2 * K)
d.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=255, outline=0, width=3 * K)
for i, yy in enumerate(range(sy - sr + 14 * K, sy + sr, 11 * K)):   # banded sun
    hw = math.sqrt(max(sr * sr - (yy - sy) ** 2, 0)) - 4 * K
    d.line([(sx - hw, yy), (sx + hw, yy)], fill=120, width=(1 + i // 3) * K)

# birds
for bx, by, s in [(70, 95, 9), (92, 110, 6), (300, 80, 8), (318, 92, 5), (282, 100, 6)]:
    bx, by, s = bx * K, by * K, s * K
    d.arc([bx - s, by - s // 2, bx, by + s // 2], 200, 340, fill=0, width=2 * K)
    d.arc([bx, by - s // 2, bx + s, by + s // 2], 200, 340, fill=0, width=2 * K)

# mountain layers: far = light, near = dark
for y0, amp, rough, shade, seed in [(horizon - 70 * K, 60 * K, 6 * K, 200, 1),
                                    (horizon - 35 * K, 45 * K, 8 * K, 140, 2),
                                    (horizon - 5 * K, 30 * K, 10 * K, 70, 3)]:
    pts = ridge(y0, amp, rough, seed)
    d.polygon(pts + [(R, horizon), (L, horizon)], fill=shade)
    # snow caps on far layer
    if shade == 200:
        for (x, y) in pts[::18]:
            pass

# lake with mirrored ripples
d.rectangle([L, horizon, R, bottom], fill=255)
for i, y in enumerate(range(horizon + 6 * K, bottom - 4 * K, 7 * K)):
    t = (y - horizon) / (bottom - horizon)
    rnd = random.Random(i)
    x = L + rnd.randint(0, 30) * K
    while x < R:
        seg = rnd.randint(20, 70) * K
        gap = rnd.randint(8, 30) * K
        # reflection of the sun is a brighter band in the middle
        mid = abs((x + seg / 2) - sx) < sr * (1.1 - 0.5 * t)
        d.line([(x, y), (min(x + seg, R), y)], fill=170 if mid else 40, width=max(1, int((1 + 2 * t))) * K)
        x += seg + gap

# pine silhouettes on the left/right shore
def pine(x, base, ht):
    tiers = 5
    for k in range(tiers):
        tw = ht * (0.42 - k * 0.06)
        ty = base - ht * k / tiers
        d.polygon([(x - tw / 2, ty), (x + tw / 2, ty), (x, ty - ht * 0.38)], fill=0)
    d.rectangle([x - ht * 0.03, base, x + ht * 0.03, base + ht * 0.08], fill=0)
for x, ht in [(30, 120), (58, 90), (82, 64), (360, 130), (334, 95), (312, 60)]:
    pine(x * K, horizon + 6 * K, ht * K)

# clip scene to the frame, then frame
d.rectangle([0, 0, L, bottom + 10 * K], fill=255)
d.rectangle([R, 0, w, bottom + 10 * K], fill=255)
d.rectangle([L, top, R, bottom], outline=0, width=4 * K)
d.rectangle([L - 6 * K, top - 6 * K, R + 6 * K, bottom + 6 * K], outline=0, width=1 * K)

# captions
f1 = ImageFont.truetype(FONT + "DejaVuSerif-Bold.ttf", 34 * K)
f2 = ImageFont.truetype(FONT + "DejaVuSansMono.ttf", 15 * K)
def center(text, y, font):
    bb = d.textbbox((0, 0), text, font=font)
    d.text(((w - (bb[2] - bb[0])) / 2, y), text, font=font, fill=0)
center("X18 TEST CARD", 488 * K, f1)
center("~ printed over Bluetooth LE ~", 534 * K, f2)
center("384 dots wide, 48 mm", 556 * K, f2)
for i in range(7):                       # little ornament
    cx = w / 2 + (i - 3) * 14 * K
    d.regular_polygon((cx, 584 * K, 3 * K), 4, fill=0)

small = img.resize((W, H), Image.LANCZOS)
bw = small.convert("1")                  # Floyd–Steinberg dithering
bw.save(sys.argv[1] + ".png")
print("ok", bw.size)
