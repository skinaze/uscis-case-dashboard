"""Checks, without signing in, that my.uscis.gov still behaves the way the dashboard expects.

    python3 tests/check_uscis.py

It makes three ordinary requests. It cannot check signed-in pages or real case data.
"""
import json, sys, urllib.error, urllib.request

BASE = 'https://my.uscis.gov'
problems, notes = [], []


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def get(path, accept='text/html'):
    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(BASE + path, headers={'Accept': accept, 'User-Agent': 'uscis-case-dashboard-check'})
    try:
        with opener.open(req, timeout=30) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


status, headers, body = get('/')
if status == 403 and b'cloudflare' in body.lower():
    print('::warning::USCIS blocked this automated check (Cloudflare), so nothing was checked.')
    sys.exit(0)
if status != 200:
    problems.append(f'The home page returned {status} instead of 200. The bookmark sends people there.')
csp = headers.get('Content-Security-Policy')
if csp:
    problems.append('USCIS added a Content-Security-Policy to its pages. It may stop the bookmark from loading the dashboard: ' + csp[:300])

status, headers, _ = get('/account/applicant')
location = headers.get('Location', '')
if status not in (301, 302, 303, 307, 308):
    problems.append(f'Signed-out visits to /account/applicant returned {status} instead of a redirect. The dashboard uses that redirect to tell you are signed out.')

status, headers, body = get('/account/case-service/api/cases/IOE0000000000', accept='application/json')
if status != 401:
    problems.append(f'The case API returned {status} instead of 401 when signed out. It may have moved or changed.')
elif 'json' not in (headers.get('Content-Type') or ''):
    notes.append('The case API no longer answers in JSON when signed out.')

for n in notes:
    print('::warning::' + n)
if problems:
    for p in problems:
        print('::error::' + p)
    sys.exit(1)
print('my.uscis.gov looks the same as the dashboard expects.')
