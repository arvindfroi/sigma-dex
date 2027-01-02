#!/usr/bin/env python3
"""docs/PATCH_NOTES.md -> site/play/notes.html: one fold per heading, the newest version open, spoilers closed."""
import html, re
from pathlib import Path
R = Path(__file__).resolve().parents[2]
esc = lambda t: html.escape(t, quote=False)
out, ver, sec = [], None, None


def close(level):
    global sec, ver
    if sec: out.append('</ul></details>'); sec = None
    if level == 2 and ver: out.append('</section>'); ver = None


lead, ul = '', False
for line in (R / 'docs/PATCH_NOTES.md').read_text().splitlines():
    if line.startswith('# ') or not line.strip(): continue
    if line.startswith('## '):
        close(2); ver = line[3:]; spoil = ver.lower().startswith('spoiler')
        out.append('<section class="frame ver"><h2>%s</h2>' % esc(ver))
        if spoil: out.append('<details class="later"><summary>Show what gives the story away</summary><ul>'); sec = 'x'
        elif re.match(r'1\.1\.\d', ver):                                   # a small version: one fold, open when it is the newest
            out.append('<details class="later"%s><summary>Everything in %s</summary><ul>' % (' open' if sum('class="frame ver"' in x for x in out) == 1 else '', ver.split()[0])); sec = 'x'
    elif line.startswith('### '): close(3); sec = line[4:]; out.append('<details class="later"><summary>%s</summary><ul>' % esc(sec))
    elif line.startswith('- '): out.append('<li>%s</li>' % esc(line[2:]))
    elif ver is None: lead = line
    else: out.append('<li class="sub"><b>%s</b></li>' % esc(line))
close(2)
n = sum(x.startswith('<li>') for x in out)
page = (R / 'site/play/index.html').read_text()
head, tail = page.split('<main class="setup">')[0], page.split('</main>')[1]
head = head.replace('<title>Get the game</title>', '<title>Patch notes</title>').replace(' aria-current="page"', '')
tail = re.sub(r'<script type="module" src="app\.js[^"]*"></script>\n?', '', tail)
style = '<style>.ver{margin:0 0 18px}.ver ul{margin:8px 0 12px;padding-left:1.2em}.ver li{margin:5px 0;line-height:1.5}.ver li.sub{list-style:none;margin:14px 0 4px -1.2em}.ver summary{cursor:pointer}</style>\n</head>'
(R / 'site/play/notes.html').write_text(head.replace('</head>', style) + '<main class="setup"><h2>Patch notes</h2><p class="lead">%s</p>\n%s\n<p class="small">%d changes. Something missing or wrong? Tell us.</p></main>' % (esc(lead), '\n'.join(out), n) + tail)
print(n, 'changes')
