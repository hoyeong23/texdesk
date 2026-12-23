// Vim and Emacs keys, loaded only by people who choose them. The CodeMirror packages these build on must be the very
// same modules the editor uses, so every '@codemirror/*' import is redirected to ../lib/vendor.js (see "build" in package.json).
// The Emacs package marks the calls that fill its table of keys as free of side effects; without --ignore-annotations they are dropped.
export { vim } from '@replit/codemirror-vim';
export { emacs } from '@replit/codemirror-emacs';
