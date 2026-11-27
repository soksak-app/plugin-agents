// Registers the many-element names of a tree section (A76). Each name is registered as an element whose current elements are the rows of
// the tree that carry the name in dataset.expose, which tree-view.js sets when it draws a row. The binder refuses a name that plugin.json
// does not declare under exposes.element, and reads the elements again at each request, so a row that the tree replaces is not kept.
export function registerTreeElements(exposure, root, names, failed) {
  return Promise.all(names.map((name) => exposure.element(name, () => [...root.querySelectorAll(`[data-expose="${name}"]`)]).catch(failed)));
}
