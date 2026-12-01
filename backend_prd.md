# Appendix D — Backend PRD (QueuePilot)

Version 1.1 · 28 November 2026 · Companion to PRD v2.6, Appendix A (formulas), Appendix B rev7 (stack) and Appendix C (Frontend PRD v1.4) · Owner: Member 2 · Backup: Member 1 · Interface co-owners: Member 1 (`agent/`), Member 4 (`engine/`, `sim/`), Member 3 (`web/`)

**Revision 1.1:** the database is Supabase Postgres (Section 16). Added the keep-alive endpoint (Section 9.9), the `heartbeat` table and Supabase hardening (Section 13), and the Data API rules (Section 15.1). The cross-document issues of v1.0 are resolved in PRD v2.6, Appendix B rev7 and Appendix C v1.4 (Section 21).

**Precedence.** If this document conflicts with the PRD, the PRD wins. For calculations, Appendix A wins. For UI behaviour, Appendix C wins. The cross-document conflicts found in v1.0 are resolved (Section 21).

## 1. Purpose and Scope

This document defines what the QueuePilot backend must do, expose and never do. The backend is one FastAPI app (one Vercel Function) over one Postgres database. It owns state, authentication, the Watch pipeline, notifications and the demo clock. It calls the Queue Engine (`engine/`), the simulator (`sim/`) and the agent (`agent/`) but does not own their logic.

**In scope (P0):** anonymous student access by ticket code, staff access by access code, role and queue isolation, queue events and state with source and freshness, sessions and Return Plan storage, Watch evaluation (events, tick, page polls), notifications (web push plus in-app), student-reported numbers, staff actions, withdraw flow, demo mode with a private simulated queue per visitor, rate limits and LLM cost caps, decision trace, rule-based fallback.

**Out of scope:** XMUM single sign-on, real student accounts, any student name, ID, email or parcel data, a live integration with the official queue feed (FR-25, P1, adapter interface only), Telegram or other external messaging (removed in PRD v2.1), phone support (FR-26, last priority), analytics dashboards (P1), and every Supabase feature except Postgres (Auth, Storage, Realtime, Edge Functions, the Data API).

## 2. Design Principles

1. **Postgres is the only state.** Vercel functions have no disk and no memory between requests (Appendix B.2). No in-process caches that matter, no SQLite.
2. **Python decides, the LLM parses and phrases.** Every number in a message comes from the Engine or the database. The LLM never calculates (PRD 6.4).
3. **The clock is injected.** Engine, gate and simulator take `t_now` as an argument. Each queue has a *queue clock*: real time for a live queue, a virtual clock for a demo queue (Section 12).
4. **Role and queue are enforced on the server.** Every token carries `role` and `queue_id`. Every query filters by the token's `queue_id`. A request body never chooses a queue.
5. **Idempotent and lazy.** Any request may trigger a catch-up or an evaluation, and running it twice never sends a duplicate notification.
6. **Honest data.** Every queue value carries source level and freshness. The API never says a turn is forfeited unless staff confirmed it (PRD 4.3).
7. **Fail soft.** LLM down or capped: Rules fallback. Push failed: the in-app list still has the message.
8. **Portable Postgres on Supabase.** The database is Supabase Postgres (decided 28 Nov), used only as managed Postgres. Plain SQL through `psycopg` and a `DATABASE_URL` that holds the Supabase transaction pooler string. No Supabase client library, Auth, Storage, Realtime, Edge Functions, PostgREST or Data API. The code would run unchanged on any other Postgres.
9. **No PNC.** No names, student IDs, parcel data, photos. No raw student text is stored (Section 15).

## 3. Architecture and Modules

```
Browser (React)                         Optional Tick / Admin Caller
   | HTTPS, Authorization: Bearer          | X-Tick-Token (on-demand; cron-job.org removed)
   v                                       v   (on only in test windows and demo day)
+------------------- Vercel Function: FastAPI (api/index.py) -------------------+
| routes -> auth, rate limit -> services                                         |
|   sessions/   state/   notify/   watch/   demo/                                |
|        \         |        |        |        /                                 |
|      engine/ (pure)   agent/ (gate pure, LLM adapter, tools)   sim/ (pure)    |
+----------------------------- Postgres (Supabase) ----------------------------+
                      |                                   |
               LLM provider API                  Browser push services (VAPID)
```

| Module | Owner | Responsibility |
| --- | --- | --- |
| `api/` | Member 2 | Routes, auth dependency, error envelope, rate limiting, request IDs |
| `db/` | Member 2 | `schema.sql`, numbered migration files, connection helper |
| `state/` | Member 2 | Apply queue events, resolve current state, staff action rules, student-report validation |
| `sessions/` | Member 2 | Tickets, claim and resume, tokens, session lifecycle |
| `notify/` | Member 2 | Templates, in-app store, web push dispatcher, retry, minimum gap |
| `watch/` (new) | Member 2 | Evaluation pipeline, tick, locking, `next_eval_at` |
| `demo/` (new) | Member 2 | Demo sessions, virtual clock, lazy catch-up, control endpoints |
| `engine/` | Member 4 | Pure functions from Appendix A (no I/O) |
| `sim/` | Member 4 | Pure scenario generators with fixed seeds |
| `agent/` | Member 1 | `gate.py` (Rules Gate, pure), `llm.py` (provider adapter), `tools.py`, `parse.py`, `number_check.py`, prompts |

`watch/` and `demo/` are in the Appendix B rev7 folder layout (both owned by Member 2).

### 3.1 Interfaces between members (frozen by 30 Nov)

| Interface | Provider | Consumer | Shape |
| --- | --- | --- | --- |
| `engine.compute(EngineInput) -> EngineOutput` | Member 4 | `watch/`, `sessions/` | Section 8 |
| `gate.decide(WatchSnapshot, Config) -> Decision or NeedLlm` | Member 1 | `watch/`, evaluation scripts | Section 9.3, pure function, no I/O |
| `agent.escalate(WatchSnapshot, reason, ToolContext) -> Decision` | Member 1 | `watch/` | Section 9.5 |
| `agent.parse_constraints(text, queue_now) -> ParsedConstraints` | Member 1 | `sessions/` | Section 10.2 |
| `sim.Scenario` (`init`, `events_between`) | Member 4 | `demo/` | Section 12.2 |
| REST API and fixtures | Member 2 | Member 3 | Section 6, OpenAPI file plus sample JSON in `docs/contract/` |

## 4. Queues, Clocks and Isolation

| Item | Demo queue | Live queue (pilot, roadmap) |
| --- | --- | --- |
| `queues.kind` | `demo`, one shared queue across visitors by default | `live`, one per service day |
| Queue clock | Virtual clock from `demo_runs` | Real time |
| Event sources | Simulator (level 3), the visitor's own staff taps (level 1), simulated and typed student reports (level 2) | Official feed (0), staff panel (1), students (2) |
| Identity of the queue | `demo_session_id` equals `queues.id` | Single open live queue |

The competition deployment runs with `DEMO_MODE=true` and creates no live queue. All code paths still take a `queue_id` so a pilot needs no redesign.

**Isolation rule.** `queue_id` comes only from the token (or from the demo session header for demo endpoints). Demo visitors share the configured demo queue so staff and students see one counter; live queues remain isolated by queue-scoped tokens. Set `DEMO_SHARED_QUEUE=false` to restore private demo queues.

## 5. Authentication, Roles and Tokens

### 5.1 Model

- **Opaque random tokens.** `qp_` plus 32 random bytes (URL-safe). The database stores only `SHA-256(token + TOKEN_PEPPER)`. Sent as `Authorization: Bearer <token>`. Logout revokes the token.
- Token claims stored server-side: `role` (`student` or `staff`), `queue_id`, `session_id` (students only), `expires_at`.
- Lifetimes (assumptions): student 12 hours, staff 8 hours, never longer than the queue's expiry.
- Student access is anonymous. The ticket code is the only identity (PRD 4.1). Staff access is one access code from `STAFF_ACCESS_CODE`.

### 5.2 Role matrix

| Endpoint group | No token | Student token | Staff token |
| --- | --- | --- | --- |
| Meta, config, health, push public key | Yes | Yes | Yes |
| Auth claim, resume, staff login | Yes | n/a | n/a |
| `GET /api/queue/state` | 401 | Yes (own queue) | Yes (own queue) |
| `/api/sessions/{id}/...` | 401 | Own session only, else 403 | 403 |
| `/api/push/*` (subscribe, delete, test) | 401 | Own session | 403 |
| `/api/staff/*` | 401 | 403 | Yes (own queue) |
| `/api/demo/*` | Needs `X-Demo-Session` | Yes | Yes |
| `POST /api/watch/tick`, `POST /api/watch/keepalive` | Needs `X-Tick-Token` | 403 | 403 |

### 5.3 Claim and resume

1. `POST /api/auth/student/claim` with `{ "ticket_code": "k7p2qx" }`. Normalise: trim, remove spaces, uppercase. Valid alphabet: `A-H J-N P-Z 2-9` (no `0`, `O`, `1`, `I`), length 6.
2. Resolve the queue: the demo queue named by `X-Demo-Session`; if the header is missing and `DEMO_MODE=true`, create a new demo queue with the default scenario and use that. Return its `demo_session_id` so the browser can store it.
3. Atomic claim: `UPDATE tickets SET claimed_at = now() WHERE queue_id = $1 AND ticket_code = $2 AND claimed_at IS NULL RETURNING ...`. Two simultaneous claims: exactly one wins. The winner gets a new session and token.
4. Unknown code or already claimed: the same response, `404 ticket_not_found`, message “Ticket code not found or already claimed.” Never reveal which.
5. `POST /api/auth/student/resume` with the same code: if the ticket is claimed and its session is `active` or `ended`, issue a new token for that session (set an `ended` session back to `active`). If the session is terminal (`completed`, `withdrawn`, `missed_confirmed`), return it read-only. Unknown code: `404 session_not_found`, message “Session code not found. Claim your ticket to start a new session.”
6. Old tokens of the same session stay valid (two tabs). Logout revokes only the token used.

### 5.4 Staff login

`POST /api/auth/staff/login` with `{ "code": "..." }`. Compare with `hmac.compare_digest`. In demo mode the staff token is bound to the visitor's demo queue (from `X-Demo-Session`, or a new demo queue). Failures: generic `401 invalid_code`, with lockout (Section 15.2). `GET /api/config/public` returns `staff_code_hint` only when `DEMO_MODE=true`.

## 6. API Specification

### 6.1 Conventions

- Base path `/api`, JSON only, UTF-8. Same origin as the web app, so no CORS.
- Datetimes are ISO 8601 **with offset** in `Asia/Kuala_Lumpur` (for example `2026-12-08T15:35:00+08:00`). The database stores `timestamptz` (UTC). The UI never converts or calculates.
- IDs are UUIDs. Queue numbers are integers.
- Every response has an `X-Request-Id` header (also in logs).
- Error envelope for every non-2xx response:

```json
{ "error": { "code": "number_rejected", "message": "Reported number is lower than the last known number.",
             "details": { "reason": "lower_than_known" }, "retry_after_seconds": null } }
```

| HTTP | `code` | When |
| --- | --- | --- |
| 401 | `unauthorized`, `token_expired` | Missing, unknown, revoked or expired token |
| 401 | `invalid_code` | Wrong staff code |
| 403 | `forbidden` | Wrong role, or another session's data |
| 404 | `ticket_not_found`, `session_not_found` | Section 5.3 |
| 409 | `no_next_number`, `invalid_transition` | Staff action not possible in the current state |
| 422 | `validation_error` | Body fails validation |
| 422 | `number_rejected` | `details.reason` is `not_integer`, `lower_than_known`, `implausible_jump`, or `above_last_issued` |
| 429 | `rate_limited` | Includes `retry_after_seconds` and a `Retry-After` header |
| 503 | `service_unavailable` | Database unreachable after retry. The UI keeps its last data. |

### 6.2 Endpoints

| Endpoint | Auth | Purpose | Priority |
| --- | --- | --- | --- |
| `GET /api/health` (`?deep=1`) | None | Liveness. Deep: database latency and LLM calls used today (counts only) | P0 |
| `GET /api/config/public` | None | `demo_mode`, `timezone`, `staleness_limit_minutes`, `staff_code_hint` (demo only) | P0 |
| `POST /api/auth/student/claim` | None (+ optional `X-Demo-Session`) | Claim a ticket, create the session, return token | P0 |
| `POST /api/auth/student/resume` | None (+ optional `X-Demo-Session`) | Resume with the same code | P0 |
| `POST /api/auth/staff/login` | None (+ optional `X-Demo-Session`) | Check the access code, return a staff token | P0 |
| `GET /api/auth/me` | Any role | Role, session ID, expiry | P0 |
| `POST /api/auth/logout` | Any role | Revoke the token used | P0 |
| `GET /api/queue/state` | Student, staff | Resolved queue state (Section 7.2) | P0 |
| `GET /api/queue/events?limit=10` | Staff | Recent events for the event log (FR-16) | P0 |
| `GET /api/sessions/{id}` | Student (own) | Session view: queue, ETA, plan, flags. Runs a Layer 1 evaluation if due | P0 |
| `POST /api/sessions/{id}/message` | Student (own) | Return Plan or question to the agent | P0 |
| `POST /api/sessions/{id}/plan/negotiation` | Student (own) | Accept or decline the agent's earlier-departure proposal (button, no LLM) | P0 |
| `POST /api/sessions/{id}/report` | Student (own) | Student-reported current number (FR-11) | P0 |
| `POST /api/sessions/{id}/withdraw` | Student (own) | Withdraw (FR-15) | P0 |
| `POST /api/sessions/{id}/end` | Student (own) | End monitoring, remove push subscriptions | P0 |
| `GET /api/sessions/{id}/notifications` | Student (own) | In-app list | P0 |
| `GET /api/sessions/{id}/trace` | Student (own) | Decision trace | P0 |
| `GET /api/push/public-key` | None | VAPID public key | P0 |
| `POST /api/push/subscribe`, `DELETE /api/push/subscribe` | Student | Store or delete a subscription | P0 |
| `POST /api/push/test` | Student | Send a test push to the own session (3 per minute) | P0 |
| `POST /api/staff/action` | Staff | `call_next`, `skip`, `withdrawn`, `completed`, `started` | P0 |
| `GET /api/staff/summary` | Staff | Called number, active numbers, source, active session count | P1 |
| `GET /api/demo/scenarios` | None | Scenario list from `sim/` | P0 |
| `GET /api/demo/session` | Optional `X-Demo-Session` | Create or restore a demo queue | P0 |
| `POST /api/demo/view-as` | `X-Demo-Session` | Mint a student or staff token for the demo page's embedded views | P0 |
| `POST /api/demo/control` | `X-Demo-Session` | `play`, `pause`, `set_speed`, `set_scenario`, `reset` | P0 |
| `POST /api/demo/advance` | `X-Demo-Session` | Catch-up, evaluate, return clock (Section 12.3) | P0 |
| `POST /api/watch/tick` | `X-Tick-Token` | Cron entry point (Section 9.8) | P0 |
| `POST /api/watch/keepalive` | `X-Tick-Token` | Optional heartbeat write and housekeeping endpoint (Section 9.9; external cron-job.org removed) | P0 |

Appendix C v1.4 section 8 matches this table: `POST /api/sessions` was dropped (claim creates the session), and `plan/negotiation`, `end`, `view-as`, `advance`, `events` and `config/public` were added (Section 21).

### 6.3 Key shapes

**Session view** (`GET /api/sessions/{id}`, also inside claim and resume responses):

```json
{
  "session": { "id": "…", "status": "active", "queue_number": 42, "in_service": false,
               "flags": { "called": false, "possible_missed": false, "staff_confirmed_missed": false } },
  "queue": { "called_number": 27, "active_numbers": [27],
             "source": { "level": 1, "label": "Staff panel" },
             "updated_at": "2026-12-08T15:01:00+08:00", "queue_time": "2026-12-08T15:02:10+08:00",
             "freshness": "fresh", "stale": false, "reports_conflict": false, "is_synthetic": true },
  "eta": { "low": "2026-12-08T15:35:00+08:00", "point": "2026-12-08T15:42:00+08:00",
           "high": "2026-12-08T15:50:00+08:00", "confidence": "medium",
           "numbers_ahead": 15, "as_of": "2026-12-08T15:02:10+08:00" },
  "eta_unavailable_reason": null,
  "plan": { "available_from": "2026-12-08T15:30:00+08:00", "travel_minutes": 10, "buffer_minutes": 5,
            "safe_arrival_deadline": "2026-12-08T15:32:00+08:00", "leave_by": "2026-12-08T15:17:00+08:00",
            "conflict": false, "version": 2,
            "negotiation": { "status": null, "proposed_early_minutes": null } },
  "mode": "Rules", "llm_available": true
}
```

`eta` is `null` with a reason code when it cannot be computed: `no_queue_data`, `number_already_called`, `session_not_active`. `plan` is `null` until the student gives constraints. All times in this example are illustrative.

**Claim response:** `{ "token": "qp_…", "expires_at": "…", "role": "student", "demo_session_id": "…" or null, "session": <session view> }`.

**Message** (`POST /api/sessions/{id}/message`, body `{ "text": "Class until 3:30, 10 minutes walk" }`, max 500 characters):

```json
{ "reply": "Leave Block C by 3:17 PM. Your number is likely to be called between 3:35 and 3:50 PM.",
  "intent": "plan_update",
  "parsed": { "available_from": "…", "travel_minutes": 10, "buffer_minutes": 5 },
  "plan": { "…": "same as session view" },
  "negotiation": null, "session_status": "active", "mode": "Agent" }
```

`intent` is `plan_update`, `question`, `withdraw`, or `unclear`. If the text could not be parsed, `plan` stays unchanged and `reply` asks again.

**Report** (`body { "number": 29 }`): `200 { "accepted": true, "confidence_note": "low", "queue": {…} }` or `422 number_rejected`.

**Staff action** (`body { "action": "skip", "number": 42, "client_action_id": "<uuid>" }`): `200 { "event": {…}, "queue": {…}, "affected_sessions": 1 }`. A repeated `client_action_id` returns the first result without a second effect.

**Notification:** `{ "id", "type", "time", "text", "reason", "mode": "Agent" or "Rules" or "Rules fallback", "delivery": "push" or "in_app" or "failed" }`.

**Trace entry:** `{ "id", "time", "action", "label", "mode", "escalation_reason", "reason", "inputs": { "called_number", "numbers_ahead", "eta", "safe_arrival_deadline", "leave_by", "freshness", "previous_notification" }, "repeat_count", "notification_id" }`. `action` is one of the six PRD 4.3 actions: `silent`, `inform`, `leave_by`, `urgent`, `conflict_advisory`, `ask_refresh`. `label` is `null`, `Proactive replan`, or `Self-correction`.

**Demo session:** `{ "demo_session_id": "…", "scenario_id": "demo_flow", "clock": { "queue_time": "…", "status": "paused", "speed": 1 }, "slip": { "queue_number": 42, "ticket_code": "K7P2QX" }, "expires_at": "…" }`. `slip` is the physical queue slip the demo page shows.

**Tick:** `{ "status": "ok", "evaluated": 3, "notifications_sent": 1, "escalated": 0, "skipped_locked": 0, "duration_ms": 412 }`, or `{ "status": "idle" }` when nothing is active.

## 7. Queue Events, State and Sources

### 7.1 Events

Every change is an append-only row in `queue_events` (FR-16). Types: `called`, `skipped`, `withdrawn`, `service_started`, `completed`, `student_report`, `withdraw_request`, `reset`. Each has `source_level` (0 official, 1 staff, 2 student, 3 simulator), `occurred_at` (queue clock) and `recorded_at` (real time). `queue_state` is a cache of the latest resolved values plus the sets of skipped, withdrawn, completed and in-service numbers, and a `version` that increases with every event. Events and the cache are written in one transaction with a row lock on `queue_state`.

### 7.2 Resolving the current called number

1. For each source level, take its latest event that sets a called number (`called` for levels 0, 1, 3; accepted `student_report` for level 2).
2. Use the freshest-by-trust source: priority order **0, then 1, then 3, then 2**, picking the first whose latest event is not older than `staleness_limit` (default 5 minutes, assumption). A level 2 report never replaces a fresh value from another level.
3. If none is fresh, use the most recent event overall and set `stale = true`.
4. `freshness`: `fresh` up to `aging_after` (default 2 minutes), `aging` up to the staleness limit, `stale` beyond. `source` is the chosen event's level and label.
5. `reports_conflict = true` when two level 2 reports within 3 minutes differ by more than 1. The state then uses the lower validated value and ETA confidence is forced to `low` (FR-19 consensus is P1).

### 7.3 Student-reported number (FR-11)

Accept only if it is an integer, not lower than the last known called number, not more than `plausible_jump` above it (default 15, assumption) and not above `last_issued_number`. Otherwise `422 number_rejected` with the reason. A rejected report is still stored with `accepted = false` for the evaluation log. Reports never support a forfeit statement (PRD Section 5).

### 7.4 Staff action semantics (decided)

| Action | Effect |
| --- | --- |
| `call_next` | Sets called to the smallest number above the current one that is not skipped, withdrawn or completed, and not above `last_issued_number`. `409 no_next_number` if none. Event source level 1. |
| `skip(n)` | Marks `n` skipped. The session of `n`, if any, becomes `missed_confirmed` (the only staff-confirmed missed state). If `n` is the current called number and `SKIP_AUTO_ADVANCE=true` (default), also calls the next number. |
| `withdrawn(n)` | Marks `n` withdrawn. The session of `n`, if any, becomes `withdrawn` and gets the “return your number” notice. The Engine drops `n` from the ETA of numbers behind it (set `S` in A.1). |
| `completed(n)` | Marks `n` completed and closes its session. |
| `started(n)` | Optional, P1. Marks `n` in service (`service_started`). Without it a student already inside the room can see “may have been missed” once later numbers are called (Section 21). |

After any event, the backend sets `next_eval_at = now` for every active session behind the affected number and evaluates up to `event_eval_cap` (default 20) of them inline. The rest are left to the tick.

### 7.5 Session states

```
active -> completed          (staff completed)
active -> withdrawn          (student withdraw, or staff withdrawn)
active -> missed_confirmed   (staff skip)
active -> ended              (student ends session; push subscriptions removed)
ended  -> active             (resume with the same code, if not terminal)
```

Student `withdraw` closes the session immediately (PRD 4.4) and records a `withdraw_request` event that staff see in the event log. The number stays in the ETA of the numbers behind it until staff mark it `withdrawn` (QR-09: only staff cancel numbers).

**Derived flags** (never stored as a status): `called` is true when the resolved called number is at least the student's number. `possible_missed` is true when it is at least `n + possible_missed_offset` (default 4, equal to `k_f`) and the session is not `in_service`. The wording rule from Appendix C section 11 applies: “may have been missed”, and “forfeited” only for `missed_confirmed`.

## 8. Queue Engine Contract (Member 4)

The backend never computes ETA, `D_safe` or `L_depart` itself. It calls the Engine with:

```
EngineInput:  n, c, skipped_or_withdrawn_between (list of ints), t_now,
              call_times (called events in the last 60 minutes, ascending),
              A, T, W, k0, k_f, spread,
              data_age_seconds, aging_after_seconds, stale_limit_seconds,
              travel_minutes (optional), buffer_minutes (optional), available_from (optional)
EngineOutput: m, lambda_per_min, confidence ("high" or "medium" or "low"),
              eta {low, point, high}, d_safe, l_depart (null without travel_minutes),
              conflict {flag, needed_shift_minutes} (null without a plan), notes (list of reason codes)
```

Rules: `t_now` is always the queue clock. `skipped_or_withdrawn_between` is the set `S` of Appendix A.1. The Engine uses only the last `W` minutes of `call_times` for `lambda_obs` (the full 60-minute window is passed for offline evaluation). `D_safe` uses `m_safe = m + k_f` (Appendix A.4 and F section 4.2). The Engine returns a low-confidence, widened range when data is stale (A.3). If `c >= n` the Engine returns `m <= 0` and the backend reports `eta = null`, reason `number_already_called`. Signature and field names are fixed in the interface contract on 30 Nov.

## 9. Watch Pipeline

### 9.1 Triggers

| Trigger | LLM allowed | Notes |
| --- | --- | --- |
| Queue event (staff action, student report, simulator step) | No, mark due | Inline Layer 1 for up to `event_eval_cap` sessions |
| `GET /api/sessions/{id}` (page poll, 30 s) | **No** | Layer 1 only. A `NEED_LLM` result is stored as `pending_escalation` |
| `POST .../message`, `.../plan/negotiation` | Yes | Student is waiting for a reply anyway |
| `POST /api/demo/advance` | Yes | Demo page poll |
| `POST /api/watch/tick` | Yes | Handles `pending_escalation` and time-based triggers |

Rule: **no LLM call inside a plain GET.** Vercel functions are frozen after the response, so background work is not possible. Escalations that cannot run now are queued in `pending_escalation`.

### 9.2 Evaluation steps (`watch.evaluate(session, trigger, allow_llm)`)

1. Acquire the lock: `UPDATE sessions SET eval_lock_until = queue_now + 20 s WHERE id = $1 AND (eval_lock_until IS NULL OR eval_lock_until < queue_now) RETURNING id`. No row means another request is evaluating, so skip.
2. Resolve queue state (Section 7.2), load `S`, `call_times`, the plan and the notification history.
3. Call the Engine (Section 8).
4. Build a `WatchSnapshot` and call `gate.decide`.
5. If the result is `NEED_LLM`: with `allow_llm` and budget left (Section 9.6), call `agent.escalate`; otherwise store `pending_escalation` (GET) or use the Rules fallback decision (LLM down or capped, mode `Rules fallback`).
6. Validate the decision (preconditions, number check, minimum gap, dedupe key).
7. Write one `decisions` row (consecutive identical `silent` decisions only increase `repeat_count`).
8. If the action is not `silent`, call `notify.dispatch`.
9. Save the evaluation snapshot (last ETA, `lambda`, state version), compute `next_eval_at`, release the lock.

`next_eval_at` is the earliest of: `L_depart - lead`, `D_safe - 5 min`, last data time plus the staleness limit, `queue_now + 60 s` when `m <= 10`, otherwise `queue_now + 5 min`.

### 9.3 Layer 1 Rules Gate (pure, Member 1)

First matching row wins. All numbers and times come from the snapshot. Defaults are the experimental values of Appendix A.5 and live in `config.yaml`.

| # | Condition | Result |
| --- | --- | --- |
| 1 | Session not `active` | No evaluation |
| 2 | Session `missed_confirmed` and no notice sent yet | `urgent`, type `missed_confirmed` (the only “turn missed” wording) |
| 3 | `possible_missed` and no notice sent yet | `urgent`, type `possible_missed` (“may have been missed, please check with staff”) |
| 4 | `called` and not `in_service`, no `called` notice yet | `urgent`, type `called` |
| 5 | Data stale (age above the staleness limit) | `ask_refresh` (at most once per 5 minutes) |
| 6 | Plan conflict, first time or changed | `NEED_LLM(conflict_negotiation)` if the needed shift is at most `max_negotiation_shift` (default 15 min) and budget allows, else `conflict_advisory` template |
| 7 | `m <= 3` or `t_now >= D_safe - 5 min` | `urgent` template (once per tier) |
| 8 | `t_now >= L_depart - lead` (lead 5 min) | `leave_by` template (once per plan version, again if `L_depart` moves by 5 min or more) |
| 9 | A leave-by reminder was already sent and `L_depart` moved earlier by `replan_shift` (5 min) or more, or `lambda` changed by 30 percent or more with an ETA shift of 5 min or more | `NEED_LLM(replan)` (Proactive Re-Planning) |
| 10 | ETA shift 5 min or more since the last notified ETA, or `m <= 10` for the first time | `inform` template, respecting the minimum gap. If confidence is `low` or the source is level 2 only: `NEED_LLM(ambiguous)` |
| 11 | Otherwise | `silent`, with the reason code |

The band between 3 and 5 minutes of ETA shift is undefined in Appendix A.5. The default is `silent` unless another row applies. The minimum gap between notifications is 3 minutes, except for `urgent` types. Every outcome carries a `reason` string (for example “now is after leave-by minus 5 minutes”) that the UI shows as “Why?”.

### 9.4 Mode labels

| Label | Meaning |
| --- | --- |
| `Rules` | Layer 1 decided deterministically |
| `Agent` | Layer 2 (LLM) decided or phrased after a `NEED_LLM` |
| `Rules fallback` | Layer 1 had to decide because the LLM was down, timed out, capped, or failed validation |

A global `WATCH_MODE` setting (`agent`, `rules`, `basic`) lets the evaluation run all arms of PRD 13.2. `basic` uses fixed thresholds and no plan. The same pure `gate` is used by the evaluation scripts, so the Rules arm in the evaluation is the exact code that runs in production.

### 9.5 Layer 2 (LLM) rules

- The LLM is called only for: Return Plan parsing (cached per session and plan version), `NEED_LLM` escalations (`conflict_negotiation`, `replan`, `ambiguous`), and chat questions including “Why?” in a message.
- Tools run inside a `ToolContext(session_id, queue_id, t_now)` that the backend injects. The LLM can never pass a session or queue ID, so one student's session cannot be addressed through prompt text.
- The LLM receives the snapshot and returns one of the six actions plus optional text. The backend accepts an action only if its preconditions hold: `urgent` and `conflict_advisory` need the matching Gate condition, `leave_by` needs `t_now >= L_depart - lead - 5 min`, and `silent`, `inform` and `ask_refresh` are always allowed. The LLM may be quieter than the Rules, never louder than the facts allow.
- Every number or time in LLM text goes through `number_check` against the tool outputs. On failure, the backend uses the template and records `number_check_failed` in the trace.
- At most 4 tool calls per escalation. Each LLM call has a timeout of `llm_timeout_seconds` (default 8, must stay below the Vercel function limit, Appendix B.11 item 6).
- Self-correcting negotiation: Python computes the smallest feasible shift (`available_from - L_depart`, rounded up to the next minute). The LLM only phrases the proposal. Accept moves `available_from` earlier by that amount and recomputes the plan. Decline sends the conflict advisory and the withdraw option.

### 9.6 Cost and abuse caps

| Cap | Default (assumption) | On limit reached |
| --- | --- | --- |
| LLM calls per session | 5 | Rules fallback for the rest of the session |
| LLM calls per IP per hour | 20 | `429 rate_limited` on message, Rules elsewhere |
| LLM calls per day, all sessions | 500 `[CONFIRM]` with the account cap | Global Rules fallback |
| Messages per session per 10 minutes | 10 | `429` |
| Message length | 500 characters | `422` |

Counters: `sessions.llm_calls_used`, `rate_limits` rows, `llm_usage` per day. The spending cap on the provider account is the last defence (Appendix B.7).

### 9.7 Measuring the hybrid claim

The Appendix B and PRD figures “about 95 percent Rules, under 5 percent LLM” are targets, not results. Do not quote them in slides until measured. `decisions` stores mode and `llm_calls` for every evaluation, so the real share is one query (`SELECT mode, count(*) FROM decisions GROUP BY mode`). Keep that query in `db/metrics.sql`.

### 9.8 Tick endpoint (`POST /api/watch/tick`)

- Header `X-Tick-Token` compared in constant time. Missing or wrong: `401`, and nothing else happens.
- Early exit: if there is no active session on any open queue, return `{ "status": "idle" }`.
- Select due sessions: active, `next_eval_at <= queue clock`, or `pending_escalation` set. Demo queues are only included while `playing`. At most `tick_max_sessions` (default 50) per call, ordered by `next_eval_at`.
- Time budget `tick_time_budget_seconds` (default 20). Stop starting new evaluations when it is used up. Run LLM escalations with at most 3 in parallel.
- Idempotent: dedupe keys (Section 11.3) and the evaluation lock prevent duplicates when two ticks or a tick and a poll overlap.
- Housekeeping, at most once per hour: delete expired demo queues, rate-limit rows older than a day, push subscriptions with 5 or more failures. The daily keep-alive call runs the same housekeeping (Section 9.9).

### 9.9 Keep-alive endpoint (`POST /api/watch/keepalive`)

- Same token check as the tick. A wrong or missing token gives `401` and nothing else happens.
- Writes the single `heartbeat` row (`UPDATE heartbeat SET at = now() WHERE id = 1`), then runs housekeeping: delete expired demo queues, rate-limit rows older than a day, and push subscriptions with 5 or more failures.
- Optional on-demand call (external cron-job.org scheduler removed as of 1 Dec; active testing and demo traffic keep Supabase active). `GET /api/health?deep=1` is read-only and is not a keep-alive.
- Returns `{ "status": "ok", "heartbeat_at": "…", "deleted_demo_queues": 0 }`.

## 10. Agent Tool Contract

### 10.1 Tools (Appendix B.5 names)

| Tool | Input | Output | Backend rules |
| --- | --- | --- | --- |
| `get_queue_state` | none | Resolved state (Section 7.2) | Read only |
| `parse_constraints` | student text | `available_from_local`, `travel_minutes`, `buffer_preference` | Output validated (10.2). Counts as one LLM call |

*(Note: `claim_ticket_session` is intentionally not exposed to the LLM; ticket claim and resume run only through the IP-rate-limited `/auth/student/claim` and `resume` endpoints.)*
| `compute_eta` | none | Engine output | Calls `engine.compute` |
| `compute_return_plan` | plan fields | Engine output with `d_safe`, `l_depart`, `conflict` | Calls `engine.compute` |
| `send_notification` | `type`, `text` | Notification ID, or rejection reason | Number check, preconditions, minimum gap, dedupe |
| `get_notification_history` | none | Last 10 notifications of this session | Read only |
| `close_session` | `reason` (`withdrawn`, `ended`) | New status | Student request only. Does not touch the official number |

### 10.2 Return Plan parsing (Member 1 parses, Member 2 resolves)

- `parse_constraints` returns structured fields only, never times with dates: `{ "available_from_local": "15:30" or null, "travel_minutes": 10 or null, "buffer_preference": "minimal" or "normal" or "extra" or null }`.
- Python resolves the rest: a 12-hour or ambiguous time (“3:30”) becomes the next occurrence after the queue clock within the next 12 hours, in `Asia/Kuala_Lumpur`, on the queue's service date. `buffer_preference` maps to minutes (`minimal` 2, `normal` 5, `extra` 10, defaults in config).
- Validation: `travel_minutes` 0 to 120, `available_from` within the queue's service day. Anything else gives `intent: unclear` and a reply that asks again.
- The raw text is used only for this call and is **not stored**. Store the parsed fields and the plan version.

## 11. Notifications and Web Push

### 11.1 Types

`inform`, `leave_by`, `urgent`, `called`, `possible_missed`, `missed_confirmed`, `conflict_advisory`, `negotiation`, `ask_refresh`, `withdraw_reminder`, `completed`, `test`. Templates live in `notify/templates.py` (English, times formatted as `3:17 PM` in `Asia/Kuala_Lumpur`). Copy rules follow Appendix C section 11: ranges instead of exact times, “may have been missed”, “please return your physical number to Mailing Room staff”.

### 11.2 Delivery

1. Insert the in-app row first (FR-10). The in-app list is the source of truth and always matches what was pushed.
2. For each subscription of the session, send a web push with `pywebpush` (timeout 5 s). Payload: `{ "title": "QueuePilot", "body": "<short text>", "tag": "<session>-<type>", "data": { "notification_id": "…", "url": "/student" } }`. No names or ticket codes.
3. `404` or `410` from the push service: delete that subscription. Timeout or `5xx`: one immediate retry, then `push_status = failed` with `push_attempts` increased. The tick retries `failed` rows younger than 5 minutes once.
4. No subscription: `push_status = no_subscription` (shown as in-app).

### 11.3 Duplicate and spam control

`dedupe_key = type + ":" + fingerprint` where the fingerprint is the plan version for `leave_by`, the tier for `urgent`, the rounded ETA for `inform`, and so on. A unique index on `(session_id, dedupe_key)` makes a second insert a no-op. The minimum gap (3 minutes, `urgent` types exempt) is checked against the last notification of the session.

### 11.4 Subscriptions (FR-09)

`POST /api/push/subscribe` stores `endpoint`, `p256dh` and `auth` for the session. `DELETE` removes one or all subscriptions of the session (“Remove my subscription”). `end`, `withdraw`, `completed` and demo expiry also delete them. Tokens are used only for delivery (PRD Section 11).

## 12. Simulator and Demo Mode

### 12.1 Why a lazy clock

There is no running process, so the simulation cannot “play” on its own. The demo clock is a function of real time, and the simulation is brought up to date whenever a request arrives.

```
virtual_now = virtual_base + speed * (real_now - real_base)      while status = playing
virtual_now = virtual_base                                       while status = paused
```

`demo_runs` stores `scenario_id`, `seed`, `status`, `speed`, `virtual_base`, `real_base` and `applied_through` (the virtual time up to which scenario events are already stored). `play`, `pause`, `set_speed` and `reset` update the base values in one transaction.

### 12.2 Scenario contract (Member 4)

```
Scenario.init(seed, start_time) -> { last_issued, student_slip: {queue_number, ticket_code}, params }
Scenario.events_between(seed, start_time, t0, t1) -> [SimEvent(at, type, number, source_level, payload)]
```

Both are pure and deterministic: the same seed gives the same events. The default scenario `demo_flow` reproduces PRD Section 18 steps 1 to 9 with slip `#42` and ticket code `K7P2QX`. Other scenarios (Appendix C section 6.6): normal progression, queue accelerates, class conflict, stale data (the simulator stops emitting events), conflicting student reports, withdraw.

### 12.3 Catch-up (`demo.advance(queue_id)`)

1. Lock the `demo_runs` row (`SELECT ... FOR UPDATE`). A second tab or poll waits and then finds nothing left to apply.
2. Compute `virtual_now`. Fetch `events_between(applied_through, virtual_now)` from the scenario. Insert them as `queue_events` (queue clock timestamps), update `queue_state`, set `applied_through = virtual_now`.
3. Evaluate the active session of the queue (`allow_llm = true`) and return `{ "clock": {…}, "applied": n, "decisions": [...] }`.

`advance` is called by `POST /api/demo/advance` and also at the start of `GET /api/queue/state`, `GET /api/sessions/{id}` and every staff action on a demo queue, so every read sees an up-to-date simulation. The tick also advances playing demo queues as a safety net.

### 12.4 Isolation and cleanup

- Demo visitors use one shared queue (`GET /api/demo/session`) by default. Staff actions and student views from every device use the same queue. The first shared queue adopts the most recently staff-updated demo queue when one exists.
- `POST /api/demo/view-as` with `{ "role": "student" or "staff" }` mints a normal role token for the demo page's embedded views, so the role rules of Section 5.2 stay identical. The student view auto-claims the slip's ticket if unclaimed, otherwise resumes it.
- The shared demo queue expires after 10 years unless configured otherwise. Private demo queues (when `DEMO_SHARED_QUEUE=false`) expire after 24 hours. Housekeeping deletes expired queues and their data (`ON DELETE CASCADE`). Demo session creation is limited to 20 per IP per hour.
- Simulated data is never mixed with live data. `is_synthetic` is `true` for every demo queue and the UI banner depends on it.

### 12.5 Background tab and the push demo (resolved with Appendix C v1.4, see Section 21)

PRD Section 18 step 4 needs a push to arrive **while the demo tab is in the background**. A lazy clock only advances when requests arrive. Appendix C v1.4 (section 10) pauses polling on the student and staff pages when their tab is hidden, but the demo page must keep calling `POST /api/demo/advance` every 3 seconds even when hidden (browsers allow about one timer per second in a hidden tab), or the push will never fire. The cron tick (on during the demo day) is the second safety net, but at one call per minute it is too coarse for a 10x demo.

## 13. Data Model (DDL draft for `db/schema.sql`)

PostgreSQL 13 or newer (`gen_random_uuid()` is built in). All timestamps are `timestamptz`. Parameterised queries only.

```sql
CREATE TABLE queues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('demo','live')),
  service_date date NOT NULL,
  last_issued_number int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE TABLE queue_state (
  queue_id uuid PRIMARY KEY REFERENCES queues(id) ON DELETE CASCADE,
  called_number int,
  source_level smallint,
  updated_at timestamptz,
  skipped int[] NOT NULL DEFAULT '{}',
  withdrawn int[] NOT NULL DEFAULT '{}',
  completed int[] NOT NULL DEFAULT '{}',
  in_service int[] NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 0
);

CREATE TABLE queue_events (
  id bigserial PRIMARY KEY,
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('called','skipped','withdrawn','service_started','completed',
                                     'student_report','withdraw_request','reset')),
  queue_number int,
  source_level smallint NOT NULL CHECK (source_level BETWEEN 0 AND 3),
  accepted boolean NOT NULL DEFAULT true,
  session_id uuid,
  client_action_id uuid,
  occurred_at timestamptz NOT NULL,            -- queue clock (virtual in demo)
  recorded_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX queue_events_by_time ON queue_events (queue_id, occurred_at DESC);
CREATE INDEX queue_events_by_type ON queue_events (queue_id, type, occurred_at DESC);
CREATE UNIQUE INDEX queue_events_action_once ON queue_events (queue_id, client_action_id)
  WHERE client_action_id IS NOT NULL;

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  ticket_code char(6) NOT NULL CHECK (ticket_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  queue_number int NOT NULL,
  claimed_at timestamptz,
  UNIQUE (queue_id, ticket_code),
  UNIQUE (queue_id, queue_number)
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL UNIQUE REFERENCES tickets(id),
  queue_number int NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','completed','withdrawn','missed_confirmed','ended')),
  in_service boolean NOT NULL DEFAULT false,
  plan jsonb NOT NULL DEFAULT '{}',            -- parsed fields only, never raw text
  plan_version int NOT NULL DEFAULT 0,
  llm_calls_used int NOT NULL DEFAULT 0,
  last_state_version int NOT NULL DEFAULT -1,
  last_eval_at timestamptz,
  next_eval_at timestamptz,
  eval_lock_until timestamptz,
  eval_snapshot jsonb NOT NULL DEFAULT '{}',   -- last ETA, lambda, state version
  pending_escalation text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX sessions_due ON sessions (next_eval_at) WHERE status = 'active';

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type text NOT NULL,
  text text NOT NULL,
  reason text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Agent','Rules','Rules fallback')),
  dedupe_key text NOT NULL,
  push_status text NOT NULL DEFAULT 'pending'
    CHECK (push_status IN ('pending','sent','failed','no_subscription')),
  push_attempts int NOT NULL DEFAULT 0,
  last_error text,
  queue_time timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, dedupe_key)
);

CREATE TABLE decisions (
  id bigserial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  queue_time timestamptz NOT NULL,
  trigger text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Agent','Rules','Rules fallback')),
  action text NOT NULL CHECK (action IN ('silent','inform','leave_by','urgent',
                                         'conflict_advisory','ask_refresh')),
  label text CHECK (label IN ('Proactive replan','Self-correction')),
  escalation_reason text,
  reason text NOT NULL,
  inputs jsonb NOT NULL,
  notification_id uuid REFERENCES notifications(id) ON DELETE SET NULL,
  llm_calls int NOT NULL DEFAULT 0,
  latency_ms int,
  repeat_count int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX decisions_by_session ON decisions (session_id, id DESC);

CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz,
  failure_count int NOT NULL DEFAULT 0
);

CREATE TABLE auth_tokens (
  token_hash text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('student','staff')),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  session_id uuid REFERENCES sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE rate_limits (
  key text NOT NULL,                           -- e.g. 'claim_fail:<ip_hash>'
  window_start timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE llm_usage (
  day date PRIMARY KEY,
  calls int NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0
);

CREATE TABLE demo_runs (
  queue_id uuid PRIMARY KEY REFERENCES queues(id) ON DELETE CASCADE,
  scenario_id text NOT NULL,
  seed int NOT NULL,
  status text NOT NULL DEFAULT 'paused' CHECK (status IN ('paused','playing')),
  speed int NOT NULL DEFAULT 1,
  virtual_base timestamptz NOT NULL,
  real_base timestamptz NOT NULL,
  applied_through timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

Add to `db/schema.sql`:

```sql
CREATE TABLE heartbeat (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO heartbeat DEFAULT VALUES ON CONFLICT DO NOTHING;
```

**`db/supabase_hardening.sql`** runs on the Supabase project only, after `schema.sql` (the `anon` and `authenticated` roles do not exist on the plain local Postgres used for tests). Supabase can expose tables of the `public` schema through its Data API. The backend connects as the table owner through the pooler, and the owner bypasses row level security, so enabling it with no policies blocks the API roles without affecting the app:

```sql
ALTER TABLE queues ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE heartbeat ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
```

Standing rule: every migration that adds a table also enables row level security on it. If the Supabase dashboard offers a setting to stop exposing new tables to the Data API automatically, turn it on. Verify with the anon-key test in Section 17.

Rate-limit counter pattern: `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 1) ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1 RETURNING count`.

## 14. Configuration and Secrets

### 14.1 `config.yaml` (no secrets, all values are assumptions until measured)

| Key | Default | Used by |
| --- | --- | --- |
| `timezone` | `Asia/Kuala_Lumpur` | Parsing, formatting |
| `A`, `T` | 3 counters, 3 min | Engine prior (A.1) |
| `W`, `k0`, `spread` | 10 min, 5, 0.30 | Engine (A.2, A.3) |
| `k_f`, `possible_missed_offset` | 4, 4 | Engine D_safe, possible-missed flag |
| `buffer_minutes` | minimal 2, normal 5, extra 10 | Plan |
| `lead`, `urgent_m`, `urgent_before_dsafe` | 5 min, 3, 5 min | Gate (A.5) |
| `inform_shift`, `silent_shift`, `inform_m` | 5 min, 3 min, 10 | Gate |
| `replan_shift`, `replan_lambda_change` | 5 min, 0.30 | Gate row 9 |
| `max_negotiation_shift` | 15 min | Gate row 6 |
| `min_gap_minutes` | 3 | Notifications |
| `staleness_limit_minutes`, `aging_after_minutes` | 5, 2 | State resolver |
| `plausible_jump` | 15 | Student reports |
| `skip_auto_advance` | true | Staff `skip` |
| `student_token_ttl_hours`, `staff_token_ttl_hours` | 12, 8 | Auth |
| `demo_queue_ttl_hours` | 24 | Demo cleanup |
| `llm_calls_per_session`, `llm_calls_per_ip_hour`, `llm_calls_per_day` | 5, 20, 500 | Caps |
| `llm_timeout_seconds` | 8 | LLM adapter |
| `event_eval_cap`, `tick_max_sessions`, `tick_time_budget_seconds` | 20, 50, 20 | Watch |
| `watch_mode` | `agent` | `agent`, `rules`, `basic` |

### 14.2 Environment variables (Vercel project settings, never in the repository)

`DATABASE_URL` (the Supabase **transaction pooler** string, port 6543, see Section 16), `LLM_API_KEY`, `LLM_PROVIDER`, `LLM_MODEL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a `mailto:` address of the team), `TICK_TOKEN`, `STAFF_ACCESS_CODE`, `TOKEN_PEPPER`, `DEMO_MODE`.

## 15. Security, Privacy and Abuse Protection

### 15.1 Security

- Role and queue enforced on every request (Section 5.2). The UI route guard is never a security control.
- Parameterised SQL only. Pydantic validation on every body, JSON body limit 16 KB.
- Ticket codes: random from a 32-character alphabet, 6 characters. Guessing is blocked by the rate limits below, not by secrecy of the alphabet.
- Staff code, tick token and pepper are compared in constant time and never logged, returned or bundled into the web build (the hint is sent only when `DEMO_MODE=true`).
- Logs are JSON lines: request ID, route, status, duration, role. **Never** tokens, ticket codes, push endpoints, raw student text or raw IPs.
- Interactive API docs (`/docs`) are disabled in production. The OpenAPI file is committed to the repository for the team.
- **Supabase Data API.** The project is used only as Postgres. The app and `web/` never use a Supabase URL, anon key or service key. Row level security is enabled on every table, grants for `anon` and `authenticated` are revoked (`db/supabase_hardening.sql`), and a test proves that an anon-key REST request returns no data (Section 17).

### 15.2 Rate limits (assumptions)

| Key | Limit | Response |
| --- | --- | --- |
| Failed claim or resume, per IP | 10 per 10 minutes | `429`, wait 10 minutes |
| Failed staff login, per IP | 5 per 10 minutes, then a lockout that doubles from 60 seconds | `429` with `retry_after_seconds` |
| Student reports, per session | 10 per minute | `429` |
| Push test, per session | 3 per minute | `429` |
| Demo session creation, per IP | 20 per hour | `429` |
| LLM caps | Section 9.6 | Rules fallback or `429` |

The IP is read from the forwarded header and stored only as `HMAC(TOKEN_PEPPER, ip + date)` inside the counter key.

### 15.3 Privacy (PNC, handbook)

- Stored: random ticket codes, anonymous sessions, parsed plan fields (available time, travel minutes, buffer), notifications, decisions, queue events, push subscriptions. **Not stored:** names, student IDs, emails, parcel data, photos, raw chat text, raw IPs.
- The decision trace stores numbers and reason codes only.
- Student text is sent to the LLM provider for parsing. The UI privacy line and the disclosure table (Appendix B.6) must say so. The demo uses synthetic data, but a visitor could type anything, so the UI should tell students not to enter personal details.
- Push subscriptions are deletable on request and removed when a session ends.
- Retention: demo queues 24 hours. A live pilot would need a retention rule agreed with Mailing Room and the IT Office (PRD Section 15).

## 16. Reliability, Performance and Free-Tier Limits

| Topic | Requirement |
| --- | --- |
| Database access | `psycopg` 3 with a pool of at most 2 per function instance, connecting to the Supabase **transaction pooler** (shared pooler, port 6543). The Free plan's direct connection is IPv6 only, while the pooler works over IPv4. The transaction pooler does not support prepared statements, so set `prepare_threshold=None` in psycopg. `connect_timeout` 8 s, `statement_timeout` 10 s. **[Verify in spike step 2.]** |
| Region | Choose the Supabase region nearest Malaysia (Singapore if offered) and set the Vercel function region next to it if the Hobby plan allows. Every request makes several queries, so distance adds up. Measure query latency from the function in spike step 2. **[CONFIRM]** |
| Cold start and keep-alive | The first request after idle waits for the Vercel function to start. `GET /api/health?deep=1` is the warm-up call before the demo. A Supabase Free project pauses after about a week of low activity, so the daily `POST /api/watch/keepalive` job stays on until the results (Appendix B.2). If the project is paused, the API returns `503 service_unavailable` and the project must be restored from the dashboard |
| Request budget | Ordinary requests under 2 s. LLM paths under `llm_timeout_seconds` plus 2 s. Tick under 20 s |
| Concurrency | Row locks for event application and demo catch-up, evaluation lock per session, unique indexes for claims, dedupe keys and `client_action_id` |
| Supabase database size (500 MB per project on the Free plan, Appendix B.2) | Small rows plus 24-hour demo cleanup. Check size in the dashboard on 12 Dec |
| Backups | None on the Free plan. `db/schema.sql`, `db/supabase_hardening.sql` and a seed script are in the repository, and demo data is synthetic |
| LLM failure | Timeout, one retry for transient errors, then Rules fallback. The system must complete the whole demo with the LLM switched off (FR-17) |
| Time zone | Server runs in UTC. All parsing and formatting through `zoneinfo("Asia/Kuala_Lumpur")`. A test runs with `TZ=UTC` |
| Dependencies | `fastapi`, `uvicorn` (local only), `psycopg[binary,pool]`, `pydantic`, `pyyaml`, `pywebpush`, the LLM provider SDK, `pytest`. Check the deployed bundle size in spike step 3 |

## 17. Testing and Acceptance

Tests run against a local Postgres (not SQLite), with `db/schema.sql` applied to a fresh database. The push service and the LLM are mocked in unit tests, with one manual test against the real services.

| Test | Pass condition |
| --- | --- |
| Role matrix | Every cell of Section 5.2: student token on staff endpoints gives 403, staff token on session endpoints gives 403, no token gives 401 |
| Session isolation | Student A reads session of student B: 403. Token of queue A on queue B data: no access. In shared demo mode, browsers intentionally resolve to the same demo queue |
| Claim | Valid code claims and returns `#42`. Second claim: `ticket_not_found`. Resume with the same code works. Two simultaneous claims: exactly one wins |
| Code brute force | 11th failed claim from one IP in 10 minutes: 429 |
| Staff login | Wrong code: generic error, lockout after 5, constant-time compare. The code is absent from the repository and from `web/dist` (search the bundle) |
| Queue state | Source priority and freshness (Section 7.2), stale flag, `reports_conflict` |
| Student report | Lower number, implausible jump, above last issued, non-integer all rejected with the right reason |
| Staff actions | `call_next` skips withdrawn and skipped numbers, `skip` auto-advances, `withdrawn` removes the number from `S`, repeated `client_action_id` has no second effect |
| Session states | Every transition in Section 7.5, resume of a terminal session is read-only |
| Wording rule | `missed_confirmed` appears only after a staff `skip`. `possible_missed` never says “forfeited” |
| Engine contract | Return Plan example (class until 3:30, 10 minutes, conflict advisory) gives the same times when the server runs with `TZ=UTC` |
| Gate | Table-driven test for every row of Section 9.3, including precedence and the 3 to 5 minute band |
| Idempotency | Tick twice in the same minute: one notification. Tick plus poll overlap: one evaluation |
| GET without LLM | `GET /api/sessions/{id}` never calls the LLM (mock raises if called) and stores `pending_escalation` |
| LLM caps | Session cap, IP cap and daily cap each switch to `Rules fallback`, nothing crashes |
| LLM invention | Scenario tests (Member 1): the model proposes a number not in the tool output, the backend uses the template and records `number_check_failed` |
| Action preconditions | The LLM asks for `urgent` while no Gate condition holds: rejected |
| Notifications | In-app row always created. Push `410` deletes the subscription. Push failure shows `delivery: failed` |
| Demo clock | Pause, play, 5x speed, reset. Two concurrent `advance` calls apply each event once. Same seed, same events |
| Demo isolation | Staff taps in demo A do not change demo B |
| Background tab | With the tab hidden and `advance` polling, the leave-by push arrives (manual test on the demo laptop) |
| Tick | Wrong token: 401. No active sessions: `idle`. Housekeeping deletes an expired demo queue |
| Keep-alive | `POST /api/watch/keepalive` with the right token writes the heartbeat row and runs housekeeping. A wrong token gives 401 |
| Data API exposure | With the project's anon key, a REST request to `/rest/v1/sessions` (and the other tables) returns no data or an error. Repeated on 15 Dec |
| Fallback end to end | `watch_mode = rules` or LLM key removed: the whole PRD Section 18 flow completes with the `Rules` and `Rules fallback` chips |
| Contract | Responses match the OpenAPI file and the sample JSON used by Member 3 |

**Definition of done (backend):** all P0 rows pass against the production URL on 15 Dec, no secret is in the repository, the schema and `db/supabase_hardening.sql` apply to a fresh Supabase project, and any team member can redeploy.

## 18. Delivery Plan (Member 2, aligned with PRD Section 16, 17.2 and Appendix B.12)

| Dates | Work | Needed by |
| --- | --- | --- |
| 28–30 Nov | Accounts, repository, Vercel and Supabase spike steps 1 and 2 (29 Nov), push spike (30 Nov). **Interface contract by 30 Nov**: OpenAPI file, sample JSON, auth endpoints, Engine and Gate and Scenario signatures. A mock server returns the fixtures so `web/` can build in parallel | Member 3, 1, 4 |
| 1–2 Dec | Tick and keep-alive spike with token and idempotency (1 Dec). LLM round trip and time parsing with Member 1 (1 Dec). Spike review 2 Dec | All |
| 3–5 Dec | `db/schema.sql`, tokens, claim, resume, staff login, `me`, `logout` (**real auth endpoints needed by 3 Dec**), events and resolver, sessions, queue state and session endpoints, notification module | Member 3 (3 Dec), checkpoint 5 Dec |
| 6–8 Dec | `watch/` pipeline with the Gate and Engine, `demo/` clock and catch-up with Member 4's scenarios, staff actions and `view-as`, end-to-end push with Member 3 | Checkpoint 10 Dec |
| 9–10 Dec | Rate limits, LLM caps, student reports, negotiation endpoint, role-matrix and isolation tests. **Checkpoint 10 Dec: real browser notification end to end** | Member 3, 4 |
| 11–12 Dec | Hardening, housekeeping, Supabase status and size check, contract test against the OpenAPI file. **Freeze 12 Dec** | All |
| 13–15 Dec | Pre-submission checklist (Appendix B.10.3), backup video stored outside Vercel | Team leader submits 15 Dec |
| 17–20 Dec | Keep Vercel and Supabase active, keep-alive job on, warm-up before the final | |

Suggested build order inside Member 2's work: schema, tokens and claim, state and resolver, sessions and read endpoints, notifications, `watch/`, `demo/`, caps. Formulas and the Gate are never edited by AI coding tools without a unit test that fails first.

## 19. Traceability

| FR | Backend |
| --- | --- |
| FR-01, FR-02 | Claim, resume, `GET /api/queue/state`, resolver |
| FR-03, FR-04 | Engine contract (Section 8), evaluation on events and polls |
| FR-05 | `message`, `plan/negotiation`, Return Plan parsing (Section 10.2) |
| FR-06, FR-07, FR-08 | Gate rows 2 to 10, derived flags (Section 7.5) |
| FR-09, FR-10 | Notifications and push (Section 11) |
| FR-11 | `POST /api/sessions/{id}/report`, Section 7.3 |
| FR-12 to FR-14 | `POST /api/staff/action` |
| FR-15 | `withdraw`, staff `withdrawn`, Section 7.5 |
| FR-16 | `queue_events`, trace, notification history |
| FR-17 | Demo mode (Section 12), Rules fallback (Section 9.4) |
| FR-25 | `QueueSource` adapter interface (P1), source level 0 in the resolver |
| NFR: sessions protected | Section 5, Section 15 |
| NFR: consistent after refresh | State only in Postgres, restore by token and session ID |
| NFR: one claim per ticket, no duplicate sessions | Atomic claim, unique indexes |

## 20. Risks and Mitigation

| Risk | Mitigation |
| --- | --- |
| Interface drift between four members | Contract frozen on 30 Nov, OpenAPI file in the repository, contract test on 11 Dec |
| Hidden-tab demo never fires the push | Demo advance polling continues when hidden (Section 12.5), tick as a second net, manual test on the demo laptop |
| Supabase project paused or unreachable | Daily keep-alive write (always on), shared team email for the pause warning, status check on 15 Dec, restore from the dashboard, 503 handling in the UI |
| Tables reachable through the Supabase Data API | Row level security on every table, revoked API grants, no anon key in the app, anon-key test (Section 17) |
| Database connection errors from Vercel | Transaction pooler string (IPv4), prepared statements off, pool size 2, verified in spike step 2 |
| Double notifications | Evaluation lock, dedupe keys, unique index |
| LLM cost or latency | No LLM on GET, per-session and per-IP and daily caps, 8 s timeout, provider cap |
| LLM invents numbers or over-alerts | Number check, action preconditions, scenario tests |
| Student already in the room gets “may have been missed” | `started` action (P1) or wording “please check with staff”, listed in Section 21 |
| Judges share state | One shared demo queue with queue-scoped tokens |
| Staff code in demo build is public | Demo staff actions affect the shared demo queue (Section 12.4) |
| Time zone shifts by 8 hours | Queue clock and `zoneinfo`, test with `TZ=UTC` |
| Free-tier terms or limits differ | Re-check on each account (Appendix B.11), `DATABASE_URL` is portable Postgres |
| Member 2 overloaded (infrastructure, auth, Watch, demo) | Member 1 is backup and owns `gate.py`, the mock server and contract fixtures are done first, P1 items cut first |

## 21. Cross-Document Issues (resolved in v1.1)

All eleven issues found in v1.0 are settled. Where each one now lives:

| # | Issue | Resolution | Applied in |
| --- | --- | --- | --- |
| 1 | Background tab: the demo push needs requests while the tab is hidden | Demo page keeps polling `advance` when hidden (Section 12.5). The cron tick is only a second net | Appendix C v1.4 section 10, PRD v2.6 Section 18, Appendix B rev7 (B.4) |
| 2 | `POST /api/sessions` duplicated the claim | Dropped. Claim and resume return the session view | Appendix C v1.4 section 8 |
| 3 | Ticket code uniqueness | Unique per queue: `UNIQUE (queue_id, ticket_code)` | PRD v2.6 Section 11, Appendix B rev7 (B.4), Section 13 |
| 4 | No in-service signal, so “may have been missed” could show for a student inside | Optional staff action `started` (FR-27, P1) | PRD v2.6 Section 10, Appendix C v1.4 section 6.5 |
| 5 | Skip and withdrawn semantics were open | Defaults in Section 7.4. Member 3 and Member 4 confirm | Appendix C v1.4 sections 6.5 and 18, PRD v2.6 Section 10 |
| 6 | ETA shift of 3 to 5 minutes was undefined | Silent by default (Section 9.3) | PRD v2.6 Appendix A.5 |
| 7 | Appendix C lacked endpoints | Added `plan/negotiation`, `end`, `view-as`, `advance`, `events`, `config/public` and `client_action_id` | Appendix C v1.4 section 8 |
| 8 | Appendix B.4 layout had no `watch/` and `demo/` | Added under Member 2 | Appendix B rev7 (B.4, B.8), PRD v2.6 Section 17.1 |
| 9 | “About 95 percent Rules” was presented as a result | Worded as a target, measured with `db/metrics.sql` (Section 9.7) | PRD v2.6 Sections 4.3, 6.4, 13.3, Appendix B rev7 (B.5) |
| 10 | Spike dates differed between Appendix B.12 and PRD 17.2 | Appendix B.12 dates used | PRD v2.6 Section 17.2 |
| 11 | Raw student text goes to a third-party LLM provider | Stated in the UI, the PRD and the disclosure table. The text is not stored | Appendix C v1.4 sections 6.4 and 13, PRD v2.6 Sections 11 and 12, Appendix B rev7 (B.6) |

## 22. Open Decisions [CONFIRM] by 30 Nov

1. Exact Engine, Gate and Scenario signatures (Section 3.1) and the sample JSON.
2. Staff action semantics: **decided**, per Section 7.4 (`started` included as P1, `SKIP_AUTO_ADVANCE` enabled).
3. Demo polling interval: **decided, 3 seconds** while playing, and keeps running when the tab is hidden (Section 12.5).
4. Session meaning of “End session”: **decided**, closes monitoring via `POST /api/sessions/{id}/end` without marking the queue number withdrawn (Section 7.5).
5. Daily LLM call limit, matched to the provider account cap (Section 9.6). **[CONFIRM]**
6. Vercel function maximum run time (Appendix B.11 item 6), which fixes `llm_timeout_seconds` and the tick budget. **[CONFIRM]**
7. Database: **decided, Supabase Postgres (28 Nov)**, used only as managed Postgres. The code stays portable (Section 2, principle 8).
8. `/docs` in production: **decided, disabled in production** (Section 15.1).
9. Supabase region and the Vercel function region next to it (Section 16). **[CONFIRM]**
