/**
 * NfcRelay.js
 * Handles auth, theme selection, and template rendering.
 * No sheet access here; all data assembly is in Main.js.
 */

// Template variables stored globally so Include() can pass them to subtemplates.
// Apps Script executions are isolated per request.
var _tplData, _tplTheme, _tplIsDark;

/**
 * Loads an HTML partial by filename, evaluates it as a template, and returns its content.
 * Passes data/theme/isDark globals so scriptlets in component files are resolved.
 * Called from templates via <?!= Include('FileName') ?>.
 *
 * @param {string} filename file name without .html extension
 * @returns {string}
 */
function Include(filename) {
  const tmpl    = HtmlService.createTemplateFromFile(filename);
  tmpl.data     = _tplData;
  tmpl.theme    = _tplTheme;
  tmpl.isDark   = _tplIsDark;
  return tmpl.evaluate().getContent();
}

/**
 * Returns a random theme name.
 *
 * @returns {string}
 */
function PickTheme() {
  const themes = ['Default', 'SoftPurple', 'Matcha', 'Gummy'];
  return themes[Math.floor(Math.random() * themes.length)];
}

/**
 * Reads Office and Home auth tokens from Script Properties.
 *
 * @returns {{ Office: string|null, Home: string|null }}
 */
function GetTokens() {
  const props = PropertiesService.getScriptProperties();
  return {
    Office: props.getProperty('TOKEN_OFFICE'),
    Home:   props.getProperty('TOKEN_HOME'),
  };
}

/**
 * Evaluates a template and wraps it with standard title and frame options.
 *
 * @param {GoogleAppsScript.HTML.HtmlTemplate} template
 * @returns {GoogleAppsScript.HTML.HtmlOutput}
 */
function _renderPage(template) {
  return template.evaluate()
    .setTitle('Office Day Tracker')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Phone models that get the BW (grayscale) theme, from the BW_MODELS script property.
 * Kept out of the code because the repo is public.
 * @returns {string[]}
 */
function _bwModels() {
  return (PropertiesService.getScriptProperties().getProperty('BW_MODELS') || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * Apps Script HTTP GET handler.
 * Validates the token, picks theme and dark mode, and returns the rendered page.
 * Renders the unauth card on token mismatch and the fatal card on any uncaught error.
 *
 * @param {GoogleAppsScript.Events.DoGet} e
 * @param {string} e.parameter.key 'Office' or 'Home'
 * @param {string} e.parameter.token auth token
 * @param {string} [e.parameter.theme] overrides random theme selection
 * @param {string} [e.parameter.dark] '1' for dark; omit (or any other value) for light (the default)
 * @param {string} [e.parameter.whoami] '1' shows the device details the browser reports
 * @param {string} [e.parameter.mode] 'json' routes to the Pi bridge API (HandleJsonRequest)
 * @returns {GoogleAppsScript.HTML.HtmlOutput|GoogleAppsScript.Content.TextOutput}
 */
function doGet(e) {
  // Pi bridge JSON API (own token, read only); see PiApi.js.
  if (e.parameter.mode === 'json') return HandleJsonRequest(e);

  const key    = e.parameter.key;
  const token  = e.parameter.token;
  const tokens = GetTokens();

  const theme  = e.parameter.theme  || PickTheme();
  // Default to light mode; only ?dark=1 forces dark. The in-page toggle still switches at runtime.
  const isDark = e.parameter.dark === '1';

  _tplTheme  = theme;
  _tplIsDark = isDark;

  const template  = HtmlService.createTemplateFromFile('Index');
  template.theme  = theme;
  template.isDark = isDark;

  if (!tokens[key] || tokens[key] !== token) {
    _tplData = { status: 'unauth' };
    template.data = _tplData;
    console.log('doGet: unauth — key:', key);
    return _renderPage(template);
  }

  try {
    template.data = BuildPageData(key);
  } catch (e) {
    console.log('Unhandled error:', e.message);
    template.data = { status: 'fatal', errorMessage: e.message };
  }
  // ?whoami=1: the page shows what the browser reports about the device (for the BW phone rule).
  if (e.parameter.whoami === '1') template.data = Object.assign({}, template.data, { whoami: true });
  // Phones listed in the BW_MODELS script property (comma separated phone model names) switch to the
  // BW theme in the browser. An explicit ?theme= in the address always wins.
  const bwModels = e.parameter.theme ? [] : _bwModels();
  if (bwModels.length && theme !== 'BW') template.data = Object.assign({}, template.data, { bwModels });
  _tplData = template.data;
  console.log('doGet: status =', _tplData.status, JSON.stringify(_tplData));

  // Late December: schedule next year's tab in the background (never blocks or fails the page).
  MaybeStartYearRollover();

  return _renderPage(template);
}
