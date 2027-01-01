# `@ownpenny/mcp`

[![OwnPenny MCP server](https://glama.ai/mcp/servers/OwnPenny/mcp/badges/score.svg)](https://glama.ai/mcp/servers/OwnPenny/mcp)

Official local stdio **Model Context Protocol (MCP)** server for **[OwnPenny](https://ownpenny.com)** — the fast, 100% offline personal cash-flow and credit card ledger.

Connect **Claude Code**, **Claude Desktop**, **Antigravity**, **Cursor**, **Windsurf**, **Hermes**, or any stdio MCP client directly to your local OwnPenny Pro vault over `127.0.0.1` with Bearer token auth, deletion-approval guardrails, and 1-click Undo.

- **100% Local:** Talks strictly to OwnPenny Pro's local HTTP Bridge (`http://127.0.0.1:7420`). Your financial data never leaves your computer.
- **Zero Dependencies:** Pure Node.js (`>= 18`), instant `npx` launch.
- **Safe by Default:** AI assistants can log and patch transactions with full 1-click Undo, and can only *stage* deletions for manual confirmation inside OwnPenny.

---

## Prerequisites

1. Install **[OwnPenny](https://ownpenny.com/download)** and activate **OwnPenny Pro** (one-time license, no subscription).
2. Open **AI & Agents → Connect & Setup** inside OwnPenny and start the **Local HTTP Bridge** (default port `7420`).
3. Copy your local **Bearer Token** (`op_...`).

---

## MCP Client Configuration

Add this to your MCP client config (`claude_desktop_config.json`, `.mcp.json`, Cursor MCP settings, or Antigravity MCP config):

```json
{
  "mcpServers": {
    "ownpenny": {
      "command": "npx",
      "args": ["-y", "@ownpenny/mcp"],
      "env": {
        "OWNPENNY_TOKEN": "op_your_local_token_here",
        "OWNPENNY_PORT": "7420"
      }
    }
  }
}
```

### Also Available as an Agent Skill (`skills.sh`)

```bash
npx skills add OwnPenny/skills
```

---

## Available Tools

| Tool | Description |
| :--- | :--- |
| `log_transactions` | Batch-log `Expense`, `Income`, `OtherIn`, `OtherOut`, or `BillSettlement` entries with inline math (`250 + 120 * 2`), `Source → Category` auto-fill, and UPI `Paid via` funding routing (`fundingMethodName`). Rejects existing IDs so edits always go through `update_transactions`. |
| `update_transactions` | Safely patch existing entries by ID (preserving unspecified columns and original authorship) with revert-safe previous-row snapshots in the Agent Audit Log. |
| `get_financial_summary` | Read vault totals, per-card Credit Card & Pay Later unsettled dues, categories/budgets, payment methods, recurring bills/subscriptions, and recent transactions. |
| `request_delete_transactions` | Flag transactions for manual confirmation inside OwnPenny (AI agents never permanently delete rows silently). |

---

## Links

- **Website:** [https://ownpenny.com](https://ownpenny.com)
- **AI & Agents Guide:** [https://ownpenny.com/docs/ai-agents](https://ownpenny.com/docs/ai-agents)
- **Glama MCP Listing:** [https://glama.ai/mcp/servers/OwnPenny/mcp](https://glama.ai/mcp/servers/OwnPenny/mcp)
- **Issues & Support:** [https://github.com/joyalsiby/OwnPenny/issues](https://github.com/joyalsiby/OwnPenny/issues) · `support@ownpenny.com`
