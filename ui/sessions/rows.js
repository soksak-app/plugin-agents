// The session rows of the running agents tree and the status agents.session.list (docs/spec/sessions.md#rows). A tab row whose tab runs
// a session that the tracker follows is named by the title of the session and shows the state of the session at its end; another row
// keeps the name of its program and shows the program state.

// The text at the end of a row for each state of a session.
export const STATE_LABELS = { waiting: "응답 필요", working: "작업 중", failed: "오류", unread: "새 응답", idle: "" };

// A title is the last segment of a path of the tree library, so a slash in it is drawn as the division slash.
const label = (title) => title.replaceAll("/", "∕");

/** The tree with each tab node of a followed session named by its title; row(tab) gives the session row of a tab or null. */
export function decorateTree(tree, row) {
  return tree.map((node) => {
    if (Array.isArray(node.children)) return { ...node, children: decorateTree(node.children, row) };
    if (node.kind !== "tab") return node;
    const session = row(node.id);
    if (session === null) return node;
    return { ...node, agent: node.name, name: typeof session.title === "string" && session.title !== "" ? label(session.title) : node.name, session };
  });
}

/** The text at the end of a row: the state of its session, or the program state of a CLI without one. */
export function rowDetail(node) {
  if (node.session !== undefined && node.session !== null) return STATE_LABELS[node.session.state] || null;
  return node.program?.state ?? null;
}

/**
 * The value of the status agents.session.list: the rows of the followed sessions, each with input and wait, the input line ({text}) and
 * the identity of the question box ({kind, title, question}) that the screen of its tab shows, as inputs gives them, else null.
 */
export function sessionStatus(rows, inputs = null) {
  return rows.filter((row) => row !== null).map((row) => ({
    tab: row.tab,
    kind: row.kind,
    session: row.session,
    title: row.title,
    titleFallback: row.titleFallback ?? null,
    subtitle: row.subtitle,
    state: row.state,
    cwd: row.cwd,
    branch: row.branch,
    prs: row.prs,
    unread: row.unread,
    last: row.last,
    error: row.error,
    input: inputs?.get(row.tab)?.input ?? null,
    wait: inputs?.get(row.tab)?.wait ?? null,
  }));
}
