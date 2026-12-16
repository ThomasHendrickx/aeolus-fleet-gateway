# MCP form elicitation

A ship can call an outside MCP tool that asks for confirmation or additional input. A person reviews the request in their person ship's exchange, then submits values, declines or cancels. An agent ship can answer when core authorizes it as a delegate. The calling ship receives the tool outcome as a reply to its original message.

## Contract

- The outbound MCP adapter advertises form elicitation on negotiated connections where it handles `elicitation/create` within `tools/call`. It supports the negotiated revision's form schema, with the same handling for every server. Tool and server names are context for the responder. Google Calendar event deletion exercises confirmation. [MCP 2025-11-25 elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)
- Core resolves the responder from the authenticated calling ship and authorizes the exchange. A person ship can answer for itself. An authorized agent delegate can answer within its delegation, including a call without a person present. Otherwise use the caller's person ownership root. If no eligible responder exists or core refuses the question, send MCP `cancel` where possible and report the reason to the caller. Ownership and delegation come from core. A payload cannot confer either.
- The gateway asks as the MCP server's proxy ship. Use decision 0038's question lifecycle with a typed form variant carrying the MCP prompt and supported schema. The exchange displays the caller, outside server, tool and answer deadline. Render server text as data. Validate submitted values against the original schema, including required fields, types and allowed values. Defaults remain suggestions until explicitly submitted. Accept carries typed content. Decline and cancel carry no content. Reject unsupported or invalid schemas and requests for sensitive data. Use the same typed answer contract for person and agent ships.
- The public ship contract needs core-authorized responder resolution and typed question and answer shapes. Core enforces authority and stores the messages. The gateway owns MCP schema and invocation handling. Address questions and answers by identity and correlation keys. Resolve the responder and read the matching answer by fleet and identifier without scanning fleet history. Read budget at 3,000 ships and 10 million messages per fleet is p95 below 100 ms and p99 below 500 ms.
- The gateway persists the call and pending question correlation by fleet, original delivery, live invocation and elicitation request. Once the question send succeeds, send the caller a correlated, non-completing status without form data. The caller can end its turn. The gateway keeps the same MCP invocation open against a configured absolute deadline bounded by the server and transport, with time reserved to send the answer. Each subsequent form uses the remaining budget.
- Match the answer to the expected responder, question and live invocation. Recheck authority before use. Serialize answer and expiry so only one consumes a pending request. A duplicate, invalid or late reply cannot reach MCP. Expiry, caller cancellation, lease loss or disconnect closes the wait and durably withdraws any unanswered card. Cancel on the live transport when possible.
- Persist outcomes before confirming their delivery internally. Retry interrupted fleet sends with stable keys and report handled after the terminal reply is durably accepted. Recover unfinished withdrawals and terminal replies on restart. If the original invocation was lost, apply interop I-7. An operation that may have run and cannot safely repeat returns an uncertain outcome. A repeatable invocation uses fresh elicitation and fresh consent. An interrupted outbound MCP response has no exactly-once guarantee.

## Flow

```mermaid
flowchart TD
    A["Caller sends tool request. Core stores before OK"] --> B["Gateway records delivery and invokes outside tools/call"]
    B --> C{"What comes back?"}
    C -->|Tool result or error| T["Persist terminal outcome"]
    C -->|Form callback| D{"Eligible responder and supported form?"}
    C -->|Timeout or transport loss| U["Apply I-7 and report uncertainty when applicable"]
    D -->|No| X["Cancel if live and record reason"]
    D -->|Yes| E{"Core accepts durable question?"}
    E -->|Definitive refusal| X
    E -->|Unknown receipt| F["Retry same send key within deadline and reconcile for withdrawal"]
    F --> E
    E -->|Yes| G["Send caller pending status. Caller can end turn"]
    G --> H{"Person or delegated agent answers before deadline?"}
    H -->|Valid and authorized| I["Consume once and send MCP accept, decline or cancel"]
    H -->|Duplicate or invalid| H
    I --> C
    H -->|Expiry, cancellation, authority loss or disconnect| W["Close wait, withdraw open card and ignore late answers"]
    F -->|Deadline| W
    W --> X
    X -->|Server returns| T
    X -->|No live transport or no result| U
    U --> T
    T --> J["Send terminal reply inReplyTo original request with stable key"]
    J -->|Send interrupted| J
    J -->|Core confirms| K["Report handled"]
```

The acceptance walk covers a confirmed Calendar deletion, an explicit decline, a multi-field form on another server, a delegated agent answer, a call without any eligible responder, and expiry followed by a late answer. Exercise interruption after question storage, after receiving an answer, and after terminal-reply storage. Verify the gateway never reuses consent across invocations.
