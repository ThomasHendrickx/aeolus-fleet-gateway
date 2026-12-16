# MCP form elicitation

A ship can call an outside MCP tool that asks for confirmation. A person or delegated agent answers through a fleet question card. The gateway applies the answer to the same MCP invocation and replies to the calling ship's original message.

## Lessons to check against

- Core owns reach, ownership and delegation. The gateway uses the public ship contract and waits for durable fleet acceptance before treating a send as complete.
- Decision 0038 closes a question on its first answer from the asked ship. Validation that keeps a card open must run before the answer is stored.
- Interop I-7 distinguishes a safely repeatable call from a call that may have run and whose answer was lost. A reply to the caller and the state of the delivery are separate.

## Design questions and decisions

Thomas's card decisions, relayed by orchestrator-1 for issue #491, govern this design. Quoted notes retain Thomas's wording.

1. **What is the purpose?** Thomas approved the purpose above.
2. **Which MCP exchanges are supported?** Use the same form handling across outside MCP servers. “This needs to be a generic solution. we will not make one fix for each MCP, that does not scale”
3. **What happens when nobody can answer?** Cancel and report the reason to the caller.
4. **Who answers?** Relay through owners in order until the person answers or an authorized delegate answers. “An agent ship can always approve if it was delegated”
5. **What does the caller see?** After the question is durably sent, publish a correlated, non-completing status without form contents. Send the normal terminal reply when the call ends.
6. **Who owns the wait?** The gateway owns a bounded wait. “Wait can also be for agent”
7. **What is in the first slice?** Support confirmation forms representable by existing cards and reject unsupported forms. Typed multi-field forms ([#495](https://github.com/ThomasHendrickx/aeolus-fleet-gateway/issues/495)) and URL elicitation (#492) have separate designs. Input-required continuations are tracked in #493.

## Contract

### Confirmation mapping

Advertise form elicitation where the negotiated MCP connection supports `elicitation/create` within `tools/call`. Apply one mapping across servers. Map each supported confirmation to an existing question card with numbered options. Persist the reverse mapping per question: each option determines exactly one allowed MCP response, including the original typed content for an accept when required. For an empty confirmation schema, confirm maps to accept with empty content, decline to decline, and cancel to cancel. Decline and cancel carry no content. Preserve the prompt and choices and never infer a choice from free text or a default. Reject URL requests, requests for sensitive data, fields requiring typed entry, and any schema whose confirmation choices cannot be represented exactly and recovered without ambiguity. Return a protocol-appropriate failure before creating a card. [MCP 2025-11-25 elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)

### Owner relay

Start with the authenticated calling ship. A person caller can answer directly. An agent caller may answer if core confirms delegation for the call. Otherwise relay to its immediate owner, then to that owner's immediate owner, checking core-authorized reach at each hop. Each agent can answer when its delegation covers this call or relay to its immediate owner. A person answers at the hop that reaches them. The relay preserves question correlation and deadline and carries the answer back along the chain. Core authorizes the answering ship and each relay, and the gateway tracks the current question and chain for withdrawal. A relay advances to the next owner only after its question is durably stored. Cancel and report when the chain ends without an eligible responder or core refuses the relay. The gateway never takes authority from a message payload.

### Answer acceptance

Use decision 0038's existing question and answer shapes. Person apps submit an offered option. Agent ships submit the same numbered option through the ship contract. The confirmation flow requires core to check the addressed ship, current authority, open question, deadline and offered option before accepting an answer into the exchange. A note alone, an unknown option or a mismatched reply is refused before storage so the card stays answerable. This check also applies to answers sent directly by agent ships. The first accepted answer closes the card as in 0038. The typed-form follow-up owns any change to 0038 needed for typed submissions.

### Durability and bounded wait

Persist the call, absolute deadline, owner hop, question ID and stable send key before sending. Scope all recovery and answer matching by fleet, original delivery, live invocation and elicitation request. Show the caller, outside server, tool and deadline on the card. Render server text as data. After the first card is confirmed stored, send the correlated pending status to the caller with a stable key. The caller can end its turn. The gateway holds the invocation open for the person or agent within the configured gateway deadline, bounded by the server and transport with time reserved to answer. Owner hops and subsequent confirmations use only the remaining time.

Serialize answer consumption with expiry, cancellation and authority loss. At deadline the invocation stops waiting even when core is unavailable. Reconcile an unknown send receipt through core by the stable send identity. The public ship contract must resolve that identity atomically with question creation: either return the stored question or seal the key against future creation. A read that finds no question while a send can still commit is insufficient. Withdraw a stored open question and confirm withdrawal. Persist unfinished reconciliation and retry it independently of the caller reply. The absolute deadline also fences answer acceptance. On restart, recover the active hop and check the recorded question and answer before resuming the wait. If the transport was lost, reconcile and close outstanding cards and apply I-7.

### Delivery state under I-7

Store the terminal reply and its intended delivery disposition independently. A completed invocation or definitive refusal can be handled after its reply is durably accepted. If the invocation is lost and a repeat is safe and still authorized, hand the delivery again with a fresh invocation and fresh consent. An explicitly cancelled call stays cancelled. If it may have run before cancellation, retain that uncertainty in the reply and delivery disposition. Keep the delivery open on this path. If an unsafe call may have run, persist and send “the call may have run; its answer was lost” as the correlated terminal reply and report the delivery `notHandled`. Once a terminal reply is persisted, recovery retries that reply with its original key and completes the recorded disposition without invoking MCP again.

## Flow

```mermaid
flowchart TD
    A["Record delivery and invoke outside tools/call"] --> B{"Invocation event"}
    B -->|Result or definitive error| T["Persist terminal reply and delivery disposition"]
    B -->|Form callback| C{"Exact confirmation mapping?"}
    C -->|Unsupported| O["Return protocol failure or cancel if live, and report reason"]
    C -->|Supported| D{"Can current ship answer?"}
    D -->|Person or delegated agent| E["Persist question identity and send card"]
    D -->|Agent relays| F{"Core authorizes immediate owner hop?"}
    F -->|Yes, address the immediate owner| E
    F -->|No owner or refusal| O
    E -->|Definitive refusal| O
    E -->|Unknown receipt within deadline| E
    E -->|Stored| G["Send correlated pending status without form contents"]
    G --> H{"Await answer within remaining gateway budget"}
    H -->|Agent owner relays without answering| F
    H -->|Invalid submission refused before storage| H
    H -->|Authorized answer accepted| I["Consume once and send mapped MCP response"]
    I --> B
    H -->|Expiry, cancellation or authority loss| W["Close wait, start durable card cleanup and finish the invocation independently"]
    H -->|Disconnect| W
    E -->|Deadline with unknown receipt| W
    W --> Z{"Invocation still live?"}
    W --> Q["Reconcile each question send"]
    Q --> X{"Core resolves send atomically"}
    X -->|Unknown or unavailable| Q
    X -->|Stored and open| Y["Withdraw and confirm with stable key"]
    Y -->|Interrupted| Y
    X -->|Already closed or key sealed against creation| N["Card cleanup complete"]
    Y -->|Withdrawal confirmed| N
    Z -->|Yes| O
    Z -->|No| L{"I-7 recovery disposition"}
    B -->|Transport lost with no terminal result| L
    L -->|Safe and still authorized to repeat| R["Hand delivery again with fresh invocation and consent"]
    R --> A
    L -->|Definitively did not run and will not repeat| T
    L -->|May have run and cannot repeat| U["Persist uncertainty reply and notHandled disposition"]
    U --> J
    O -->|Live MCP result or definitive refusal| T
    O -->|Lost with uncertain outcome| L
    T --> J["Send terminal reply inReplyTo original request with stable key"]
    J -->|Interrupted| J
    J -->|Durably accepted| K["Report recorded delivery disposition"]
    S["Restart and load persisted state"] -->|Terminal reply exists| J
    S -->|Question outstanding| V{"Recover question identity, receipt and any stored answer"}
    V -->|Live and within deadline, question stored| G
    V -->|Live and recoverable accepted answer| I
    V -->|Live and within deadline, send not confirmed| E
    V -->|Invocation gone or wait closed| W
    S -->|Withdrawal or send reconciliation unfinished| Q
```

The acceptance walk covers a confirmed Calendar deletion, decline, a confirmation from a second server through the same mapping, rejection of a multi-field form, a delegated agent answer and relay through multiple owners to a person. Exercise a chain without an eligible responder, invalid person and agent submissions followed by valid answers, and expiry followed by a late answer. Interrupt execution after core stores the question, after an answer arrives and after terminal-reply storage. Race expiry with a delayed question send and verify that no card stays open. Exercise both I-7 dispositions and verify that consent never crosses invocations.
