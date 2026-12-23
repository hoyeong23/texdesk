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
  ['textmate', 'TextMate', 'light'],
  ['eclipse', 'Eclipse', 'light'],
  ['chrome', 'Chrome', 'light'],
  ['clouds', 'Clouds', 'light'],
  ['crimson-editor', 'Crimson Editor', 'light'],
  ['dawn', 'Dawn', 'light'],
  ['dreamweaver', 'Dreamweaver', 'light'],
  ['xcode', 'Xcode', 'light'],
  ['tomorrow', 'Tomorrow', 'light'],
  ['kuroir', 'Kuroir', 'light'],
  ['katzenmilch', 'KatzenMilch', 'light'],
  ['iplastic', 'IPlastic', 'light'],
  ['sqlserver', 'SQL Server', 'light'],
  ['one-dark', 'One Dark', 'dark'],
  ['dracula', 'Dracula', 'dark'],
  ['monokai', 'Monokai', 'dark'],
  ['nord', 'Nord', 'dark'],
  ['solarized-dark', 'Solarized Dark', 'dark'],
  ['tokyo-night', 'Tokyo Night', 'dark'],
  ['cobalt', 'Cobalt', 'dark'],
  ['ambiance', 'Ambiance', 'dark'],
  ['chaos', 'Chaos', 'dark'],
  ['clouds-midnight', 'Clouds Midnight', 'dark'],
  ['gob', 'Gob', 'dark'],
  ['gruvbox', 'Gruvbox Dark', 'dark'],
  ['idle-fingers', 'idle Fingers', 'dark'],
  ['kr-theme', 'krTheme', 'dark'],
  ['merbivore', 'Merbivore', 'dark'],
  ['merbivore-soft', 'Merbivore Soft', 'dark'],
  ['mono-industrial', 'Mono Industrial', 'dark'],
  ['pastel-on-dark', 'Pastel on Dark', 'dark'],
  ['terminal', 'Terminal', 'dark'],
  ['tomorrow-night', 'Tomorrow Night', 'dark'],
  ['tomorrow-night-blue', 'Tomorrow Night Blue', 'dark'],
  ['tomorrow-night-bright', 'Tomorrow Night Bright', 'dark'],
  ['tomorrow-night-eighties', 'Tomorrow Night 80s', 'dark'],
  ['twilight', 'Twilight', 'dark'],
  ['vibrant-ink', 'Vibrant Ink', 'dark'],
];

/** Editor typefaces: [id, name, font stack]. They come from the reader's own computer; the stack ends in the default for those who lack one. */
export const EDITOR_FONTS = [
  ['default', null, null],
  ['consolas', 'Consolas', 'Consolas'],
  ['cascadia', 'Cascadia Code', '"Cascadia Code", "Cascadia Mono"'],
  ['d2coding', 'D2Coding', 'D2Coding, "D2 coding"'],
  ['menlo', 'Menlo / Monaco', 'Menlo, Monaco'],
  ['fira', 'Fira Code', '"Fira Code"'],
  ['source', 'Source Code Pro', '"Source Code Pro"'],
  ['courier', 'Courier New', '"Courier New"'],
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
  const font = EDITOR_FONTS.find(([id]) => id === readSetting('texdesk.editorFont', 'default'));
  if (font && font[2]) root.style.setProperty('--editor-font', `${font[2]}, var(--mono)`); else root.style.removeProperty('--editor-font');
  root.style.setProperty('--editor-line-height', String(Number(readSetting('texdesk.lineHeight', 1.6)) || 1.6));
}

media.addEventListener('change', applyTheme);
