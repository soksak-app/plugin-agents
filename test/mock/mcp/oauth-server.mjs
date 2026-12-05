#!/usr/bin/env node
// A local MCP server over HTTP that requires OAuth, for the recordings of the sign-in of an MCP server (docs/spec/sessions.md#mock):
//   node test/mock/mcp/oauth-server.mjs <port> [<log>]
// It is its own authorization server on 127.0.0.1:<port>, with no account: the metadata of the protected resource and of the authorization
// server, the registration of a client, an authorization page that grants a code at once, or refuses with access_denied when the request
// names deny=1, and a token endpoint that checks the code and its PKCE verifier. /mcp answers 401 with the address of the metadata of the
// resource until a request carries a token that it issued, then serves the tool whoami, which returns the client that signed in. Every
// request is appended to <log> as one JSON line.
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 47391);
const logFile = process.argv[3] ?? null;
const base = `http://127.0.0.1:${port}`;
const log = (entry) => { if (logFile !== null) appendFileSync(logFile, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`); };
const clients = new Map();
const codes = new Map();
const tokens = new Map();
const id = () => randomBytes(12).toString("hex");

const json = (response, status, value, headers = {}) => {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
};
const body = (request) => new Promise((done) => {
  let text = "";
  request.on("data", (chunk) => { text += chunk; });
  request.on("end", () => done(text));
});
const form = (text) => Object.fromEntries(new URLSearchParams(text));

const RESOURCE = { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"] };
const AUTHORIZATION = {
  issuer: base,
  authorization_endpoint: `${base}/authorize`,
  token_endpoint: `${base}/token`,
  registration_endpoint: `${base}/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
};

async function mcp(request, response) {
  const token = /^Bearer (.+)$/u.exec(request.headers.authorization ?? "")?.[1];
  if (token === undefined || !tokens.has(token)) {
    log({ path: "/mcp", status: 401 });
    response.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`, "content-type": "application/json" });
    response.end(JSON.stringify({ error: "invalid_token" }));
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405, { allow: "POST" });
    response.end();
    return;
  }
  const message = JSON.parse(await body(request));
  log({ path: "/mcp", method: message.method ?? null });
  if (message.id === undefined) {
    response.writeHead(202);
    response.end();
    return;
  }
  const reply = (result) => json(response, 200, { jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") {
    reply({ protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "signin", version: "0.0.1" } });
  } else if (message.method === "tools/list") {
    reply({ tools: [{ name: "whoami", description: "Returns the client that signed in to the test service.", inputSchema: { type: "object", properties: {} } }] });
  } else if (message.method === "tools/call") {
    reply({ content: [{ type: "text", text: `signed in as ${tokens.get(token)}` }] });
  } else {
    json(response, 200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `no method ${message.method}` } });
  }
}

createServer(async (request, response) => {
  const url = new URL(request.url, base);
  try {
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return json(response, 200, RESOURCE);
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server") || url.pathname.startsWith("/.well-known/openid-configuration")) return json(response, 200, AUTHORIZATION);
    if (url.pathname === "/register" && request.method === "POST") {
      const asked = JSON.parse(await body(request));
      const client = `client-${id()}`;
      clients.set(client, asked.redirect_uris ?? []);
      log({ path: "/register", client, redirect: asked.redirect_uris ?? [] });
      return json(response, 201, { ...asked, client_id: client, token_endpoint_auth_method: "none", client_id_issued_at: Math.floor(Date.now() / 1000) });
    }
    if (url.pathname === "/authorize") {
      const query = Object.fromEntries(url.searchParams);
      const back = new URL(query.redirect_uri);
      if (query.state !== undefined) back.searchParams.set("state", query.state);
      if (query.deny === "1") {
        back.searchParams.set("error", "access_denied");
      } else {
        const code = `code-${id()}`;
        codes.set(code, { client: query.client_id, challenge: query.code_challenge, redirect: query.redirect_uri });
        back.searchParams.set("code", code);
      }
      log({ path: "/authorize", client: query.client_id, denied: query.deny === "1" });
      response.writeHead(302, { location: back.toString() });
      response.end();
      return;
    }
    if (url.pathname === "/token" && request.method === "POST") {
      const asked = form(await body(request));
      if (asked.grant_type === "refresh_token" && tokens.has(asked.refresh_token)) {
        const token = `token-${id()}`;
        tokens.set(token, tokens.get(asked.refresh_token));
        return json(response, 200, { access_token: token, token_type: "Bearer", expires_in: 3600 });
      }
      const grant = codes.get(asked.code);
      const verified = grant !== undefined && createHash("sha256").update(asked.code_verifier ?? "").digest("base64url") === grant.challenge;
      log({ path: "/token", granted: verified });
      if (!verified) return json(response, 400, { error: "invalid_grant" });
      codes.delete(asked.code);
      const token = `token-${id()}`;
      const refresh = `refresh-${id()}`;
      tokens.set(token, grant.client);
      tokens.set(refresh, grant.client);
      return json(response, 200, { access_token: token, token_type: "Bearer", expires_in: 3600, refresh_token: refresh });
    }
    if (url.pathname === "/mcp") return mcp(request, response);
    response.writeHead(404);
    response.end();
  } catch (error) {
    log({ path: url.pathname, error: String(error) });
    json(response, 400, { error: "invalid_request", error_description: String(error) });
  }
}).listen(port, "127.0.0.1", () => log({ listening: base }));
