"""Builds the website in _site from page.html and the files next to it.

    python3 build.py --site https://OWNER.github.io/REPO/ --version abc1234

The GitHub Action in .github/workflows/pages.yml runs this on every push and publishes _site.
"""
import argparse, base64, csv, io, json, os, re, struct, zipfile, zlib
from urllib.parse import quote

ap = argparse.ArgumentParser()
ap.add_argument('--site', default=os.environ.get('SITE_URL', 'http://localhost:8000/'), help='address the site is published at, ending in /')
ap.add_argument('--repo', default=os.environ.get('GITHUB_REPOSITORY', 'OWNER/REPO'))
ap.add_argument('--version', default=(os.environ.get('GITHUB_SHA') or 'local')[:7])
ap.add_argument('--out', default='_site')
args = ap.parse_args()
site = args.site if args.site.endswith('/') else args.site + '/'
os.makedirs(args.out, exist_ok=True)

# Event codes, packed as category letter + code + '.' + description, joined by '~'.
LETTER = dict(Step='S', Action='A', Decision='D', Check='K', Card='C', Hold='H', Transfer='T', Info='I')
rows = list(csv.DictReader(open('event-codes.csv', encoding='utf-8')))
packed = '~'.join(LETTER[r['category']] + r['code'] + '.' + r['official_description'].replace(' ', '_').replace('/', '!').replace(',', '*') for r in rows)
assert not re.search(r"['\\<]", packed)

page = open('page.html', encoding='utf-8').read().replace('@CODES@', packed).replace('@VERSION@', args.version).replace('@REPO@', args.repo).replace('@SITE@', site)
fn = re.search(r'<script id="app">\n(function caseDashboard.*?\n\})\n</script>', page, re.S).group(1)
dashboard = '// My USCIS Cases (unofficial). Runs only on my.uscis.gov.\n(() => {\n' + fn + '\ncaseDashboard();\n})();\n'

# The bookmark for every device: a short loader that runs the latest dashboard.js from the site.
loader_js = ("(()=>{let u='https://my.uscis.gov';if(location.origin!=u){alert('Opening USCIS. Then use this bookmark again.');location=u;return}"
             "let s=document.createElement('script');s.src='" + site + "dashboard.js?t='+Date.now();"
             "s.onerror=()=>alert('The dashboard could not load. Check your connection and try again.');document.head.append(s)})()")
loader = 'javascript:' + quote(loader_js, safe="!~*'()-_.")
assert len(loader) < 4990, 'Chrome on Android keeps only 5,000 characters of a bookmark'

def icon(n):
    def inside(x, y, l, t, r, b, rad):
        if not (l <= x <= r and t <= y <= b): return False
        cx, cy = min(max(x, l + rad), r - rad), min(max(y, t + rad), b - rad)
        return (x - cx) ** 2 + (y - cy) ** 2 <= rad ** 2
    def color(x, y):
        for i, w in enumerate((.78, .78, .6)):
            c = .29 + i * .21
            if inside(x, y, .36, c - .05, w, c + .05, .05) or inside(x, y, .2, c - .05, .3, c + .05, .05): return (255, 255, 255, 255)
        return (11, 102, 82, 255) if inside(x, y, 0, 0, 1, 1, .2) else (11, 102, 82, 0)
    raw = b''
    for j in range(n):
        raw += b'\0'
        for i in range(n):
            s = [color((i + (a + .5) / 4) / n, (j + (b + .5) / 4) / n) for a in range(4) for b in range(4)]
            raw += bytes(sum(c[k] for c in s) // 16 for k in range(4))
    chunk = lambda k, d: struct.pack('>I', len(d)) + k + d + struct.pack('>I', zlib.crc32(k + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')

ext = {f: open(f, encoding='utf-8').read().replace('@SITE@', site) for f in ('manifest.json', 'background.js', 'INSTALL.txt')}
icons = {f'icon{n}.png': icon(n) for n in (16, 32, 48, 128)}
files_for_page = dict(ext, **{k: {'base64': base64.b64encode(v).decode()} for k, v in icons.items()})
page = page.replace('@EXTENSION_FILES@', json.dumps(files_for_page).replace('<', '\\u003c')).replace('@LOADER@', loader)
assert '@' + 'SITE@' not in page and not re.search(r'@(CODES|VERSION|REPO|LOADER|EXTENSION_FILES)@', page)

zbuf = io.BytesIO()
with zipfile.ZipFile(zbuf, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, text in ext.items(): z.writestr('uscis-extension/' + name, text)
    for name, data in icons.items(): z.writestr('uscis-extension/' + name, data)
    z.writestr('uscis-extension/dashboard.js', dashboard)

out = {'index.html': page, 'dashboard.js': dashboard, 'bookmark-code.txt': loader, 'event-codes.csv': open('event-codes.csv', encoding='utf-8').read()}
for name, text in out.items(): open(os.path.join(args.out, name), 'w', encoding='utf-8').write(text)
open(os.path.join(args.out, 'uscis-extension.zip'), 'wb').write(zbuf.getvalue())
print(f'Built {args.out} for {site}: version {args.version}, bookmark {len(loader)} characters, dashboard {len(dashboard)} characters')
