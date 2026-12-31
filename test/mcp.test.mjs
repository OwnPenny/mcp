import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  evalMathExpression,
  handleJsonRpcMessage,
  TOOLS,
} from "../bin/ownpenny-mcp.mjs";

function startMockBridge(expectedToken) {
  const received = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${expectedToken}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, message: "Unauthorized" }));
      return;
    }

    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      received.push({ method: req.method, url: req.url, body });

      if (req.method === "GET" && req.url === "/api/context") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            message: "Snapshot loaded",
            data: {
              settings: { storageFolder: "C:\\Vault", defaultCurrency: "INR" },
              transactions: [
                { id: "tx-1", txType: "Income", amount: 50000, pendingDelete: false },
                { id: "tx-2", txType: "Expense", amount: 490, pendingDelete: false },
                { id: "tx-3", txType: "Expense", amount: 999, pendingDelete: true },
              ],
              cardDues: [{ paymentMethodName: "Credit Card", outstandingDue: 490 }],
              categories: [{ id: "cat-food", name: "Food & Dining" }],
              paymentMethods: [{ id: "pm-upi", name: "UPI" }],
              subscriptions: [{ id: "sub-1", sourceName: "Fiber Internet", amount: 999 }],
            },
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/agent/log") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            message: `[${body.agentName}] Logged ${body.transactions.length} item(s)`,
            data: { cardDues: [{ paymentMethodName: "Credit Card", outstandingDue: 490 }] },
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/agent/update") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            message: `[${body.agentName}] Updated ${body.updates.length} item(s)`,
            data: { cardDues: [] },
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/agent/delete-request") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            message: `[${body.agentName}] Requested deletion of ${body.transactionIds.length} transaction(s)`,
            data: {},
          })
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, message: "Not found" }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port, received });
    });
  });
}

test("evalMathExpression handles expressions safely", () => {
  assert.equal(evalMathExpression("250 + 120 * 2"), 490);
  assert.equal(evalMathExpression("(450 + 180) * 1.05"), 661.5);
  assert.throws(() => evalMathExpression("process.exit(1)"));
  assert.throws(() => evalMathExpression("10 / 0"));
});

test("JSON-RPC initialize, notifications, ping, and tools/list", async () => {
  const init = await handleJsonRpcMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05" },
  });
  assert.equal(init.result.serverInfo.name, "com.ownpenny/mcp");
  assert.equal(init.result.serverInfo.version, "1.2.0");

  const notif = await handleJsonRpcMessage({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(notif, null);

  const list = await handleJsonRpcMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  assert.equal(list.result.tools.length, TOOLS.length);
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ["log_transactions", "update_transactions", "get_financial_summary", "request_delete_transactions"]
  );
});

test("tools/call forwards all 4 tools to the authenticated local bridge", async () => {
  const token = "op_test_token_12345";
  const { server, port, received } = await startMockBridge(token);
  const env = { OWNPENNY_PORT: String(port), OWNPENNY_TOKEN: token };

  try {
    const logRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "log_transactions",
          arguments: {
            agentName: "claude-code",
            transactions: [
              {
                rawExpression: "250 + 120 * 2",
                sourceName: "City Bistro",
                paymentMethodName: "UPI",
                fundingMethodName: "Bank Transfer",
              },
            ],
          },
        },
      },
      env
    );
    assert.equal(logRes.result.isError, undefined);
    assert.equal(received[0].body.transactions[0].amount, 490);
    assert.equal(received[0].body.transactions[0].txType, "Expense");
    assert.match(received[0].body.transactions[0].timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    const updateRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "update_transactions",
          arguments: {
            agentName: "claude-code",
            updates: [{ id: "tx-2", fundingMethodName: "HDFC Bank" }],
          },
        },
      },
      env
    );
    assert.equal(updateRes.result.isError, undefined);
    assert.equal(received[1].url, "/api/agent/update");

    const sumRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "get_financial_summary", arguments: { limit: 5 } },
      },
      env
    );
    const parsed = JSON.parse(sumRes.result.content[0].text);
    assert.equal(parsed.totals.totalIncome, 50000);
    assert.equal(parsed.totals.totalExpense, 490);
    assert.equal(parsed.totals.netBalance, 49510);
    assert.equal(parsed.recentTransactions.length, 2);

    const delRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "request_delete_transactions",
          arguments: { transactionIds: ["tx-2"], reason: "Duplicate" },
        },
      },
      env
    );
    assert.match(delRes.result.content[0].text, /Requested deletion of 1/);

    // Missing token returns helpful MCP isError response
    const missingTokenRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: { name: "get_financial_summary", arguments: {} },
      },
      { OWNPENNY_PORT: String(port) }
    );
    assert.equal(missingTokenRes.result.isError, true);
    assert.match(missingTokenRes.result.content[0].text, /OWNPENNY_TOKEN/);

    // Wrong token returns helpful 401 message
    const badTokenRes = await handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 15,
        method: "tools/call",
        params: { name: "get_financial_summary", arguments: {} },
      },
      { OWNPENNY_PORT: String(port), OWNPENNY_TOKEN: "op_wrong" }
    );
    assert.equal(badTokenRes.result.isError, true);
    assert.match(badTokenRes.result.content[0].text, /401/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
