// Clicking the icon opens the dashboard on my.uscis.gov, the only site this extension can access.
// It loads the latest dashboard from the project's website, and uses the copy in this folder if that fails.
const HOME = 'https://my.uscis.gov/';
const LATEST = '@SITE@dashboard.js';
const waiting = new Set();

const loadLatest = (src) => new Promise((done) => {
  const script = document.createElement('script');
  script.src = src + '?t=' + Date.now();
  script.onload = () => done(true);
  script.onerror = () => { script.remove(); done(false); };
  document.head.append(script);
});

const show = async (tabId) => {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: loadLatest, args: [LATEST] });
    if (result) return;
  } catch (error) {
    console.warn('The latest dashboard could not load', error);
  }
  chrome.scripting.executeScript({ target: { tabId }, files: ['dashboard.js'], world: 'MAIN' })
    .catch((error) => console.warn('The dashboard could not open', error));
};

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url && tab.url.startsWith(HOME)) {
    show(tab.id);
    return;
  }
  const opened = await chrome.tabs.create({ url: HOME });
  waiting.add(opened.id);
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== 'complete' || !waiting.has(tabId) || !(tab.url || '').startsWith(HOME)) return;
  waiting.delete(tabId);
  show(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => waiting.delete(tabId));
