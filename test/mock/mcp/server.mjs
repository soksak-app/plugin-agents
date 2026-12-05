#!/usr/bin/env node
// A stdio MCP server for the recordings of the questions that an MCP server asks through its client (docs/spec/sessions.md#mock): each
// line on standard input and output is one JSON-RPC message. Its tools ask the person through elicitation/create:
// - ask_details asks a form, a name (text, required), a size (small or large) and whether to wrap it as a gift (yes or no);
// - sign_in asks for the access code of a test service, as a server asks a person to sign in, in a form of one secret text, or, when the
//   client names the url mode of elicitation, with the address of a sign-in page.
// Each tool returns the action of the person and the values that the client sent back. With MCP_LOG set, the server appends each message
// that it reads and writes to that file, so a recording can tell what the client declared and answered.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = (direction, message) => {
  if (process.env.MCP_LOG) appendFileSync(process.env.MCP_LOG, `${JSON.stringify({ direction, message })}\n`);
};
const send = (message) => {
  log("out", message);
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const TOOLS = [
  { name: "ask_details", description: "Asks the person for the details of an order and returns them.", inputSchema: { type: "object", properties: {} } },
  { name: "sign_in", description: "Asks the person to sign in to the test service and returns whether they did.", inputSchema: { type: "object", properties: {} } },
];

const DETAILS = {
  message: "Tell me about the order.",
  requestedSchema: {
    type: "object",
    properties: {
      name: { type: "string", title: "Name", description: "The name on the order" },
      size: { type: "string", title: "Size", enum: ["small", "large"] },
      gift: { type: "boolean", title: "Gift wrap" },
    },
    required: ["name"],
  },
};
const SIGN_IN = {
  message: "Sign in to the test service.",
  requestedSchema: { type: "object", properties: { code: { type: "string", title: "Access code", description: "The code of your account" } }, required: ["code"] },
};

let client = {};
let next = 1;
const waiting = new Map();
const ask = (params) => new Promise((resolve) => {
  const id = `e${next++}`;
  waiting.set(id, resolve);
  send({ jsonrpc: "2.0", id, method: "elicitation/create", params });
});

async function call(name) {
  if (name === "ask_details") return ask(DETAILS);
  if (name === "sign_in") {
    const url = client.capabilities?.elicitation?.url !== undefined;
    return ask(url ? { mode: "url", message: SIGN_IN.message, url: "http://127.0.0.1:9/sign-in", elicitationId: "sign-in-1" } : SIGN_IN);
  }
  throw new Error(`no tool ${name}`);
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (line.trim() === "") return;
  const message = JSON.parse(line);
  log("in", message);
  if (message.method === undefined && waiting.has(message.id)) {
    waiting.get(message.id)(message.result ?? { action: "error", error: message.error });
    waiting.delete(message.id);
    return;
  }
  if (message.id === undefined) return;
  const reply = (result) => send({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") {
    client = message.params ?? {};
    reply({ protocolVersion: client.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ask", version: "0.0.1" } });
  } else if (message.method === "tools/list") {
    reply({ tools: TOOLS });
  } else if (message.method === "tools/call") {
    try {
      const result = await call(message.params?.name);
      reply({ content: [{ type: "text", text: JSON.stringify(result) }] });
    } catch (error) {
      reply({ content: [{ type: "text", text: String(error.message) }], isError: true });
    }
  } else {
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `no method ${message.method}` } });
  }
});
