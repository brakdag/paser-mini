/** Characters of the LaTeX commands that models write in plain text, such as `$\rightarrow$`. */
/** @type {Record<string, string>} */
const SYMBOLS = {
  // Arrows
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  Leftrightarrow: "⇔",
  mapsto: "↦",
  uparrow: "↑",
  downarrow: "↓",
  Uparrow: "⇑",
  Downarrow: "⇓",
  updownarrow: "↕",
  Updownarrow: "⇕",
  // Set theory
  in: "∈",
  notin: "∉",
  subset: "⊂",
  supset: "⊃",
  subseteq: "⊆",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  varnothing: "∅",
  // Logic
  forall: "∀",
  exists: "∃",
  nexists: "∄",
  neg: "¬",
  land: "∧",
  lor: "∨",
  oplus: "⊕",
  otimes: "⊗",
  // Relations
  leq: "≤",
  geq: "≥",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  cong: "≅",
  propto: "∝",
  // Calculus / Algebra
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  sum: "Σ",
  prod: "Π",
  int: "∫",
  oint: "∮",
  pm: "±",
  mp: "∓",
  times: "×",
  div: "÷",
  cdot: "·",
  // Ellipsis
  cdots: "⋯",
  ldots: "…",
  vdots: "⋮",
  ddots: "⋱",
  // Greek lowercase
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ϵ",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "ϕ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  // Greek uppercase
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  // Special
  hbar: "ℏ",
  ell: "ℓ",
  Re: "ℜ",
  Im: "ℑ",
  aleph: "ℵ",
};

/**
 * Replaces the LaTeX symbols of a text. Commands that are not in the list stay as they are.
 * @param {string} text - Text without code.
 * @returns {string} The same text with Unicode symbols.
 */
export default function latexSymbols(text) {
  return text
    .replace(/\$\\sqrt\{([^{}$]+)\}\$/g, (_, body) => (/^\w+$/.test(body) ? `√${body}` : `√(${body})`))
    .replace(/\$\\([A-Za-z]+)\$/g, (command, name) => (Object.hasOwn(SYMBOLS, name) ? SYMBOLS[name] : command));
}
