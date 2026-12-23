// The symbol palette: characters to look for, and the LaTeX command each one stands for.

import { t } from './i18n.js';
import { ICONS, clear, el, icon, readSetting, writeSetting } from './util.js';

// "glyph command" pairs. A trailing * marks a command that needs the amssymb package.
const GROUPS = {
  symGreek: 'α alpha β beta γ gamma δ delta ϵ epsilon ε varepsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ϖ varpi ρ rho ϱ varrho σ sigma ς varsigma τ tau υ upsilon ϕ phi φ varphi χ chi ψ psi ω omega '
    + 'Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega',
  symOperators: '× times ÷ div ± pm ∓ mp ⋅ cdot ∗ ast ⋆ star ∘ circ ∙ bullet ⊕ oplus ⊖ ominus ⊗ otimes ⊘ oslash ⊙ odot ∩ cap ∪ cup ⊓ sqcap ⊔ sqcup ∧ wedge ∨ vee ∖ setminus † dagger ‡ ddagger '
    + '∑ sum ∏ prod ∐ coprod ∫ int ∬ iint ∭ iiint ∮ oint ⋂ bigcap ⋃ bigcup ⨁ bigoplus ⨂ bigotimes ∂ partial ∇ nabla √ sqrt{}',
  symRelations: '≤ leq ≥ geq ≪ ll ≫ gg ≠ neq ≈ approx ≡ equiv ∼ sim ≃ simeq ≅ cong ∝ propto ≐ doteq ≜ triangleq* ≺ prec ≻ succ ⪯ preceq ⪰ succeq ⊂ subset ⊃ supset ⊆ subseteq ⊇ supseteq ∈ in ∋ ni ∉ notin '
    + '⊥ perp ∥ parallel ∣ mid ⊢ vdash ⊨ models ≲ lesssim* ≳ gtrsim* ⊊ subsetneq*',
  symArrows: '→ rightarrow ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow ⇔ Leftrightarrow ⟶ longrightarrow ⟵ longleftarrow ⟹ Longrightarrow ⟺ iff ↦ mapsto ⟼ longmapsto ↑ uparrow ↓ downarrow ↕ updownarrow '
    + '⇑ Uparrow ⇓ Downarrow ↗ nearrow ↘ searrow ↙ swarrow ↖ nwarrow ↪ hookrightarrow ↩ hookleftarrow ⇀ rightharpoonup ⇌ rightleftharpoons',
  symLetters: 'ℝ mathbb{R}* ℕ mathbb{N}* ℤ mathbb{Z}* ℚ mathbb{Q}* ℂ mathbb{C}* 𝔼 mathbb{E}* ℙ mathbb{P}* ℒ mathcal{L} 𝒩 mathcal{N} 𝒪 mathcal{O} ℱ mathcal{F} ℋ mathcal{H} 𝒢 mathcal{G} 𝒟 mathcal{D} 𝒳 mathcal{X} ℓ ell ℏ hbar ℜ Re ℑ Im ℵ aleph ℘ wp ı imath ȷ jmath',
  symMisc: '∞ infty ∀ forall ∃ exists ∄ nexists* ¬ neg ∅ emptyset ⌀ varnothing* … ldots ⋯ cdots ⋮ vdots ⋱ ddots ∠ angle △ triangle □ square* ■ blacksquare* ◇ diamond ♯ sharp ♭ flat ′ prime ⊤ top ⊥ bot ∴ therefore* ∵ because* ✓ checkmark* '
    + '⟨ langle ⟩ rangle ⌈ lceil ⌉ rceil ⌊ lfloor ⌋ rfloor ‖ | x̂ hat{} x̄ bar{} x̃ tilde{} x⃗ vec{} ẋ dot{} ẍ ddot{} x͟ underline{}',
};

const SYMBOLS = Object.entries(GROUPS).flatMap(([group, text]) => {
  const parts = text.split(' ');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const needsAms = parts[i + 1].endsWith('*');
    const command = `\\${needsAms ? parts[i + 1].slice(0, -1) : parts[i + 1]}`;
    out.push({ group, glyph: parts[i], command, needsAms });
  }
  return out;
});

/**
 * @param {{onInsert: (command: string) => void, onClose: () => void}} hooks
 * @returns {{el: HTMLElement, focus: () => void}}
 */
export function createSymbolPalette({ onInsert, onClose }) {
  let group = readSetting('texdesk.symbolGroup', 'symGreek');
  if (!GROUPS[group]) group = 'symGreek';
  let recent = readSetting('texdesk.symbolRecent', []);
  if (!Array.isArray(recent)) recent = [];

  const search = el('input', { class: 'input symbol-search', type: 'search', placeholder: t('symSearch'), 'aria-label': t('symSearch'), spellcheck: 'false', autocomplete: 'off', oninput: () => draw() });
  const tabs = el('div', { class: 'tabs', role: 'tablist' });
  const grid = el('div', { class: 'symbol-grid', role: 'group' });

  const insert = (symbol) => {
    recent = [symbol.command, ...recent.filter((command) => command !== symbol.command)].slice(0, 16);
    writeSetting('texdesk.symbolRecent', recent);
    onInsert(symbol.command);
  };

  function draw() {
    const needle = search.value.trim().toLowerCase().replace(/^\\/, '');
    clear(tabs).append(...['symRecent', ...Object.keys(GROUPS)].map((key) => el('button', {
      class: `tab ${!needle && key === group ? 'active' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(!needle && key === group),
      onclick: () => { group = key; search.value = ''; if (GROUPS[key]) writeSetting('texdesk.symbolGroup', key); draw(); },
    }, t(key))));
    let shown;
    if (needle) {
      const starts = (symbol) => (symbol.command.slice(1).toLowerCase().startsWith(needle) ? 0 : 1);
      shown = SYMBOLS.filter((symbol) => symbol.glyph === search.value.trim() || symbol.command.toLowerCase().includes(needle)).sort((a, b) => starts(a) - starts(b));
    } else if (group === 'symRecent') {
      shown = recent.map((command) => SYMBOLS.find((symbol) => symbol.command === command)).filter(Boolean);
    } else {
      shown = SYMBOLS.filter((symbol) => symbol.group === group);
    }
    clear(grid).append(...shown.map((symbol) => el('button', {
      class: 'symbol', type: 'button', title: symbol.needsAms ? `${symbol.command} · ${t('symNeedsAms')}` : symbol.command, 'aria-label': symbol.command,
      onmousedown: (event) => event.preventDefault(), // the cursor stays in the editor, so several can be put in one after another
      onclick: () => insert(symbol),
    }, symbol.glyph)));
    if (!shown.length) grid.append(el('p', { class: 'hint' }, needle ? t('symNone') : t('symRecentEmpty')));
  }

  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); const first = grid.querySelector('.symbol'); if (first) first.click(); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
  });
  draw();
  const root = el('div', { class: 'symbol-palette' },
    el('div', { class: 'symbol-head' }, tabs, search,
      el('button', { class: 'icon-btn', type: 'button', title: t('close'), 'aria-label': t('close'), onclick: onClose }, icon(ICONS.close))),
    grid);
  return { el: root, focus: () => search.focus() };
}
