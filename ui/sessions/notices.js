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

/**
 * The notices of the sessions of a section: add(notice) gives the card the notice of the tracker with core.notices.add, and answered({tab})
 * closes the waiting notice of the tab with core.notices.close when its wait ends, so the card and the toast no longer ask for an answer
 * that the person gave. A notice that is no longer shown, such as one that the person closed, needs no close. report receives the other
 * errors.
 */
export function createSessionNotices(call, report) {
  const waiting = new Map();
  return {
    add(notice) {
      const sent = call("core.notices.add", sessionNotice(notice))
        .then((reply) => (typeof reply === "string" ? reply : reply?.id ?? null))
        .catch((error) => {
          report(error);
          return null;
        });
      if (notice.reason === "waiting") waiting.set(notice.tab, sent);
      return sent;
    },
    async answered({ tab }) {
      const sent = waiting.get(tab);
      if (sent === undefined) return;
      waiting.delete(tab);
      const id = await sent;
      if (typeof id !== "string") return;
      try {
        await call("core.notices.close", { id });
      } catch (error) {
        if (!/is not shown/u.test(error?.message ?? "")) report(error);
      }
    },
  };
}
