// The notices of the followed sessions (docs/spec/sessions.md#notices): when a session whose tab is hidden starts to wait for the person or
// ends its turn, the section gives the card of the tab a notice with core.notices.add, which the host also posts as a system notification,
// and whose action shows the tab.

const TEXTS = { waiting: "응답이 필요해요.", turn: "턴을 마쳤어요." };
const KINDS = { waiting: "warning", turn: "info" };
// A notice title holds at most 120 characters.
const TITLE = 120;

/** The parameters of core.notices.add for a notice {tab, card, kind, reason, title} of the tracker; a session without a title is named by its kind. */
export function sessionNotice({ tab, card, kind: agent, reason, title }) {
  if (!Object.hasOwn(TEXTS, reason)) throw new Error(`a session notice has no reason ${reason}`);
  const name = typeof title === "string" && title.trim() !== "" ? title.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ") : agent;
  return {
    card,
    kind: KINDS[reason],
    title: name.length > TITLE ? `${name.slice(0, TITLE - 1)}…` : name,
    text: TEXTS[reason],
    system: true,
    action: { label: "탭 보기", command: "agents.running.select", params: { tab } },
  };
}
