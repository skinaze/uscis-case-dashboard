// Made-up USCIS responses. All receipt numbers are fake (IOE0000000xxx) and no real person's data is used.
const days = (n) => new Date(Date.now() + n * 864e5).toISOString();

export function makeFakeUscis() {
  // linked: the account has cases. sessionReady: the my.uscis.gov session exists. newSite: cases moved to the /accounts/ pages.
  const state = { signedIn: true, linked: true, sessionReady: true, newSite: false, i765Changed: days(-3), requests: [] };
  const noticeTime = days(-2);
  const i485 = {
    receiptNumber: 'IOE0000000101', formType: 'I-485', formName: 'Application to Register Permanent Residence or Adjust Status',
    submissionDate: days(-40).slice(0, 10), updatedAtTimestamp: new Date(Date.parse(noticeTime) + 90).toISOString(),
    closed: false, actionRequired: false, ackedByAdjudicatorAndCms: true, cmsFailure: false, nonElisPaperFiled: false,
    elisChannelType: 'Lockbox', applicantName: 'TEST PERSON', representativeName: 'TEST LAWYER', isPremiumProcessed: false,
    areAllGroupMembersAuthorizedForTravel: true, evidenceRequests: [], addendums: [],
    notices: [{ receiptNumber: 'IOE0000000101', letterId: '1', generationDate: noticeTime, appointmentDateTime: days(10), actionType: 'Appointment Scheduled' }],
    events: [
      { eventCode: 'IAF', eventTimestamp: days(-41), createdAtTimestamp: days(-1), updatedAtTimestamp: days(-1) },
      { eventCode: 'FTA0', eventTimestamp: days(-5), createdAtTimestamp: days(-5), updatedAtTimestamp: days(-5) },
      // A second FTA0 on the same day, as happens around biometrics.
      { eventCode: 'FTA0', eventTimestamp: new Date(Date.parse(days(-5)) + 1000).toISOString(), createdAtTimestamp: days(-5), updatedAtTimestamp: days(-5) },
      { eventCode: 'H008', eventTimestamp: days(-4), createdAtTimestamp: days(-4), updatedAtTimestamp: days(-4) },
    ],
  };
  const i765 = {
    receiptNumber: 'IOE0000000102', formType: 'I-765', formName: 'Application for Employment Authorization',
    submissionDate: days(-40).slice(0, 10), closed: false, actionRequired: true, notices: [], addendums: [],
    evidenceRequests: [{ id: 'rfe-1' }],
    events: [
      // A plain date: USCIS sends these as midnight UTC.
      { eventCode: 'IAF', eventTimestamp: `${days(-40).slice(0, 10)}T00:00:00.000Z`, createdAtTimestamp: days(-40), updatedAtTimestamp: days(-40) },
      // Like the real approved case: USCIS re-saves an SA entry at each sign-in, so its updated time keeps moving
      // (here: 10 minutes before each request). Two more SA entries share the exact same time.
      { eventId: 'sa-3', eventCode: 'SA', eventTimestamp: days(-6), createdAtTimestamp: days(-2), get updatedAtTimestamp() { return new Date(Date.now() - 6e5 - Math.random() * 1e3).toISOString(); } },
      // A real time: 02:43 UTC is the evening before in the Americas, like the real approval.
      { eventId: 'sa-1', eventCode: 'SA', eventTimestamp: `${days(-6).slice(0, 10)}T02:43:10.000Z`, createdAtTimestamp: days(-6), updatedAtTimestamp: days(-6) },
      { eventId: 'sa-2', eventCode: 'SA', eventTimestamp: `${days(-6).slice(0, 10)}T02:43:10.000Z`, createdAtTimestamp: new Date(Date.parse(days(-6)) + 75).toISOString(), updatedAtTimestamp: new Date(Date.parse(days(-6)) + 75).toISOString() },
    ],
  };
  const i140 = {
    receiptNumber: 'IOE0000000103', formType: 'I-140', formName: 'Immigrant Petition for Alien Workers',
    submissionDate: days(-400).slice(0, 10), updatedAtTimestamp: days(-300), closed: true, notices: [], evidenceRequests: [], addendums: [],
    events: [{ eventCode: 'DA', eventTimestamp: days(-300), createdAtTimestamp: days(-300), updatedAtTimestamp: days(-300) }],
  };
  // Like a delivered card: the status text has its own date, later than the action code's.
  const longDate = (s) => new Date(s).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const status = {
    IOE0000000101: { statusTitle: 'Case Was Received and A Receipt Notice Was Sent', statusText: 'Received. <img src=x onerror="window.__hacked=1"><script>window.__hacked=1</script>', currentActionCode: 'IAF', currentActionCodeDate: i485.events[0].eventTimestamp, jurisdiction: 'NBC', jurisdictionDescription: 'NATIONAL BENEFITS CENTER', historicalCaseStatuses: [] },
    IOE0000000102: { statusTitle: 'Request for Initial Evidence Was Sent', statusText: 'We sent a request.', currentActionCode: 'IK', currentActionCodeDate: days(-6), jurisdiction: 'NBC', jurisdictionDescription: 'NATIONAL BENEFITS CENTER', historicalCaseStatuses: [] },
    IOE0000000103: { statusTitle: 'Case Was Approved', statusText: `On ${longDate(days(-294))}, the Post Office delivered your card.`, currentActionCode: 'DA', currentActionCodeDate: days(-300), jurisdiction: 'TSC', jurisdictionDescription: 'TEXAS SERVICE CENTER', historicalCaseStatuses: [{ statusTitle: 'Case Was Received', date: '11-24-2025 00:00:00' }] },
  };
  const docs = {
    IOE0000000101: [
      { fileName: 'Appointment Scheduled.pdf', type: 'Appointment Scheduled', createDate: noticeTime.replace('Z', '+0000'), sourceType: 'USCIS Generated' },
      { fileName: 'IOE0000000101-part1.tif', type: 'G-28', createDate: days(-30).replace('Z', '+0000'), sourceType: 'Applicant Provided' },
      { fileName: 'IOE0000000101-part2.tif', type: 'Other', createDate: days(-30).replace('Z', '+0000'), sourceType: 'Applicant Provided' },
    ],
  };
  const json = (data, statusCode = 200) => ({ status: statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

  const route = (url) => {
    const { pathname } = new URL(url);
    state.requests.push(pathname);
    if (pathname === '/') return { body: '<!doctype html><title>USCIS test</title><h1>Fake USCIS home</h1>' };
    if (!state.signedIn) {
      if (pathname === '/account/applicant') return { status: 302, headers: { Location: 'https://my.uscis.gov/authenticate/saml/init' } };
      if (pathname.startsWith('/account/') || pathname.startsWith('/secure-messaging/')) return json({ error: 'unauthorized' }, 401);
      return { status: 404, body: 'not found' };
    }
    // Seen on the real site in December 2026: signed-in accounts without cases go to a welcome page.
    if (pathname === '/accounts/onboarding') return { body: '<!doctype html><title>USCIS Account - Onboarding</title><h1>Welcome To Your USCIS Account</h1>' };
    if (pathname === '/accounts/applicant') return { body: '<!doctype html><title>USCIS Account - Applicant Home</title><div id="app"></div>' };
    if (pathname === '/accounts/check-user-role') return json({ userRole: 'applicant', email: 'test@example.com', hasProfile: true });
    if (pathname === '/accounts/accounts-data/api/cases') return state.newSite && state.linked ? json({ data: [{ ...i485, concurrentCases: [{ ...i765, updatedAtTimestamp: state.i765Changed }] }, i140] }) : json({ data: null, error: { developerMessage: 'response was empty' } }, 404);
    if (pathname === '/account/case-service/api/cases' && !state.sessionReady) return { status: 302, headers: { Location: 'https://my.uscis.gov/oidc/login' } };
    if (pathname === '/account/applicant' && !state.linked) return { status: 302, headers: { Location: 'https://my.uscis.gov/accounts/onboarding' } };
    if (pathname === '/account/applicant' && state.newSite) return { status: 302, headers: { Location: 'https://my.uscis.gov/accounts/applicant' } };
    if (pathname === '/account/applicant') {
      const cards = { cases: [{ ...i485, updatedAtTimestamp: undefined, concurrentCases: [{ ...i765, updatedAtTimestamp: state.i765Changed }] }] };
      return { body: `<!doctype html><script type="application/json" class="js-react-on-rails-component" data-component-name="CaseCardsApp">${JSON.stringify(cards)}</script>` };
    }
    if (pathname === '/account/case-service/api/cases') return json({ data: state.linked && !state.newSite ? [i140] : [] });
    let m;
    if ((m = pathname.match(/^\/account\/case-service\/api\/cases\/(IOE\d+)$/))) return json({ data: { IOE0000000101: i485, IOE0000000102: { ...i765, updatedAtTimestamp: state.i765Changed }, IOE0000000103: i140 }[m[1]] });
    if ((m = pathname.match(/^\/account\/case-service\/api\/case_status\/(IOE\d+)$/))) return json({ data: { receiptNumber: m[1], ...status[m[1]] } });
    if ((m = pathname.match(/^\/account\/case-service\/api\/cases\/(IOE\d+)\/documents$/))) return json({ data: docs[m[1]] || [] });
    if (pathname.match(/\/processing_times\//)) return { status: 204 };
    if ((m = pathname.match(/^\/secure-messaging\/api\/case-service\/receipt_info\/(IOE\d+)$/))) {
      return json(m[1] === 'IOE0000000102' ? { data: { receipt_details: { form: 'I-765', subtype: '147-C9', onpt: 0, milnatz: 0, location: 'NBC' } } } : { data: null });
    }
    return { status: 404, body: 'not found' };
  };
  return { state, route };
}
