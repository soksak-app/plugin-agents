// The maker group of the fixture (docs/spec/makers.md#export): one group with one Claude agent, whose definition is plugin/agents/expert.md.
export function group() {
  return {
    id: "fixture",
    name: "Fixture",
    plugin: "plugin",
    clis: ["claude"],
    agents: [{ name: "Fixture Expert", path: "agents/expert.md", cli: "claude" }],
    variables: {},
    folders: ["fixture/"],
    rules: [],
  };
}
