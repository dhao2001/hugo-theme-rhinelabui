import type { BootOptions } from "../shared/contract";

export const escapeHTML = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

const paths = `<path d="M156 75C127 48 103 15 70 15C37 15 15 39 15 70S38 128 70 128C103 128 127 96 176 52M155 75C182 99 208 128 240 128C273 128 295 105 295 73S273 15 240 15C221 15 207 23 192 38" fill="none" stroke="currentColor" stroke-width="26"/><path d="M44 70h50M69 45v50M219 70h44" fill="none" stroke="currentColor" stroke-width="15"/>`;

export function logo(brand: BootOptions["brand"]) {
  return `<svg viewBox="0 0 310 185" aria-label="${escapeHTML(brand.name)}" role="img">${paths}<text x="20" y="174" textLength="270" lengthAdjust="spacing" font-size="16" font-weight="700">${escapeHTML(brand.name)}</text></svg>`;
}

// The original continuous Bezier contour, animated with moving draw/erase ends.
export const bootMarkContour = "M295 73C295 41 273 15 240 15C221 15 207 23 192 38C186 43 181 47 176 52C127 96 103 128 70 128C38 128 15 101 15 70C15 39 37 15 70 15C103 15 127 48 156 75C182 99 208 128 240 128C273 128 295 105 295 73Z";

export function brandHeading(brand: BootOptions["brand"]) {
  const analysisPositions = [2, 28, 55, 81, 103, 129, 154, 166];
  const system = brand.system === "ANALYSIS"
    ? `<span class="rl-boot-brand-analysis" role="img" aria-label="ANALYSIS">${[...brand.system].map((letter, i) => `<span aria-hidden="true" style="left:${analysisPositions[i]}px">${letter}</span>`).join("")}</span>`
    : `<span>${escapeHTML(brand.system)}</span>`;
  return `<h1>${escapeHTML(brand.name)}</h1><div>${escapeHTML(brand.tagline)}</div><p>${system} <b>${escapeHTML(brand.systemMark)}</b></p>`;
}
