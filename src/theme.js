// Light/dark theme and editor font size, driven by CSS variables on <html>.

import { readSetting } from './util.js';

const media = window.matchMedia('(prefers-color-scheme: dark)');

export function applyTheme() {
  const choice = readSetting('texdesk.theme', 'auto');
  const dark = choice === 'dark' || (choice === 'auto' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--editor-font-size', `${readSetting('texdesk.fontSize', 14)}px`);
}

media.addEventListener('change', applyTheme);
