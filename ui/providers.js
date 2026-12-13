// Generated from accounts.providers of plugin.json by scripts/build-providers.mjs. Do not edit: change the declaration and run the script.
export const PROVIDERS = {
  "mesh-claude": { label: "AI Mesh (Claude Code)", interface: "claude", base: "https://ai-mesh.24x365.online" },
  "mesh-codex": { label: "AI Mesh (Codex)", interface: "codex", base: "https://ai-mesh.24x365.online" },
  "claude-api": { label: "Claude API", interface: "claude", base: "https://api.anthropic.com", models: [{"alias":"opus","model":"claude-opus-5-5"},{"alias":"sonnet","model":"claude-sonnet-5-5"},{"alias":"haiku","model":"claude-haiku-5-5"},{"alias":"fast","model":"claude-haiku-5-5"}] },
  "glm": { label: "GLM (Claude Code)", interface: "claude", base: "https://api.z.ai/api/anthropic", models: [{"alias":"opus","model":"glm-5.4"},{"alias":"sonnet","model":"glm-5.4"},{"alias":"haiku","model":"glm-5.3-flash"},{"alias":"fast","model":"glm-5.3-flash"}] },
};
