"""Draws Claude's lab (site/lab/img/room.png, front.png): our own pixels, nothing from the game. Same scale as the walking figures (32 x 32 people).

    ~/sigma-toolchain/venv312/bin/python scripts/lab/draw_room.py [PREVIEW.png]

room.png  640 x 176: the back wall (60 px) and the floor; the window's glass and the big screen are see-through, lab.js draws the sky and the screen.
tube.png  the scanner in front of whoever stands in it (its glass is half see-through)."""
import random, sys
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / 'site/lab/img'; W, H, WALL = 640, 176, 62
K = '#2b2238'                                     # the outline everywhere
im = Image.new('RGBA', (W, H)); d = ImageDraw.Draw(im); r = random.Random(4)
def box(x, y, w, h, fill, edge=K, light=None, dark=None):
    d.rectangle((x, y, x + w - 1, y + h - 1), fill=fill, outline=edge)
    if light: d.line((x + 1, y + 1, x + w - 2, y + 1), fill=light); d.line((x + 1, y + 1, x + 1, y + h - 2), fill=light)
    if dark: d.line((x + 1, y + h - 2, x + w - 2, y + h - 2), fill=dark); d.line((x + w - 2, y + 2, x + w - 2, y + h - 2), fill=dark)
def dots(pts, c): d.point(pts, fill=c)
def shadow(x0, y0, x1, y1):                       # a soft step darker on the floor
    s = Image.new('RGBA', im.size); ImageDraw.Draw(s).ellipse((x0, y0, x1, y1), fill=(20, 40, 60, 70)); im.alpha_composite(s)

# ---- wall
d.rectangle((0, 0, W, WALL), fill='#f3e3c0')
for x in range(0, W, 16): d.line((x, 0, x, WALL), fill='#ead6ad')
d.rectangle((0, 0, W, 5), fill='#c9925a'); d.line((0, 6, W, 6), fill='#8b5a35'); d.line((0, 1, W, 1), fill='#e0b27c')
d.rectangle((0, WALL - 14, W, WALL - 1), fill='#d8a56c')
for x in range(0, W, 32): d.rectangle((x + 2, WALL - 12, x + 29, WALL - 4), outline='#c08a52'); d.line((x + 3, WALL - 3, x + 30, WALL - 3), fill='#efc591')
d.line((0, WALL - 15, W, WALL - 15), fill='#8b5a35'); d.line((0, WALL - 1, W, WALL - 1), fill='#6d452b')
# ---- floor
for y in range(WALL, H, 16):
    for x in range(0, W, 16):
        a = (x // 16 + (y - WALL) // 16) % 2
        d.rectangle((x, y, x + 15, y + 15), fill='#a5d8cb' if a else '#98cfc1'); d.line((x, y, x + 15, y), fill='#b5e3d7'); d.line((x, y, x, y + 15), fill='#b5e3d7' if a else '#a5d8cb')
for k, c in enumerate(('#6fa79d', '#82b9ad', '#8fc5b8')): d.line((0, WALL + k, W, WALL + k), fill=c)
# ---- rug
for k, (c, g) in enumerate((('#24406b', 0), ('#3b67a3', 2), ('#f3e3c0', 6), ('#3b67a3', 8), ('#6b95cc', 22), ('#3b67a3', 24))): d.ellipse((248 + g * 2, 88 + g, 392 - g * 2, 162 - g), fill=c)

# ---- door
box(22, 12, 36, 50, '#b7794a', light='#dba873'); box(26, 18, 28, 18, '#8fc8e8', light='#d8f0fb'); d.line((40, 18, 40, 35), fill=K); d.rectangle((49, 42, 51, 45), fill='#f2c33c', outline=K)
box(26, 41, 18, 16, '#a5673c', edge='#8b5a35')
# ---- bookshelf
def shelf(x, w, rows, y=12, h=50):
    shadow(x - 2, WALL - 4, x + w + 2, WALL + 7); box(x, y, w, h, '#7c4a2b', light='#b5774a'); step = (h - 4) // rows
    for k in range(rows): d.rectangle((x + 3, y + 3 + k * step, x + w - 4, y + step + k * step), fill='#4b2b1c'); d.rectangle((x + 2, y + step + 1 + k * step, x + w - 3, y + step + 2 + k * step), fill='#a5673c')
    return [y + step + k * step for k in range(rows)]
for fl in shelf(74, 54, 3):
    x = 78
    while x < 121:
        w, h = r.choice((3, 3, 4, 5)), r.randrange(8, 12); c = r.choice(('#d9483b', '#3f7fd0', '#f2c33c', '#4aa36c', '#8a5cc4', '#f3ead8', '#e8762c', '#2f5d7c'))
        if r.random() < .1: x += 3; continue
        d.rectangle((x, fl - h, x + w - 1, fl), fill=c, outline=K if w > 4 else None); d.line((x, fl - h, x, fl), fill='#fff7e4' if c == '#f3ead8' else c); d.point((x + w // 2, fl - h + 2), fill='#fff1c9'); x += w
# ---- cork board with photos and red thread
box(140, 12, 62, 34, '#c98f56', edge='#6d452b'); box(142, 14, 58, 30, '#d9a56b', edge='#a5673c')
for _ in range(60): dots([(r.randrange(144, 198), r.randrange(16, 42))], r.choice(('#c78d52', '#e5b780')))
pins = []
for x, y, c in ((146, 17, '#9fd0ea'), (161, 19, '#f7b7a0'), (177, 16, '#b9e0a5'), (150, 30, '#f4dd8a'), (168, 31, '#c8b4ea'), (185, 29, '#9fd0ea')):
    box(x, y, 11, 11, '#fffaf0', edge='#8b5a35'); d.rectangle((x + 2, y + 2, x + 8, y + 6), fill=c); d.rectangle((x + 4, y + 3, x + 6, y + 6), fill=K); pins.append((x + 5, y))
for a, b in zip(pins, pins[1:] + pins[:1]): d.line((*a, *b), fill='#d9483b')
for p in pins: d.rectangle((p[0] - 1, p[1] - 1, p[0], p[1]), fill='#ffdf5a')
# ---- window (the glass is a hole)
box(216, 10, 54, 38, '#fff5df', light='#ffffff', dark='#d8c49c'); d.rectangle((220, 14, 265, 43), fill=K)
for x0, x1 in ((221, 241), (244, 264)): im.paste((0, 0, 0, 0), (x0, 15, x1 + 1, 43))
d.rectangle((242, 14, 243, 43), fill='#fff5df'); box(212, 47, 62, 5, '#fff5df', dark='#d8c49c')
for x, c in ((224, '#4aa36c'), (256, '#e0507a')): box(x, 41, 8, 7, '#d9743b', light='#f6a56b'); d.line((x + 4, 40, x + 4, 36), fill='#2f7a4c'); d.ellipse((x + 1, 33, x + 7, 38), fill=c, outline=K)
# ---- the big screen (a hole) on its console
box(280, 6, 80, 44, '#e9eef2', light='#ffffff', dark='#a9b6c2'); d.rectangle((284, 10, 355, 43), fill=K); im.paste((0, 0, 0, 0), (286, 12, 354, 42))
d.rectangle((316, 46, 323, 47), fill='#e8762c'); box(276, 50, 88, 14, '#c5d0d9', light='#f4f8fb', dark='#8d9bab')
for x in range(281, 316, 4):
    for y in (53, 56, 59): d.rectangle((x, y, x + 2, y + 1), fill='#5d6c7f')
for x, c in ((322, '#d9483b'), (330, '#f2c33c'), (338, '#4aa36c'), (346, '#3f7fd0')): d.rectangle((x, 54, x + 5, 58), fill=c, outline=K); d.line((x + 1, 55, x + 4, 55), fill='#fff1c9')
# ---- clock (hands drawn by the page)
d.ellipse((368, 14, 386, 32), fill='#fffaf0', outline=K); d.ellipse((370, 16, 384, 30), outline='#e8762c')
# ---- medal cabinet
shadow(390, WALL - 4, 452, WALL + 7); box(392, 10, 58, 52, '#7c4a2b', light='#b5774a'); d.rectangle((396, 14, 445, 57), fill='#33507a', outline=K)
for y in (27, 41, 55): d.line((397, y, 444, y), fill='#a9d3ee')
for j, y in enumerate((18, 32, 46)):
    for k in range(5):
        x, c = 400 + k * 9, ('#f2c33c', '#cfd8e2', '#d98a4a')[(j + k) % 3]; d.rectangle((x + 1, y, x + 2, y + 3), fill='#d9483b'); d.rectangle((x + 3, y, x + 4, y + 3), fill='#fffaf0'); d.rectangle((x, y + 3, x + 5, y + 8), fill=c, outline=K); d.point((x + 2, y + 5), fill='#ffffff')
d.line((420, 14, 420, 57), fill=K); d.point((418, 36), fill='#f2c33c'); d.point((422, 36), fill='#f2c33c')
# ---- shelf with balls (the dex)
for k, fl in enumerate(shelf(464, 66, 3)):
    for j in range(5):
        x, c = 469 + j * 12, ('#e2483d', '#3f7fd0', '#f2c33c', '#4aa36c', '#e8762c')[(j * 2 + k) % 5]; y = fl - 9
        d.ellipse((x, y, x + 8, y + 8), fill='#fffaf0', outline=K); d.pieslice((x, y, x + 8, y + 8), 180, 360, fill=c, outline=K); d.line((x, y + 4, x + 8, y + 4), fill=K); d.rectangle((x + 3, y + 3, x + 5, y + 5), fill='#ffffff', outline=K); d.point((x + 2, y + 2), fill='#ffffff')
# ---- racks
for x in (544, 578):
    shadow(x - 2, WALL - 4, x + 32, WALL + 7); box(x, 8, 30, 56, '#4d5a78', light='#8794b4', dark='#363f58')
    for y in range(13, 58, 9): d.rectangle((x + 4, y, x + 25, y + 6), fill='#2c3349', outline=K); d.line((x + 6, y + 3, x + 14, y + 3), fill='#5d6c7f')
def plant(x, y):
    shadow(x - 2, y + 12, x + 22, y + 21); box(x + 3, y + 8, 14, 12, '#d9743b', light='#f6a56b', dark='#a8431f'); d.rectangle((x + 1, y + 6, x + 18, y + 9), fill='#e8885a', outline=K)
    for dx, dy, w, h in ((-1, -8, 9, 13), (12, -8, 9, 13), (5, -15, 10, 21)): d.ellipse((x + dx, y + dy, x + dx + w, y + dy + h), fill='#4aa36c', outline=K); d.line((x + dx + w // 2, y + dy + 3, x + dx + w // 2, y + dy + h - 2), fill='#8fd39a')
plant(8, 58); plant(612, 58)
# ---- desk with lamp, mug, papers
shadow(118, 128, 196, 146); box(120, 108, 74, 14, '#c98f56', light='#efc591'); box(122, 121, 70, 15, '#a5673c', light='#c98f56'); d.line((157, 122, 157, 135), fill=K); d.rectangle((137, 127, 141, 128), fill='#f2c33c'); d.rectangle((173, 127, 177, 128), fill='#f2c33c')
box(142, 105, 16, 11, '#fffaf0', edge='#a9b6c2'); [d.line((145, y, 154, y), fill='#a9b6c2') for y in (108, 110, 112)]; box(162, 107, 13, 9, '#f7e7a1', edge='#c0a24a'); d.line((164, 110, 171, 110), fill='#c0a24a')
box(179, 104, 8, 9, '#e8762c', light='#f6b26b'); d.rectangle((187, 106, 189, 110), outline=K); dots([(181, 101), (183, 99), (182, 97)], '#ffffff')
d.line((128, 111, 128, 98), fill=K); d.line((129, 111, 129, 98), fill='#5d6c7f'); d.polygon([(122, 98), (136, 98), (133, 90), (125, 90)], fill='#f2c33c', outline=K); d.line((125, 113, 132, 113), fill=K); d.line((126, 97, 132, 97), fill='#fff6cc')
# ---- Claude's charging corner
shadow(452, 118, 526, 146); d.ellipse((456, 112, 522, 142), fill='#5b4a86', outline=K); d.ellipse((462, 114, 516, 138), fill='#7a66ad'); d.ellipse((470, 117, 508, 134), fill='#8f7cc4')
d.polygon([(490, 118), (482, 127), (488, 127), (485, 134), (496, 124), (490, 124)], fill='#ffdf5a', outline=K); box(520, 92, 14, 24, '#e9eef2', light='#ffffff', dark='#a9b6c2'); d.rectangle((523, 96, 530, 101), fill='#4aa36c', outline=K); d.line([(526, 116), (526, 126), (516, 130)], fill=K, width=2)
# ---- cables and stray things
d.line([(332, 64), (334, 74), (322, 82), (324, 92)], fill='#5d6c7f', width=2); d.line([(344, 64), (350, 78), (340, 92)], fill='#d9743b')
box(424, 142, 22, 16, '#c98f56', light='#efc591', dark='#a5673c'); d.line((425, 147, 444, 147), fill='#8b5a35'); d.rectangle((432, 143, 437, 151), fill='#f3e3c0'); box(408, 96, 14, 12, '#d9a56b', light='#efc591', dark='#a5673c'); d.line((409, 100, 420, 100), fill='#8b5a35')
# ---- the scanner's foot
shadow(286, 118, 354, 146); d.ellipse((288, 112, 352, 142), fill='#8d9bab', outline=K); d.ellipse((288, 108, 352, 138), fill='#e9eef2', outline=K); d.ellipse((294, 111, 346, 135), fill='#4d5a78', outline=K); d.ellipse((299, 113, 341, 133), fill='#6fd0e0'); d.ellipse((305, 116, 335, 130), fill='#b7f0f5')
for x in (292, 344): d.rectangle((x, 122, x + 3, 125), fill='#e8762c', outline=K)
im.save(OUT / 'room.png')

# ---- the glass tube, 72 x 92, stands at x 284, y 40
t = Image.new('RGBA', (72, 92)); d = ImageDraw.Draw(t)
d.rectangle((11, 14, 60, 78), fill=(170, 235, 245, 70)); d.ellipse((11, 66, 60, 90), fill=(170, 235, 245, 70))
for x, a in ((14, 190), (15, 190), (18, 110), (55, 90)): d.line((x, 16, x, 78), fill=(255, 255, 255, a))
d.line((11, 14, 11, 78), fill=(43, 34, 56, 200)); d.line((60, 14, 60, 78), fill=(43, 34, 56, 200)); d.arc((11, 66, 60, 90), 0, 180, fill=(43, 34, 56, 200))
d.ellipse((4, 6, 67, 24), fill='#8d9bab', outline=K); d.ellipse((4, 2, 67, 20), fill='#e9eef2', outline=K); d.ellipse((12, 5, 59, 17), fill='#c5d0d9', outline='#8d9bab'); d.ellipse((28, 0, 43, 11), fill='#e8762c', outline=K); d.point((33, 3), fill='#ffffff'); d.point((34, 3), fill='#ffffff')
t.save(OUT / 'tube.png')
if len(sys.argv) > 1:
    p = Image.new('RGBA', im.size, '#24406b'); p.alpha_composite(im); c = Image.open(OUT / 'claude-overworld.png').convert('RGBA'); p.alpha_composite(c.crop((11 * 32, 0, 12 * 32, 32)), (360, 92)); p.alpha_composite(t, (284, 40)); p.resize((W * 3, H * 3), 0).save(sys.argv[1])
