// The icons of the plugin pages: one source of their paths. Each icon is the design's svg of its name, a 16 by 16 box with the stroke
// currentColor, width 1.6 and round caps and joins (settings-36 design, button component). A name that is not defined is refused.
const ICONS = {
  plus: "M8 3v10M3 8h10",
};

const ESCAPE = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeText = (text) => text.replace(/[&<>"]/g, (character) => ESCAPE[character]);

/** The svg of the icon with the name, as markup. */
export function iconSvg(name) {
  if (!Object.hasOwn(ICONS, name)) throw new Error(`icon ${name} is not defined`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}

/** The content of a button with the icon before its label, as the design's button component draws it. */
export function iconButtonContent(name, label) {
  return `${iconSvg(name)}<span>${escapeText(label)}</span>`;
}
