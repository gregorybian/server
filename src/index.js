// Google Tasks MCP connector on Cloudflare Workers.
// One tool: create_task. The MCP endpoint lives at /mcp/<MCP_PATH_SECRET>.
//
// Secrets (set with `npx wrangler secret put NAME`):
//   MCP_PATH_SECRET       long random string; part of the connector URL
//   GOOGLE_CLIENT_ID      from your Google Cloud OAuth client
//   GOOGLE_CLIENT_SECRET  from your Google Cloud OAuth client
//   GOOGLE_REFRESH_TOKEN  from get_token.py

const SERVER_INFO = { name: "google-tasks", version: "1.0.0" };

const TOOLS = [
  {
    name: "create_task",
    description:
      "Create a task in the user's default Google Tasks list. Use when the user asks to add/create a Google Task, to-do or reminder.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short task name." },
        notes: { type: "string", description: "Optional details." },
        due_date: {
          type: "string",
          description:
            "Optional due date as YYYY-MM-DD. Work out relative dates ('Friday', 'tomorrow') from today's date. Google Tasks stores the date only, not a time.",
        },
      },
      required: ["title"],
    },
  },
];

let cachedToken = null; // { token, expires }

async function getAccessToken(env) {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google sign-in failed: ${data.error || res.status} ${data.error_description || ""}`.trim());
  cachedToken = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

async function createTask(env, args) {
  const title = (args.title || "").trim();
  if (!title) throw new Error("title is required");
  const body = { title };
  if (args.notes) body.notes = args.notes;
  if (args.due_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.due_date) || isNaN(Date.parse(args.due_date)))
      throw new Error("due_date must be YYYY-MM-DD");
    body.due = `${args.due_date}T00:00:00.000Z`;
  }
  const token = await getAccessToken(env);
  const res = await fetch("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google Tasks error: ${data.error?.message || res.status}`);
  return `Created "${data.title}"` + (args.due_date ? ` due ${args.due_date}` : "");
}

async function handleRpc(env, msg) {
  const { id, method, params = {} } = msg;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

  if (id === undefined || id === null) return null; // notification: no reply

  switch (method) {
    case "initialize":
      return ok({
        protocolVersion: params.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      if (params.name !== "create_task") return fail(-32602, `Unknown tool: ${params.name}`);
      try {
        const text = await createTask(env, params.arguments || {});
        return ok({ content: [{ type: "text", text }] });
      } catch (e) {
        return ok({ content: [{ type: "text", text: String(e.message || e) }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

const HOME = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Personal Tasks Connector</title></head>
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5">
<h1>Personal Tasks Connector</h1>
<p>A private tool that lets its owner's AI assistant add tasks to the owner's own Google Tasks list. It is not offered to the public.</p>
<p><a href="/privacy">Privacy policy</a></p></body></html>`;

const PRIVACY = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy Policy</title></head>
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5">
<h1>Privacy Policy</h1>
<p>This connector is used only by its owner. It uses the Google Tasks API solely to create tasks in the owner's own task list when the owner asks.</p>
<p>It does not read, store, sell or share any Google user data. Task details are sent directly to Google Tasks and are not kept by this service. No data is used for advertising or transferred to third parties.</p>
<p>Access can be revoked at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
</body></html>`;

const html = (body) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") return html(HOME);
    if (url.pathname === "/privacy") return html(PRIVACY);

    if (!env.MCP_PATH_SECRET || url.pathname !== `/mcp/${env.MCP_PATH_SECRET}`)
      return new Response("Not found", { status: 404 });

    if (request.method !== "POST")
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });

    let payload;
    try {
      payload = await request.json();
    } catch {
      return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
    }

    const msgs = Array.isArray(payload) ? payload : [payload];
    const replies = (await Promise.all(msgs.map((m) => handleRpc(env, m)))).filter(Boolean);

    if (replies.length === 0) return new Response(null, { status: 202 });
    return Response.json(Array.isArray(payload) ? replies : replies[0]);
  },
};
