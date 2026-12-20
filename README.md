# My USCIS Cases (unofficial)

A dashboard that shows every case on your own USCIS account in one place. It covers statuses, every event with its official meaning, appointments, documents and the raw data USCIS returns. It is not affiliated with USCIS.

**Set it up:** https://skinaze.github.io/uscis-case-dashboard/

## How it works

The dashboard runs inside your browser on my.uscis.gov, using your own signed-in session. Each time you open it, the bookmark or extension loads the latest `dashboard.js` from this site, so updates arrive without setting anything up again. Your case data is never sent anywhere and is not stored here.

It reads these my.uscis.gov endpoints, which USCIS does not document:

| Endpoint | What it returns |
|---|---|
| `/account/applicant` | The account page, whose `CaseCardsApp` data lists every linked case |
| `/accounts/accounts-data/api/cases` | The case list on USCIS's new account pages (from December 2026); "empty" if no case is linked |
| `/account/case-service/api/cases/{receipt}` | Events, notices, evidence requests and the last-changed time |
| `/account/case-service/api/case_status/{receipt}` | Public status, office and earlier statuses |
| `/account/case-service/api/cases/{receipt}/documents` | Files you sent and notices USCIS created |
| `/secure-messaging/api/case-service/receipt_info/{receipt}` | Filing category and other receipt details (not always filled in) |
| `/account/case-service/api/cases/{form}/processing_times/{receipt}` | Processing-time estimate (often empty) |

## Event codes

`event-codes.csv` lists 487 event codes with their official descriptions, from the `BenefitDocumentStatusCategoryCodeSimpleType` list in the U.S. government's [NIEM data standard](https://niem.github.io/model/5.0/scr/BenefitDocumentStatusCategoryCodeSimpleType/). The category for each one (Step, Action, Decision, Check, Card, Hold, Transfer or Info) is ours, set in `categorize.py`.

## Files

| File | Purpose |
|---|---|
| `page.html` | The setup page and the dashboard code (`caseDashboard`) |
| `build.py` | Builds the site into `_site`: the setup page, `dashboard.js`, the bookmark code and the extension zip |
| `manifest.json`, `background.js`, `INSTALL.txt` | The Chrome and Edge extension |
| `.github/workflows/pages.yml` | Runs the tests, then builds and publishes the site on every push to the default branch. Pull requests are tested but not published. |
| `.github/workflows/uscis-check.yml` | Runs `tests/check_uscis.py` on every pull request, on every commit to the default branch, and every Monday |
| `tests/` | The tests, described below |

To try a build locally:

```bash
python3 build.py --site http://localhost:8000/ --out _site
```

## Tests

GitHub runs these on every pull request and on every commit that lands on the default branch. A pull request can only be merged once the `test` and `uscis-check` checks pass, and a failing `test` check stops the site from being published.

```bash
python3 -m unittest discover -s tests -v
node --test tests/dashboard.test.mjs
```

- **`tests/test_build.py`** checks the build. The bookmark must stay under Android's 5,000-character limit, the extension must only reach my.uscis.gov, and every event code must have one category. It also fails if a file in the repo contains what looks like a real receipt number or a personal email address.
- **`tests/dashboard.test.mjs`** runs the built bookmark, dashboard, extension and setup page in headless Chrome. Every request goes to made-up USCIS data in `tests/helpers/fake-uscis.mjs`, so the tests never contact USCIS and need no sign-in. They cover signing in, the case list, filters, sorting, alerts, the history and its categories, case details, what's new since the last check, phone layout, the extension, and the setup page's download. They also check that text from USCIS is never run as code.
- **`tests/check_uscis.py`** makes three signed-out requests to my.uscis.gov. It fails if USCIS adds a security policy that could block the bookmark, or changes the sign-in redirect or the case API. It also runs every Monday, and GitHub emails you if it fails. Publishing doesn't wait for it, so a fix can still go out after USCIS changes something.

Not covered automatically: real signed-in data, which needs your own login, and real phones.

## License

MIT, see [LICENSE](LICENSE).
