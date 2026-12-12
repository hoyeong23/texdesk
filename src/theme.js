// Light/dark theme, editor colour scheme and editor font size, driven by attributes and CSS variables on <html>.

import { readSetting } from './util.js';

const media = window.matchMedia('(prefers-color-scheme: dark)');

/** Editor colour schemes: [id, name, tone]. The colours themselves are in css/app.css. 'default' follows the app theme. */
export const EDITOR_THEMES = [
  ['default', null, null],
  ['github-light', 'GitHub Light', 'light'],
  ['solarized-light', 'Solarized Light', 'light'],
  ['gruvbox-light', 'Gruvbox Light', 'light'],
  ['paper', null, 'light'],
  ['one-dark', 'One Dark', 'dark'],
  ['dracula', 'Dracula', 'dark'],
  ['monokai', 'Monokai', 'dark'],
  ['nord', 'Nord', 'dark'],
  ['solarized-dark', 'Solarized Dark', 'dark'],
  ['tokyo-night', 'Tokyo Night', 'dark'],
];

export function applyTheme() {
  const root = document.documentElement;
  const choice = readSetting('texdesk.theme', 'auto');
  const dark = choice === 'dark' || (choice === 'auto' && media.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  const scheme = EDITOR_THEMES.find(([id]) => id === readSetting('texdesk.editorTheme', 'default')) || EDITOR_THEMES[0];
  if (scheme[2]) {
    root.dataset.editorTheme = scheme[0];
    root.dataset.editorTone = scheme[2];
  } else {
    delete root.dataset.editorTheme;
    delete root.dataset.editorTone;
  }
  root.style.setProperty('--editor-font-size', `${readSetting('texdesk.fontSize', 14)}px`);
}

media.addEventListener('change', applyTheme);
