"""Checks the build output and the repo contents. Run: python3 -m unittest discover -s tests -v"""
import csv, json, os, re, shutil, subprocess, sys, tempfile, unittest, zipfile
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://site.test/'
def read_text(path):
    with open(path, encoding='utf-8', errors='ignore') as f:
        return f.read()


CATEGORIES = {'Step', 'Action', 'Decision', 'Check', 'Card', 'Hold', 'Transfer', 'Info'}


class BuildOutput(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = tempfile.mkdtemp()
        subprocess.run([sys.executable, 'build.py', '--site', SITE, '--repo', 'owner/repo', '--version', 'testver', '--out', cls.out],
                       cwd=ROOT, check=True, capture_output=True)
        cls.read = lambda self, name: read_text(os.path.join(self.out, name))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.out)

    def test_all_files_are_built(self):
        for name in ('index.html', 'dashboard.js', 'bookmark-code.txt', 'event-codes.csv', 'uscis-extension.zip'):
            self.assertGreater(os.path.getsize(os.path.join(self.out, name)), 0, name)

    def test_bookmark_fits_android_and_loads_the_site(self):
        code = self.read('bookmark-code.txt')
        self.assertTrue(code.startswith('javascript:'))
        self.assertLess(len(code), 5000, 'Chrome on Android keeps only 5,000 characters of a bookmark')
        js = unquote(code[len('javascript:'):])
        self.assertIn(SITE + 'dashboard.js', js)
        self.assertIn("location.origin!=u", js, 'it must only open the dashboard on my.uscis.gov')
        self.assertNotIn('#', code, 'a raw # would cut the bookmark short')

    def test_no_placeholders_left(self):
        for name in ('index.html', 'dashboard.js'):
            self.assertIsNone(re.search(r'@(SITE|CODES|VERSION|REPO|LOADER|EXTENSION_FILES)@', self.read(name)), name)
        self.assertIn('Dashboard version testver', self.read('dashboard.js'))

    def test_setup_page_offers_the_same_bookmark(self):
        page = self.read('index.html')
        loader = re.search(r'<script id="loader" type="text/plain">(.*?)</script>', page, re.S).group(1)
        self.assertEqual(loader, self.read('bookmark-code.txt'))

    def test_dashboard_is_valid_javascript(self):
        if not shutil.which('node'):
            self.skipTest('node is not installed')
        result = subprocess.run(['node', '--check', os.path.join(self.out, 'dashboard.js')], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_extension_zip(self):
        with zipfile.ZipFile(os.path.join(self.out, 'uscis-extension.zip')) as z:
            names = set(z.namelist())
            expected = {'uscis-extension/' + n for n in ('manifest.json', 'background.js', 'INSTALL.txt', 'dashboard.js',
                                                         'icon16.png', 'icon32.png', 'icon48.png', 'icon128.png')}
            self.assertEqual(names, expected)
            manifest = json.loads(z.read('uscis-extension/manifest.json'))
            self.assertEqual(manifest['manifest_version'], 3)
            self.assertEqual(manifest['permissions'], ['scripting'], 'keep permissions to the minimum')
            self.assertEqual(manifest['host_permissions'], ['https://my.uscis.gov/*'], 'the extension must only reach my.uscis.gov')
            self.assertIn(SITE + 'dashboard.js', z.read('uscis-extension/background.js').decode())
            self.assertEqual(z.read('uscis-extension/dashboard.js').decode(), self.read('dashboard.js'))
            for n in (16, 32, 48, 128):
                self.assertTrue(z.read(f'uscis-extension/icon{n}.png').startswith(b'\x89PNG'))

    def test_page_download_matches_the_zip(self):
        page = self.read('index.html')
        embedded = json.loads(re.search(r'<script id="extension-files" type="application/json">(.*?)</script>', page, re.S).group(1))
        with zipfile.ZipFile(os.path.join(self.out, 'uscis-extension.zip')) as z:
            for name in ('manifest.json', 'background.js', 'INSTALL.txt'):
                self.assertEqual(embedded[name], z.read('uscis-extension/' + name).decode(), name)

    def test_every_event_code_reaches_the_dashboard(self):
        rows = list(csv.DictReader(read_text(os.path.join(ROOT, 'event-codes.csv')).splitlines()))
        packed = re.search(r"const CODES = new Map\('([^']*)'", self.read('dashboard.js')).group(1)
        self.assertEqual(len(packed.split('~')), len(rows))


class EventCodes(unittest.TestCase):
    def setUp(self):
        self.rows = list(csv.DictReader(read_text(os.path.join(ROOT, 'event-codes.csv')).splitlines()))

    def test_each_code_once_with_a_known_category(self):
        codes = [r['code'] for r in self.rows]
        self.assertEqual(len(codes), len(set(codes)), 'duplicate codes')
        self.assertEqual(len(codes), 487)
        for r in self.rows:
            self.assertIn(r['category'], CATEGORIES, r['code'])
            self.assertTrue(r['official_description'].strip(), r['code'])

    def test_csv_matches_categorize_py(self):
        tmp = tempfile.mkdtemp()
        try:
            shutil.copy(os.path.join(ROOT, 'event-codes.csv'), tmp)
            subprocess.run([sys.executable, os.path.join(ROOT, 'categorize.py'), os.path.join(tmp, 'event-codes.csv')], check=True, capture_output=True)
            self.assertEqual(read_text(os.path.join(tmp, 'event-codes.csv')), read_text(os.path.join(ROOT, 'event-codes.csv')),
                             'event-codes.csv is out of date: run python3 categorize.py event-codes.csv')
        finally:
            shutil.rmtree(tmp)

    def test_common_codes_are_in_the_right_category(self):
        cat = {r['code']: r['category'] for r in self.rows}
        for code, expected in {'IAF': 'Step', 'FTA0': 'Check', 'FNB': 'Check', 'FJ': 'Action', 'IK': 'Action',
                               'DA': 'Decision', 'EA': 'Decision', 'LDA': 'Card', 'IP': 'Transfer', 'KA': 'Hold'}.items():
            self.assertEqual(cat[code], expected, code)


class NoPersonalData(unittest.TestCase):
    """The repo is public, so it must never hold a real person's case data."""

    def files(self):
        try:
            out = subprocess.run(['git', 'ls-files'], cwd=ROOT, check=True, capture_output=True, text=True).stdout.split()
        except (OSError, subprocess.CalledProcessError):
            self.skipTest('not a git checkout')
        return [f for f in out if not f.endswith('.png')]

    def test_no_real_receipt_numbers(self):
        for f in self.files():
            text = read_text(os.path.join(ROOT, f))
            for number in re.findall(r'\b(?:IOE|MSC|WAC|EAC|LIN|SRC|NBC|YSC)\d{10}\b', text):
                self.assertRegex(number, r'^[A-Z]{3}0{7}\d{3}$', f'{f} contains what looks like a real receipt number')

    def test_no_email_addresses(self):
        allowed = re.compile(r'@(users\.noreply\.github\.com|example\.(com|org)|github\.com)$')
        for f in self.files():
            text = read_text(os.path.join(ROOT, f))
            for email in re.findall(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+', text):
                if re.search(r'\.(png|js|css|svg)$', email) or email.startswith(('actions/', 'v')):
                    continue
                self.assertRegex(email, allowed, f'{f} contains an email address')


if __name__ == '__main__':
    unittest.main()
