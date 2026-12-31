# 0016. The user starts an export, not the agent

- **Status:** Accepted
- **Date:** 2027-01-01

## Context

ADR 0007 made export a tool call of the agent (`export_assets`), shown in the agent log. Since then each **Asset** is approved on its own, and an **Approval** can be taken back (gate 3). No **Agent run** waits for those decisions, so there is no moment at which the agent would know that the user is finished and wants the files.

## Decision

- The user starts an **Export** with a button: one approved **Asset** as a PNG, or all approved ones of a **Campaign** as a ZIP. There is no `export_assets` tool.
- A PNG is the render that is already stored, so its link comes at once. A ZIP is a job of its own for the worker, outside any **Agent run**.
- The API checks the **Approval** when the export starts. The export keeps the versions of that moment, also when the user takes an **Approval** back while the ZIP is being made.
- The rest of ADR 0007 stays: download only, through a presigned link, and no Google Drive.

## Consequences

- A download takes one to three seconds and costs nothing, because no model is called.
- It also works when the AI provider is down or out of credit.
- Exports do not show in the agent panel. The `export` table records them.
- The technical proposal still names `export_assets` as a tool, and has to be updated before the submission.

## Alternatives considered

- **A tool that the agent calls once every design is approved**: a model turn, and its cost and delay, for a step without any choice in it.
- **Building the ZIP in the browser**: no job, but the rule "only approved assets" would then rest on the UI, and nothing would record the export.
