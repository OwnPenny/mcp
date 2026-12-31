#!/usr/bin/env node
/**
 * @ownpenny/mcp — Official Local Stdio MCP Server for OwnPenny Pro
 *
 * Bridges MCP-compatible AI assistants (Claude Code, Claude Desktop, Antigravity,
 * Cursor, Windsurf, Hermes, etc.) to your running OwnPenny Pro local HTTP bridge
 * on 127.0.0.1 using Bearer token authentication.
 *
 * Zero external dependencies. 100% local — never sends ledger data to the cloud.
 */

import readline from "node:readline";
import http from "node:http";

const SERVER_NAME = "com.ownpenny/mcp";
const SERVER_VERSION = "1.2.0";
const DEFAULT_PORT = 7420;
const REQUEST_TIMEOUT_MS = 10000;

export function getLocalIsoNow() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}`;
}

/**
 * Safe recursive-descent arithmetic evaluator (+, -, *, /, parentheses).
 * Never uses eval() or Function().
 */
export function evalMathExpression(expr) {
  const raw = String(expr ?? "").replace(/,/g, "").trim();
  if (!raw) return 0;
  if (!/^[0-9+\-*/().\s]+$/.test(raw)) {
    throw new Error(`Invalid math expression: "${expr}"`);
  }

  let pos = 0;
  const skipWs = () => {
    while (pos < raw.length && /\s/.test(raw[pos])) pos++;
  };

  function parseExpression() {
    let val = parseTerm();
    while (true) {
      skipWs();
      if (raw[pos] === "+") {
        pos++;
        val += parseTerm();
      } else if (raw[pos] === "-") {
        pos++;
        val -= parseTerm();
      } else {
        break;
      }
    }
    return val;
  }

  function parseTerm() {
    let val = parseFactor();
    while (true) {
      skipWs();
      if (raw[pos] === "*") {
        pos++;
        val *= parseFactor();
      } else if (raw[pos] === "/") {
        pos++;
        const denom = parseFactor();
        if (denom === 0) throw new Error("Division by zero in math expression.");
        val /= denom;
      } else {
        break;
      }
    }
    return val;
  }

  function parseFactor() {
    skipWs();
    if (raw[pos] === "+") {
      pos++;
      return parseFactor();
    }
    if (raw[pos] === "-") {
      pos++;
      return -parseFactor();
    }
    if (raw[pos] === "(") {
      pos++;
      const val = parseExpression();
      skipWs();
      if (raw[pos] !== ")") throw new Error("Unmatched parenthesis in math expression.");
      pos++;
      return val;
    }
    const start = pos;
    let seenDot = false;
    while (pos < raw.length && (/[0-9]/.test(raw[pos]) || (!seenDot && raw[pos] === "."))) {
      if (raw[pos] === ".") seenDot = true;
      pos++;
    }
    if (start === pos) throw new Error(`Unexpected token in math expression at position ${pos}`);
    const num = Number(raw.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Math expression produced non-finite number.");
    return num;
  }

  const result = parseExpression();
  skipWs();
  if (pos !== raw.length) {
    throw new Error(`Unexpected trailing character in math expression at position ${pos}`);
  }
  return Math.round(result * 100) / 100;
}

export const TOOLS = [
  {
    name: "log_transactions",
    description:
      "Log one or more personal expense, income, transfer/refund (OtherIn/OtherOut), or credit card / Pay Later bill settlement transactions into OwnPenny. Automatically resolves saved Source -> Category and Payment Method. Rejects existing IDs — use update_transactions to edit existing entries.",
    annotations: {
      title: "Log Transactions",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        agentName: {
          type: "string",
          description: "Identifier of the calling AI agent (e.g. 'claude-code', 'antigravity', 'cursor', 'hermes')",
        },
        transactions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              timestamp: {
                type: "string",
                description: "Optional local ISO timestamp YYYY-MM-DDTHH:mm (defaults to current local time)",
              },
              amount: {
                type: "number",
                description: "Numeric transaction amount (optional if rawExpression is provided)",
              },
              rawExpression: {
                type: "string",
                description: "Optional inline math expression like '250 + 120 * 2'",
              },
              currency: {
                type: "string",
                description: "Optional currency code (defaults to vault currency, e.g. 'INR' or 'USD')",
              },
              txType: {
                type: "string",
                enum: ["Expense", "Income", "OtherIn", "OtherOut", "BillSettlement"],
                description: "Transaction type (defaults to 'Expense')",
              },
              sourceName: {
                type: "string",
                description: "Merchant, person, or source name (e.g. 'City Bistro', 'Online Store', 'Salary')",
              },
              categoryId: {
                type: "string",
                description: "Optional category ID",
              },
              categoryName: {
                type: "string",
                description: "Optional category name (auto-filled if Source already exists)",
              },
              paymentMethodId: {
                type: "string",
                description: "Optional payment instrument ID",
              },
              paymentMethodName: {
                type: "string",
                description: "Payment method (e.g. 'UPI', 'Google Pay', 'Credit Card', 'Pay Later', 'Cash')",
              },
              fundingMethodId: {
                type: "string",
                description: "Optional ID of the underlying Bank Account, Debit Card, or RuPay Credit Card that funded a UPI payment ('Paid via')",
              },
              fundingMethodName: {
                type: "string",
                description: "Optional name of the underlying Bank Account, Debit Card, or RuPay Credit Card that funded a UPI payment ('Paid via')",
              },
              settlesMethodId: {
                type: "string",
                description: "For BillSettlement only: ID of the Credit Card or Pay Later account being settled",
              },
              settlesMethodName: {
                type: "string",
                description: "For BillSettlement only: name of the Credit Card or Pay Later account being settled",
              },
              notes: {
                type: "string",
                description: "Optional notes or #tags",
              },
            },
            required: ["sourceName"],
          },
        },
      },
      required: ["transactions"],
    },
  },
  {
    name: "update_transactions",
    description:
      "Safely patch one or more existing OwnPenny transactions by ID (e.g. backfill UPI 'Paid via' fundingMethodName/fundingMethodId, fix category, notes, source, or amount). Unspecified fields and original authorship are preserved, and previous values are stored in the Agent Audit Log so 1-click Undo restores prior values without deleting rows.",
    annotations: {
      title: "Update Existing Transactions",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        agentName: {
          type: "string",
          description: "Identifier of the calling AI agent",
        },
        updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Existing transaction ID to patch" },
              timestamp: { type: "string", description: "Optional ISO timestamp YYYY-MM-DDTHH:mm" },
              amount: { type: "number", description: "Optional updated numeric amount" },
              rawExpression: { type: "string", description: "Optional inline math expression" },
              currency: { type: "string", description: "Optional currency code" },
              txType: {
                type: "string",
                enum: ["Expense", "Income", "OtherIn", "OtherOut", "BillSettlement"],
              },
              sourceName: { type: "string", description: "Optional updated merchant/payee name" },
              categoryId: { type: "string", description: "Optional updated category ID" },
              categoryName: { type: "string", description: "Optional updated category name" },
              paymentMethodId: { type: "string", description: "Optional updated payment instrument ID" },
              paymentMethodName: { type: "string", description: "Optional updated payment instrument name" },
              fundingMethodId: {
                type: "string",
                description: "Optional UPI 'Paid via' funding instrument ID (or '__CLEAR__' to remove)",
              },
              fundingMethodName: {
                type: "string",
                description: "Optional UPI 'Paid via' funding instrument name",
              },
              clearFunding: {
                type: "boolean",
                description: "Set true to clear UPI 'Paid via' funding source",
              },
              settlesMethodId: { type: "string", description: "Optional BillSettlement target card ID" },
              settlesMethodName: { type: "string", description: "Optional BillSettlement target card name" },
              clearSettles: { type: "boolean", description: "Set true to clear settlesMethodId" },
              notes: { type: "string", description: "Optional updated notes" },
            },
            required: ["id"],
          },
        },
      },
      required: ["updates"],
    },
  },
  {
    name: "get_financial_summary",
    description:
      "Get financial totals, per-card Credit Card & Pay Later unsettled dues, categories with monthly budgets, payment methods, recurring bills/subscriptions, and recent transactions from the active OwnPenny vault.",
    annotations: {
      title: "Get Financial Summary",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "Number of recent transactions to include (default 20, max 200)",
        },
      },
    },
  },
  {
    name: "request_delete_transactions",
    description:
      "Stage one or more transactions for deletion confirmation in the OwnPenny desktop app. For safety, AI assistants cannot permanently hard-delete rows without user approval inside OwnPenny.",
    annotations: {
      title: "Request Transaction Deletion (Requires UI Approval)",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        agentName: { type: "string", description: "Identifier of the calling AI agent" },
        transactionIds: {
          type: "array",
          items: { type: "string" },
          description: "List of transaction IDs to flag for user confirmation",
        },
        reason: { type: "string", description: "Short explanation shown to the user in OwnPenny" },
      },
      required: ["transactionIds"],
    },
  },
];

export function resolveBridgeConfig(env = process.env) {
  const port = Number(env.OWNPENNY_PORT || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid OWNPENNY_PORT "${env.OWNPENNY_PORT}". Use a valid localhost port (default 7420).`);
  }
  const token = String(env.OWNPENNY_TOKEN || "").trim();
  if (!token) {
    throw new Error(
      "Missing OWNPENNY_TOKEN environment variable. Open OwnPenny Pro -> AI & Agents -> Connect & Setup, start the Local HTTP Bridge, and copy your local Bearer token."
    );
  }
  return { port, token };
}

export function bridgeRequest({ port, token, method, path, body }) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (payload !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers,
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            // Non-JSON response handled below
          }
          const status = res.statusCode || 500;
          if (status === 401) {
            return reject(
              new Error(
                "Unauthorized (401): OWNPENNY_TOKEN was rejected by OwnPenny. Copy the active Bearer token from OwnPenny Pro -> AI & Agents -> Connect & Setup."
              )
            );
          }
          if (status < 200 || status >= 300 || (json && json.ok === false)) {
            const msg = json?.message || text || `OwnPenny bridge returned HTTP ${status}`;
            return reject(new Error(msg));
          }
          resolve(json);
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`OwnPenny bridge request timed out after ${REQUEST_TIMEOUT_MS}ms.`));
    });

    req.on("error", (err) => {
      if (err && (err.code === "ECONNREFUSED" || err.code === "ECONNRESET")) {
        return reject(
          new Error(
            `Could not connect to OwnPenny Local HTTP Bridge on http://127.0.0.1:${port}. Make sure OwnPenny Pro is open and the Local HTTP Bridge is started in AI & Agents.`
          )
        );
      }
      reject(err);
    });

    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

export async function handleToolCall(name, args = {}, env = process.env) {
  const { port, token } = resolveBridgeConfig(env);

  if (name === "log_transactions") {
    const agentName = args.agentName || "mcp-agent";
    const items = Array.isArray(args.transactions) ? args.transactions : [];
    if (items.length === 0) {
      throw new Error("Provide at least one transaction in 'transactions'.");
    }

    const normalized = items.map((item) => {
      const amount =
        typeof item.amount === "number" && Number.isFinite(item.amount)
          ? item.amount
          : evalMathExpression(item.rawExpression ?? "0");
      return {
        ...item,
        timestamp: item.timestamp ? String(item.timestamp) : getLocalIsoNow(),
        amount,
        txType: item.txType || "Expense",
      };
    });

    const resp = await bridgeRequest({
      port,
      token,
      method: "POST",
      path: "/api/agent/log",
      body: { agentName, transactions: normalized },
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              summary: resp?.message || `Logged ${normalized.length} transaction(s).`,
              cardDues: resp?.data?.cardDues || [],
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === "update_transactions") {
    const agentName = args.agentName || "mcp-agent";
    const updates = Array.isArray(args.updates) ? args.updates : [];
    if (updates.length === 0) {
      throw new Error("Provide at least one transaction patch in 'updates'.");
    }

    const normalizedUpdates = updates.map((patch) => {
      if (patch.amount === undefined && typeof patch.rawExpression === "string" && patch.rawExpression.trim()) {
        return {
          ...patch,
          amount: evalMathExpression(patch.rawExpression),
        };
      }
      return patch;
    });

    const resp = await bridgeRequest({
      port,
      token,
      method: "POST",
      path: "/api/agent/update",
      body: { agentName, updates: normalizedUpdates },
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              summary: resp?.message || `Updated ${normalizedUpdates.length} transaction(s).`,
              updatedIds: normalizedUpdates.map((u) => u.id),
              cardDues: resp?.data?.cardDues || [],
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === "get_financial_summary") {
    const resp = await bridgeRequest({
      port,
      token,
      method: "GET",
      path: "/api/context",
    });

    const snap = resp?.data || {};
    const transactions = Array.isArray(snap.transactions) ? snap.transactions : [];
    const activeTxs = transactions.filter((t) => !t.pendingDelete);
    const totalIncome = activeTxs
      .filter((t) => t.txType === "Income")
      .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    const totalExpense = activeTxs
      .filter((t) => t.txType === "Expense")
      .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 20));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              storageFolder: snap.settings?.storageFolder || null,
              currency: snap.settings?.defaultCurrency || "INR",
              totals: {
                totalIncome,
                totalExpense,
                netBalance: totalIncome - totalExpense,
              },
              cardDues: snap.cardDues || [],
              categories: snap.categories || [],
              paymentMethods: snap.paymentMethods || [],
              subscriptions: snap.subscriptions || [],
              recentTransactions: activeTxs.slice(0, limit),
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === "request_delete_transactions") {
    const agentName = args.agentName || "mcp-agent";
    const transactionIds = Array.isArray(args.transactionIds) ? args.transactionIds : [];
    if (transactionIds.length === 0) {
      throw new Error("Provide at least one transaction ID in 'transactionIds'.");
    }

    const resp = await bridgeRequest({
      port,
      token,
      method: "POST",
      path: "/api/agent/delete-request",
      body: {
        agentName,
        transactionIds,
        reason: args.reason || "Requested via MCP",
      },
    });

    return {
      content: [
        {
          type: "text",
          text: resp?.message || `Flagged ${transactionIds.length} transaction(s) for deletion confirmation in OwnPenny.`,
        },
      ],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

export async function handleJsonRpcMessage(msg, env = process.env) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC request." },
    };
  }

  // Notifications have no id and must not produce a response.
  if (msg.id === undefined || msg.id === null) {
    return null;
  }

  if (msg.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      },
    };
  }

  if (msg.method === "ping") {
    return { jsonrpc: "2.0", id: msg.id, result: {} };
  }

  if (msg.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools: TOOLS },
    };
  }

  if (msg.method === "tools/call") {
    try {
      const res = await handleToolCall(msg.params?.name, msg.params?.arguments || {}, env);
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: res,
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: "text", text: String(err?.message || err) }],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id: msg.id,
    error: { code: -32601, message: `Method not found: ${msg.method}` },
  };
}

const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, "/")}`).href;

if (isMain) {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let parsedId = null;
    try {
      const msg = JSON.parse(line);
      parsedId = msg?.id ?? null;
      const response = await handleJsonRpcMessage(msg, process.env);
      if (response !== null) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsedId,
          error: { code: -32700, message: String(err?.message || err) },
        }) + "\n"
      );
    }
  });
}
