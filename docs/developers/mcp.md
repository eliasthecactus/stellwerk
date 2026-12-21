# MCP for AI assistants

AI assistants such as Claude connect to Stellwerk through the Model Context Protocol (MCP). The assistant can then search the registers, read records, and, if the user may, create and change them, record evidence, rate requirements and work on reports.

## Connecting

| Setting | Value |
| --- | --- |
| Endpoint | `https://stellwerk.example.com/mcp` |
| Transport | Streamable HTTP |
| Authentication | A personal API token as bearer token |

Create the token under *Profile*, *API tokens*. The page *API & MCP* in the web app shows the endpoint of your installation and ready-made snippets.

For Claude Code:

```bash
claude mcp add --transport http stellwerk https://stellwerk.example.com/mcp \
  --header "Authorization: Bearer swk_..."
```

For clients that are configured with a JSON file:

```json
{
  "mcpServers": {
    "stellwerk": {
      "type": "http",
      "url": "https://stellwerk.example.com/mcp",
      "headers": { "Authorization": "Bearer swk_..." }
    }
  }
}
```

The endpoint accepts API tokens only, never the browser session. It is stateless: each request stands on its own, and there is no stream from the server to the client.

## What the assistant may do

The assistant acts with exactly the permissions of the user the token belongs to. A tool that needs a permission the user does not have answers with an error, and records the user may not read are not found.

> [!TIP]
> Give an assistant a user of its own with a narrow role, for example read access only. What it changes then shows up in the audit log under that name.

Changes made through MCP are marked as such in the [audit log](../admin/audit-log.md).

## Tools

| Tool | Purpose |
| --- | --- |
| `list_modules` | The registers with their statuses and fields. Assistants call this first. |
| `search_records` | Search one register, with text, status, open only, own records |
| `get_record` | One record by id or reference, with links and comments |
| `create_record`, `update_record` | Create or change a record |
| `link_records` | Link two records with a relation |
| `add_comment` | Comment on a record |
| `isms_overview` | Figures across the ISMS |
| `my_work` | Tasks, owned records and approvals of the token user |
| `find_gaps` | What the gap check finds |
| `record_evidence`, `control_assurance` | Record a control test, and see which controls are proven |
| `request_exception` | Request an exception to policies or controls, linked with *exempts*. Approval happens only in Stellwerk |
| `list_frameworks`, `get_framework`, `assess_requirement` | Frameworks, their requirements, and rating a requirement |
| `list_kpis`, `record_kpi_value` | KPIs and recording a value |
| `list_acknowledgements` | Policy acknowledgement campaigns |
| `list_report_types`, `list_reports`, `get_report`, `create_report`, `update_report`, `publish_report` | Reports from draft to published |
| `list_workflows`, `run_workflow` | Workflows, and starting one by hand |
| `list_forms`, `send_form` | Forms, and sending one to a person |
| `search_external`, `add_reference` | Search d.3 and TOPdesk, and reference what was found on a record |

Each tool describes its parameters to the client, so the assistant knows what to send.

## Restricting where MCP is reachable

MCP is an area of its own in the [access rules](../admin/access-control.md). You can, for example, allow it only from the network your assistants run in, or refuse it through the proxy that faces the internet.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| 401 with `Send a personal API token as bearer token` | No token, a revoked or expired token, or the user is deactivated |
| 403 with `Access from this network is not allowed` | An access rule refuses MCP from where the client connects |
| 405 on `GET /mcp` | The client tries to open a stream. Configure it for Streamable HTTP with `POST`. |
| A tool answers "You do not have permission to do this" | The token user lacks the permission. Check its roles. |
