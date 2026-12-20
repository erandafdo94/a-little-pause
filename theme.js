// Applies the chosen theme (dark, light or system) to this page and follows changes from other pages.
// The HTML starts as data-theme="dark", the default, so there is no flash before this runs.
export const THEMES = ['dark', 'light', 'system'];
const apply = theme => { document.documentElement.dataset.theme = THEMES.includes(theme) ? theme : 'dark'; };
export async function loadTheme() {
  try { apply((await chrome.storage.local.get('theme')).theme); } catch {}
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.theme) apply(changes.theme.newValue); });
}
export async function setTheme(theme) {
  apply(theme);
  await chrome.storage.local.set({theme});
}
loadTheme();
