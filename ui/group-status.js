// The status agents.groups of a page (A77, docs/spec/makers.md#status). The value is the sorted identifiers of the maker groups that the page
// last read from the stored key groups or stored in a listing, and null before its first publish. Each page registers its own status, so
// the value of a surface is the groups of that page. Subscribers receive a value only when its identifiers differ from the last one.
export const GROUP_STATUS = "agents.groups";

export function createGroupStatus() {
  let value = null;
  const subscribers = new Set();
  return {
    read: () => value,
    subscribe(fn) {
      subscribers.add(fn);
      return () => { subscribers.delete(fn); };
    },
    publish(groups) {
      const next = Object.keys(groups).sort();
      if (value !== null && next.length === value.length && next.every((id, index) => id === value[index])) return;
      value = next;
      for (const fn of subscribers) fn(value);
    },
  };
}
