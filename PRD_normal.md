# PRD — QueuePilot v2.6

**AI-Powered Queue Monitoring & Personal Return Assistant**

XMUM AI Agent Innovation Competition 2026

Version 2.6 · 28 November 2026 · Revision of v2.5

---

## Revision Summary (v2.5 → v2.6)

| # | Change | Where |
| --- | --- | --- |
| 1 | Database changed from Neon to Supabase Postgres (Free plan), used only as managed Postgres through the transaction pooler. A daily keep-alive job is added because Free projects pause after about a week of low activity | Sections 9, 17, Appendix B |
| 2 | Backend PRD added as Appendix D, companion to Appendix C (Frontend PRD) | Appendix D |
| 3 | Ticket codes are unique within one queue, not globally, so every demo queue can use slip `K7P2QX` | Section 11 |
| 4 | Staff action `started` added (FR-27, P1) so a student already in service is not told the turn may have been missed. Staff action semantics are defined in Appendix D section 7.4 | Section 10 |
| 5 | The “about 95%” and “under 5%” shares of Layer 1 and Layer 2 are targets, measured from the decision log, not results | Sections 4.3, 6.4, 13.3 |
| 6 | An ETA shift of 3 to 5 minutes is silent by default unless another condition applies | Appendix A.5 |
| 7 | The demo page keeps advancing the simulation while its tab is hidden, so the push in demo step 4 can arrive while another window is in front | Section 18 |
| 8 | Raw Return Plan text is sent to the LLM provider and is not stored. The UI tells students not to enter personal details | Sections 11, 12 |
| 9 | Plan by phase aligned with Appendix B.12 (push spike 30 Nov, tick and LLM round trip 1 Dec, review 2 Dec). Stale labels in Section 16 corrected | Sections 16, 17.2 |

## Revision Summary (v2.4 → v2.5)

| # | Change | Where |
| --- | --- | --- |
| 1 | Hybrid AI Agent strategy for cost & latency control: Python Rules Gate handles ~95% of clear-cut Watch decisions (0 LLM tokens) + template notifications; LLM called only for Return Plan parsing (cached per session), `NEED_LLM` edge-case Watch decisions, **Proactive Re-Planning** (multi-step tool chain on queue spikes), **Self-Correcting Conflict Resolution** (1-turn negotiation before advisory/withdraw), and `"Why?"` phrasing, with per-session & per-IP rate limits | Sections 4.2, 4.3, 6.2, 6.4, 9, Appendix A.5, Appendix B |

## Revision Summary (v2.3 → v2.4)

| # | Change | Where |
| --- | --- | --- |
| 1 | Ticket-code claim model: physical queue slip prints both queue number and a random 6-character alphanumeric ticket code; students enter only the ticket code in QueuePilot (auto-maps to queue number, one claim per ticket) to prevent guessing/hijacking other students' numbers | Sections 0, 4.1, 9, 10 (FR-01), 11, 12, 18, 21 |

## Revision Summary (v2.2 → v2.3)

| # | Change | Where |
| --- | --- | --- |
| 1 | Team ownership revised: the Queue Engine moves to Member 4 (together with the simulator, which uses the same formulas); the staff panel moves to Member 3 (one owner for the whole `web/` app); Member 2 focuses on infrastructure, API, database and notifications | Section 17.1, Appendix B.8 |
| 2 | A backup owner is named for every area, so no area depends on one person | Section 17.1 |
| 3 | Phase-by-phase plan per member, aligned with the Section 16 timeline | Section 17.2 |
| 4 | Working rules added: interface contract due 30 Nov, one owner per folder, daily check, cross Q&A rehearsal on 14 Dec, cost and quota owners | Section 17.3 |
| 5 | Team leader and on-site representatives to be named (**[CONFIRM]**) | Section 17.4, Appendix B.11 |
| 6 | Appendix B summary updated to revision 5 | Appendix B |

## Revision Summary (v2.1 → v2.2)

| # | Change | Where |
| --- | --- | --- |
| 1 | Web-first: all features, testing and the competition demo run on a desktop web browser. Phone support is last priority, optional, and dropped if not finished before the 12 Dec freeze | FR-09, FR-26, Scope Rule, Sections 12, 16, 18, 20, Appendix B |
| 2 | Demo step 4 shows a real browser push notification (desktop) instead of a real phone | Section 18 |
| 3 | Evaluation adds a Rules arm (Return Plan with fixed rules, no LLM): Baseline, Basic, Rules, Agent | Sections 13.2, 14, 18, 21 |
| 4 | Technology stack summary added, infrastructure spike scheduled by 2 Dec | Sections 9, 16, Appendix B |
| 5 | Wording: “safe-window” replaced by “safe arrival deadline” | Section 6.1 |
| 6 | Frontend decided: React with Vite | Appendix B |

## Revision Summary (v2.0 → v2.1)

| # | Change | Where |
| --- | --- | --- |
| 1 | Web push and in-app notifications promoted from P2 to P0 (Telegram dropped: interview allows web or app only) | FR-09, Scope Rule |
| 2 | New Queue Data Sources section: official feed, staff panel, student-reported number, simulator, with trust levels | Section 5 |
| 3 | New Return Plan feature: agent uses student’s personal constraints to compute leave-by time | Section 4.2, Appendix A |
| 4 | Technical Appendix with ETA, safe-arrival and notification formulas (tech stack deferred) | Appendix A, B |
| 5 | Staff interview completed: findings log added, hypotheses updated | Section 1.5, 22 |
| 6 | Memo item 8 (unable to collect) covered: QR-09, withdraw/cancel flow | Section 4.4, QR-09 |
| 7 | Cleanup: removed v1.2 terms, added on-site attendance and no-amendment rule, simplified staff dashboard and timeline | Throughout |
| 8 | Interview findings applied: official feed as primary source, web push replaces Telegram, photo feature removed, five-number rule confirmed | Sections 5, 10, 22, A.4 |

---

## 0. Executive Summary

QueuePilot = AI Agent helping XMUM students monitor parcel collection queue at Mailing Room 109, decide **when to leave and when to be back at counter**, so no missed turn.

Works alongside existing numbering system. Students receive a physical queue slip from Mailing Room staff showing their queue number and a random 6-character ticket code, then enter the ticket code into QueuePilot. QueuePilot maps the code to their queue number, tracks queue progress, estimates when number called, uses student’s own schedule and travel time to send personal “leave by” alert via web push notification in the browser (phone support is last priority and optional).

**Pitch:** “Your queue number tells you where you stand. QueuePilot tells you when to come back.”

**Core features**

1. **Join & Track:** claim physical queue slip using its 6-character ticket code (maps code to queue number, prevents number hijacking).
2. **Return Plan:** tell agent constraints (class, distance) in natural language, get personal leave-by time.
3. **Watch:** agent decides when to stay silent, inform, remind or warn urgently.
4. **ETA Engine:** Python computes ETA ranges and safe arrival deadline.
5. **Queue Control Panel:** staff update queue status with minimal effort.
6. **Simulator:** reproducible queue scenarios for demo and evaluation.

**Important:** QueuePilot does not replace official numbering system, change queue priority, or guarantee exact service time. Competition prototype uses synthetic data, not integrated with XMUM systems.

---

## 1. Problem Statement

### 1.1 Current Situation

Per official Mailing Room 109 memo dated 28 October 2026:

- Students must collect queue number from staff before waiting.
- One queue number per student.
- Number distribution starts 1:50 PM.
- Students must monitor display screen.
- If five subsequent numbers called before student arrives, turn forfeited, new number required.
- Students return number upon entering collection room.
- Students unable to collect must return number to staff.
- Student ID card required for verification.

Source: *Parcel Collection Queue Numbering System*, Mailing Room 109, 28 October 2026.

### 1.2 Identified Problems

Existing system organises order of service but does not help students manage waiting time.

- **P1 — Continuous monitoring:** students must keep checking display.
- **P2 — Uncertain waiting time:** students cannot plan classes, meals, other activities.
- **P3 — Missed turns:** five subsequent calls forfeit turn.

### 1.3 Key Claim to Validate

Under team assumptions (placeholder defaults: 3 counters, about 3 minutes per student; both are configurable inputs, see Section 8), roughly one number called per minute, so **five numbers can pass in about five minutes**. Student stepping away briefly can lose turn fast. Assumption until confirmed by interview and observation data (Section 1.5). If actual progression much slower, pitch shifts from “missed turns” to “time management”.

### 1.4 Problem Hypotheses

| ID | Hypothesis | Validation | Status |
| --- | --- | --- | --- |
| H1 | Students experience significant waiting times | Survey, observation | Pending |
| H2 | Students frequently check display | Survey | Pending |
| H3 | Some students have missed or nearly missed turn | Survey, staff interview | Pending (staff view: see Section 22) |
| H4 | Students prefer estimated calling times and leave-by alerts | User testing | Pending |
| H5 | Staff can provide minimal queue status updates | Staff interview | Inconclusive (yes/maybe/no), see Section 22; staff panel kept as fallback |

Hypotheses, not established findings.

### 1.5 Evidence Collection

- **Staff interview: completed.** Findings recorded in Section 22, must drive choice of primary data source (Section 5) and operational parameters (Section 8).
- **Student survey:** anonymous, 30–50 students, target completion **5 December 2026**.
- **Queue observation** (queue length, call intervals, service duration): only with permission, aggregate data only.
- No student names, student IDs, parcel tracking numbers or parcel contents collected.

---

## 2. Product Objectives

### 2.1 Goals

- G1: Reduce unnecessary physical waiting.
- G2: Help students estimate when number called.
- G3: Reduce missed turns via timely, personalised notifications.
- G4: Reduce need to continuously watch display.
- G5: Demonstrate meaningful AI Agent decision-making beyond fixed-threshold alerts.
- G6: Give staff better visibility into queue conditions with minimal extra work.

### 2.2 Non-Goals

QueuePilot will not:

- Replace official numbering system or issue official numbers.
- Let students reserve positions or get priority.
- Change order of service or automatically call or skip students.
- Guarantee exact calling times.
- Collect personal or confidential parcel information.
- Replace staff decisions.

---

## 3. Target Users

**Students (primary).** Register number, set personal constraints, see ETA, know when to leave and return, withdraw if cannot collect.

**Mailing Room staff (secondary).** Update queue status, skip numbers, confirm completions and withdrawals, stay in control of official process. Effort must be minimal (one-tap actions).

**Competition evaluators.** Assess autonomy, technical implementation, practical usefulness, reliability, demonstration quality.

---

## 4. Product Workflow

### 4.1 Module A — Join & Track

1. Student visits Mailing Room 109, receives physical queue slip printed with queue number (e.g. `#42`) and a random 6-character alphanumeric ticket code (e.g. `K7P2QX`).
2. Student opens QueuePilot, enters only the ticket code (no raw queue-number entry, preventing other students from guessing or hijacking turns).
3. QueuePilot verifies the ticket code (first claim binds the ticket to an anonymous session; re-entering the same code resumes that session), maps it to the queue number, and retrieves current queue state with data source and freshness.
4. QueuePilot starts anonymous monitoring for that queue number.

Example:

> Student enters ticket code `K7P2QX`. QueuePilot: “Ticket verified for #42. Current called number is 27 (source: staff panel, updated 1 min ago). Estimated call time: 3:35–3:50 PM.”

All displayed times illustrative until calculated by Queue Engine. Required input: 6-character ticket code only. No student ID or parcel information.

### 4.2 Module B — Return Plan (new)

Student may tell agent situation in natural language, e.g.: “I have class until 3:30, then I need 10 minutes to walk from Block C.”

1. LLM converts message into structured fields: `available_from`, `travel_minutes`, `buffer_preference` (**cached per session**; re-parsed only if the student updates their plan).
2. Queue Engine computes **safe arrival deadline** (`D_safe`) and **latest departure time** (`L_depart`) (Appendix A).
3. **Self-Correcting Conflict Resolution:** if `available_from > L_depart`, the agent does not stop at a static warning — it first proposes the smallest feasible adjustment (e.g., *"Your class ends at 3:30 and D_safe is 3:32. If you can leave 5 minutes early, you still make it. Can you do that?"*). If the student confirms, the plan updates; if not, the agent issues a conflict advisory and offers the withdraw flow.
4. Agent explains result, schedules notifications around leave-by time, not just queue position.

Examples:

- “Leave Block C by 3:20 PM. Your number is likely to be called between 3:35 and 3:50.”
- Conflict advisory (illustrative; based on the staff-confirmed five-number rule, Section 22 Q6): “Your class ends at 3:30 and the walk takes 10 minutes, so you would arrive around 3:40. Your number may be called from about 3:28 and the latest safe arrival is about 3:32 (conservative estimate). You are likely to be late and your turn may be forfeited. You can still go and check with staff, or return your number to staff and take a new one later.”

LLM never calculates times itself. Only parses constraints and phrases Engine’s results.

### 4.3 Module C — Watch (core agent feature)

Agent re-evaluates queue state on each relevant event using a **Hybrid Two-Layer Decision Gate** (to keep LLM cost and latency minimal):

- **Layer 1 — Python Rules Gate (target: about 95% of evaluations, 0 LLM tokens; to be measured from the decision log):** deterministic thresholds (Appendix A.5) handle clear-cut cases directly (e.g. unchanged queue → stay silent, `m ≤ 3` or number called → urgent template alert, clear conflict → conflict advisory, stale data → ask to refresh).
- **Layer 2 — LLM Escalation (target: under 5% of evaluations):** invoked only when Layer 1 returns `NEED_LLM` (ambiguous/multi-condition edge cases considering notification history and student context) or to run **Proactive Re-Planning** (multi-step tool chain when queue speed spikes: `get_queue_state` → `compute_eta` → `compute_return_plan` → `get_notification_history` → decide whether `L_depart` shifted enough to alert or stay silent) and compose advisory phrasing. Every notification and trace entry stores its `reason` string at decision time, so clicking `"Why?"` in the UI displays the stored reason without making an extra LLM call.

On each evaluation, the agent chooses one of:

1. Stay silent.
2. Send informational update (ETA changed meaningfully).
3. Send leave-by or return reminder.
4. Send urgent warning (number about to be called or has been called).
5. Send conflict advisory (personal constraints clash with safe arrival deadline).
6. Ask student to refresh (queue data stale).

Decision inputs: ETA range, safe arrival deadline, personal constraints, data freshness and source, previous notifications. Notification thresholds are experimental parameters (Appendix A.5).

Examples:

- Approaching: “About 12 numbers ahead. Estimated call: 3:35–3:50 PM.”
- Leave-by: “Leave now to be back before your number is likely called.”
- Called: “Queue number 42 has been called. Please report to the counter.”
- Possible forfeit: “Subsequent numbers have been called. Your turn may have been forfeited. Please check with Mailing Room staff.”

Agent must **never declare turn forfeited** unless staff-confirmed queue state supports it.

### 4.4 Module D — Withdraw / Cancel (new, memo item 8)

If student cannot proceed with collection:

1. Student tells QueuePilot (“I can’t collect today”).
2. Agent reminds student to **return physical number to staff**, as memo requires.
3. Session closed as *withdrawn*.
4. Staff mark number withdrawn in Control Panel, Engine removes it from ETA calculation of numbers behind it.

QueuePilot cannot cancel or return official number. Only staff can.

---

## 5. Queue Data Sources (new)

ETA only as good as queue data. QueuePilot supports four sources with explicit trust levels. **Primary source (interview result): read-only feed from the official queue system, if access is approved.** Staff panel, student-reported number and simulator are fallbacks (Section 22).

| Level | Source | Description | Can support forfeiture warning? |
| --- | --- | --- | --- |
| 0 | **Official queue system feed (read-only)** | Interview: queue status can be accessed by an external app and a digital system records called numbers. Needs written permission and technical details from Mailing Room / IT Office. | Yes, if the feed shows called numbers |
| 1 | **Staff Control Panel** | Staff tap “Next called”, “Skip”, “Withdrawn”, “Completed”. High trust (fallback if the official feed is unavailable). | Yes |
| 2 | **Student-reported number** | Student types number shown on display. | Only as “possible”, needs staff confirmation |
| 3 | **Simulator** | Synthetic data for demo, testing, evaluation. | Simulated only |

**Validation rules for student-reported numbers:**

- Must be integer, not lower than last known number, within plausible jump (default 15, assumption).
- Two or more consistent reports within short window raise confidence (P1).

**Transparency:** every ETA and message states source and freshness (e.g. “based on a student report 2 minutes ago”). If data older than staleness limit (default 5 minutes, assumption), ETA flagged low confidence, agent asks for refresh.

Lets prototype be honest about deployment: even if staff cannot update panel, system still works from student side.

---

## 6. AI Agent Responsibilities

### 6.1 Capabilities

| Capability | Description |
| --- | --- |
| Understand | Interpret natural-language input, including personal constraints |
| Monitor | Retrieve queue state with source and freshness |
| Estimate | Request ETA and safe arrival deadline calculations from Python |
| Plan | Combine safe arrival deadline with travel time and availability to produce leave-by time |
| Evaluate | Decide whether, when, how urgently to notify |
| Notify | Send alerts via web push and in-app |
| Respond | Explain changes, answer student questions |

### 6.2 Why this is an agent and not a notification app

Fixed-threshold notifier alerts everyone when queue reaches same point. QueuePilot decides **per student** using multi-step reasoning: it runs **Proactive Re-Planning** (chaining state, ETA, return-plan, and notification-history tools when queue pace shifts), performs **Self-Correcting Conflict Resolution** (negotiating an earlier departure before advising withdrawal), and stays silent when prior alerts or valid plans make another ping unnecessary. Difference measured against rule-based version in evaluation (Section 13).

### 6.3 Autonomy Boundaries

**Autonomous:** retrieve status, request calculations, compare queue conditions over time, decide on and send informational and reminder notifications, parse constraints, close sessions on student request.

**Staff-controlled:** call next number, skip number, confirm completion, confirm missed turn or withdrawal.

**Prohibited:** change priority, invent queue numbers or figures, declare student served or forfeited, override official rules, promise exact calling time.

### 6.4 Division of Responsibilities

- **LLM:** parses Return Plan constraints (cached per session), resolves `NEED_LLM` edge-case Watch decisions, and phrases advisory/escalated messages. `"Why?"` in the UI displays the stored `reason` string saved at decision time (no extra LLM call). Routine alerts (e.g., number called, urgent) use template strings.
- **Python Rules Gate:** handles the deterministic Watch decisions (target about 95%, to be measured) at zero token cost before escalating edge cases to the LLM, and serves as full fallback if the LLM API fails or hits rate limits.
- **Python Queue Engine:** all calculations (ETA, ranges, safe arrival deadline, leave-by).
- **Database:** stores queue state, sessions, events.
- **Staff:** control actual queue.

LLM must not calculate or invent operational figures. All numbers in messages come from tool outputs.

---

## 7. Queue Management Rules

| Rule | Description |
| --- | --- |
| QR-01 | Students obtain numbers from staff. |
| QR-02 | One number per student. |
| QR-03 | Distribution starts at 1:50 PM. |
| QR-04 | Students monitor their queue progress. |
| QR-05 | If five subsequent numbers are called before arrival, the turn is forfeited. |
| QR-06 | Students who miss their turn must obtain a new number. |
| QR-07 | Students return their number when entering the collection room. |
| QR-08 | Student ID verification remains mandatory. |
| QR-09 | Students unable to collect must return their number to staff (memo item 8). |

QueuePilot does not change these rules. Where exact interpretation unclear (e.g. whether fifth call or sixth number forfeits), conservative reading used, staff confirmation required (Appendix A.4).

---

## 8. Operational Model and Capacity

### 8.1 Known Operational Information

| Component | Information | Status |
| --- | --- | --- |
| Queue numbering | One number per student | Official memo |
| Distribution | From 1:50 PM | Official memo |
| Missed-turn threshold | Five subsequent numbers | Official memo |
| Unable to collect | Return number to staff | Official memo |
| Verification | Student ID card | Official memo |
| Active counters | Variable; configurable input (placeholder default 3) | Interview: no fixed figure, input-based |
| Retrieval staff | At least 5 | Team estimate, not asked, not used in formulas |
| Service duration | Variable; configurable input (placeholder default 3 min); observed call rate takes over when available | Interview: input-based |
| Operating hours | Unknown | Update from interview |
| Retrieval duration | Unknown | To be measured |

Team estimates must not be presented as official Mailing Room statistics. Rows marked “update from interview” must be replaced with confirmed values and sources before slides finalised.

### 8.2 Service Capacity

```
C = N_counters × (60 / T_service)
3 counters, 3 min each → C = 60 students/hour (theoretical)
```

Not measured capacity. Retrieval and other bottlenecks may reduce it.

### 8.3 Queue Timeline per Student

Number collected → monitoring registered → (optional) Return Plan → waiting → number called → entry to room → ID verification → package retrieval → handover and staff confirmation → completed.

---

## 9. System Architecture (component level)

```
STUDENT INTERFACE  ←→  NOTIFICATION CHANNEL (web push + in-app)
        |
   AI AGENT (LLM)  ← tool calling
        |
  +-----+---------------+------------------+
  |                     |                  |
Queue Engine        Queue State        Notification
(ETA, safe arrival deadline)  Manager            Manager
  |                     |                  |
  +----------+----------+------------------+
             |
          DATABASE
             |
   +---------+-----------+
   |                     |
Staff Control Panel   Simulator
(+ student-reported input)
```

| Component | Responsibility | Priority |
| --- | --- | --- |
| AI Agent | Interpret requests, plan, decide actions | P0 |
| Queue Engine | ETA ranges, safe arrival deadline, leave-by time | P0 |
| Queue State Manager | Maintain queue status and data source trust | P0 |
| Monitoring Manager | Verify ticket codes (one claim per ticket) and link anonymous sessions to queue numbers | P0 |
| Notification Manager | Deliver alerts via web push and in-app | P0 |
| Staff Control Panel | One-tap queue updates (minimal) | P0 |
| Simulator | Reproducible queue scenarios | P0 |
| Database | Queue state and event history | P0 |
| Analytics Dashboard | Queue performance review | P1 |

Technology stack: see Appendix B (revision 7). The web app is specified in Appendix C (Frontend PRD), the backend in Appendix D (Backend PRD), the AI agent in Appendix E (`ai_agent.md`), and the Queue Engine & evaluation in Appendix F (`engine.md`).

---

## 10. Functional Requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-01 | Claim an existing queue ticket using a 6-character random ticket code (maps code to queue number; prevents number hijacking) | P0 |
| FR-02 | Retrieve current queue status with source and freshness label | P0 |
| FR-03 | Display ETA as a range | P0 |
| FR-04 | Update ETA when queue conditions change | P0 |
| FR-05 | Return Plan: capture personal constraints and compute leave-by time | P0 |
| FR-06 | Notify when leave-by time or turn is approaching | P0 |
| FR-07 | Urgent notification when the number is called | P0 |
| FR-08 | Detect potential missed-turn condition (never declared without staff confirmation) | P0 |
| FR-09 | Web push notifications to the student's desktop browser (service worker, VAPID), shown by the operating system; no Telegram or other external messaging | P0 |
| FR-10 | In-app notification fallback | P0 |
| FR-11 | Student-reported current number (typed) | P0 |
| FR-12 | Staff: call next number | P0 |
| FR-13 | Staff: skip a number (staff-confirmed missed turn) | P0 |
| FR-14 | Staff: confirm service completion | P0 |
| FR-15 | Withdraw/cancel a session and mark a number as withdrawn (QR-09) | P0 |
| FR-16 | Record queue state changes | P0 |
| FR-17 | Simulation and fallback mode | P0 |
| FR-18 | Removed: display-photo input not needed (interview, Section 22 Q11) | Removed |
| FR-19 | Consensus of multiple student reports | P1 |
| FR-20 | Queue history | P1 |
| FR-21 | Notification history and analytics | P1 |
| FR-22 | User feedback on ETA accuracy | P1 |
| FR-23 | QR ticket scanning | P2 |
| FR-24 | Multilingual interface | P2 |
| FR-25 | Read-only adapter for the official queue status feed, only after written permission; fallbacks FR-11, FR-12, FR-17 | P1 |
| FR-26 | Phone support (last priority, optional): Android Chrome push test, PWA manifest, phone pairing to a demo session. Dropped if not finished before the 12 Dec freeze | P2 |
| FR-27 | Staff: mark a number as in service (`started`), so the student is not shown “may have been missed” | P1 |

Staff action semantics (call next, skip, withdrawn, completed, started) are defined in Appendix D section 7.4.

**Scope Rule.** If development behind: (1) remove P2, (2) remove P1, (3) simplify staff panel to single page. **Never remove** Watch module, Return Plan, web push notification channel, or at least one real-world data input path (FR-11). Phone support (FR-26) is the lowest priority of everything and starts only after all P0 work is done and tested.

---

## 11. Database and State Management

- **Tickets:** `ticket_code` (6-char uppercase alphanumeric, unique within one queue), `queue_number`, `claimed_at`, `session_id` (prevents duplicate claims or guessing).
- **Queue session:** anonymous session ID, `ticket_code`, `queue_number`, registration time, status (active, completed, withdrawn, possibly forfeited), personal constraints (travel minutes, availability time).
- **Queue state:** current called number, active service numbers, skipped, withdrawn and completed numbers, data source and last-updated timestamp.
- **Notification history:** session, type, time, trigger reason, delivery status.
- **Queue events:** called, skipped, withdrawn, service started, service completed, student-reported update.

No student identity or parcel details stored. Web push subscription token used only for delivery, deletable on request. Raw Return Plan text is not stored, only the parsed fields. The text is sent to the LLM provider to read times and walking time, and the UI tells students not to enter personal details.

---

## 12. Non-Functional Requirements

- Browser-based responsive interface. Desktop browser is the tested target; pages must stay readable in a phone browser. English UI and agent responses.
- ETA always shown as range with confidence label.
- Queue data consistent after page refresh.
- One-time claim per ticket code; no duplicate monitoring sessions for one number, and no hijacking via raw number entry.
- Simulated and real data clearly distinguished.
- Understandable error message when ETA unavailable.
- LLM-independent fallback (rule-based notifications) if LLM API fails.
- Notification delivery failure handled (retry, then in-app).
- Monitoring sessions protected from unauthorised access.

---

## 13. Evaluation and Testing

### 13.1 Three Layers

**Layer 1 — Queue simulation.** Compare systems on identical synthetic scenarios.

**Layer 2 — Agent scenario testing (20–30 cases):** normal and rapid progression, multiple counters, skipped and withdrawn numbers, approaching turn, already called, possible missed turn, invalid number, ambiguous input, attempts to make agent invent queue data, **conflicting personal constraints, stale data, conflicting student reports, withdraw request.** Measure scenario pass rate.

**Layer 3 — User testing (5–10 students):** ease of registration, ETA clarity, usefulness of leave-by alerts, understanding of when to return, satisfaction.

### 13.2 Systems Compared

1. **Baseline:** existing system, students watch display.
2. **QueuePilot Basic:** ETA plus fixed notification thresholds, no personal context, no LLM decisions.
3. **QueuePilot Rules:** ETA plus Return Plan (personal leave-by time) with fixed rule-based notification logic (Appendix A.5), no LLM decisions. This is the same mode used as the fallback when the LLM API fails.
4. **QueuePilot Agent:** ETA plus Return Plan plus LLM decisions and natural-language interaction.

Basic vs Rules shows the value of personalisation. Rules vs Agent isolates what the LLM adds (natural-language input, ambiguous or conflicting information, explanations). If the Agent does not beat Rules on a metric, report it honestly.

### 13.3 Metrics

Average and maximum waiting time, time at Mailing Room, throughput, missed-turn rate, ETA error, ETA interval coverage, notification lead time, notifications per student, decision mix by mode (Rules, Agent, Rules fallback), **leave-by success rate (arrived by D_safe)**, **notification delivery rate**, scenario pass rate, user satisfaction.

### 13.4 Sensitivity Analysis

Service duration (1–4 min), number of counters, arrival patterns, share of students stepping away, queue speed, notification thresholds, student response time, **data source quality (staff-confirmed vs student-reported vs stale).**

All unverified values labelled assumptions.

### 13.5 Honest Reporting

Simulation results show behaviour under defined assumptions. Do not prove real Mailing Room improvement. Real impact needs approved pilot with real measurements.

---

## 14. Competition Rubric Mapping

| Rubric | QueuePilot Evidence |
| --- | --- |
| Problem Identification (20%) | Official memo, staff interview, student survey, observation data |
| Innovation and Creativity (20%) | Personal Return Plan, context-aware decisions, five-number rule adaptation, Basic vs Rules vs Agent comparison |
| Functionality and Technical Implementation (25%) | LLM tool calling, Python Queue Engine with documented formulas, multi-source data with trust levels, simulator, scenario tests |
| Practical Application and Impact (20%) | Compatible with existing procedure, works without staff integration, pilot path |
| Presentation and Demonstration (15%) | Live end-to-end demo with real notification, prepared Q&A |

**Innovation positioning.** Queue monitoring not new. QueuePilot’s contribution = combination of personalised leave-by planning, context-aware notification decisions, adaptation to five-number rule, natural-language interaction, staff-controlled operations. We do not claim to have invented virtual queues.

---

## 15. Impact, Feasibility and Scalability

**Pilot stages.** Stage 0: simulation. Stage 1: read-only pilot using aggregate queue updates or student-reported numbers, no change to official procedures. Stage 2: compare estimated and actual calling times, measure notification usefulness.

**Requirements for real deployment:** approved queue status source, Mailing Room management permission, approved notification method, data protection review. Prototype needs no access to XMUM databases.

**Scalability.** Adaptable to administrative counters, student service centres, clinics, other parcel facilities. Operational parameters configurable. LLM use limited to natural-language interaction and meaningful decision points to control API cost.

**Expected impact (hypotheses until validated):** less screen watching, better time management, fewer missed turns if students respond to alerts, better visibility of queue conditions through aggregate data.

---

## 16. Development Timeline

**28 November – 16 December 2026**

| Date | Focus | Deliverable |
| --- | --- | --- |
| 28–30 Nov | Finalise PRD v2.6, record interview findings, launch survey, decide stack, start infrastructure spike | PRD v2.6, Appendix B rev 7, Appendices C and D, survey live |
| 1–5 Dec | Queue Engine, simulator, state, registration; infrastructure spike passed by 2 Dec | Registration and ETA working |
| 6–8 Dec | Agent, Return Plan, Watch, web push notification channel | Personalised notifications arriving in the desktop browser |
| 9–10 Dec | Minimal staff panel, student-reported input, integration | End-to-end prototype |
| 11–12 Dec | Simulation, scenario tests, user tests | Evaluation results |
| 12 Dec | **Feature freeze** | Stable prototype |
| 13–15 Dec | Slides, video, deployment, full pre-submission test | Submission package |
| 16 Dec | **Submission deadline** | Final submission |
| 17–18 Dec | Qualification review. 18 Dec: shortlist announced |  |
| 20 Dec | **Final competition, on-site at XMUM** | Hosting must stay active. Team leader plus 1–2 representatives must attend. |

Checkpoints: 2 Dec infrastructure spike passed (Appendix B.12); 5 Dec registration and ETA work; 10 Dec Watch works end-to-end with a real browser notification; 12 Dec feature freeze. Phone support (FR-26) is the last priority: it starts only after all P0 work is done and tested, and is dropped if it is not finished before the freeze.

**No amendments or resubmissions allowed after submission.** 15 Dec pre-submission test mandatory.

---

## 17. Team Responsibilities

### 17.1 Ownership

| Member | Owns | Folders | Backup |
| --- | --- | --- | --- |
| 1 | AI agent: prompts, tool calling, Return Plan parsing, number check, scenario tests, LLM cost control | `agent/`, `tests/` (agent scenarios) | Member 4 |
| 2 | Infrastructure and integration: Vercel, Supabase, FastAPI, database schema, state, sessions, web push, tick and keep-alive endpoints, Watch pipeline, demo mode, deployment | `api/`, `db/`, `state/`, `sessions/`, `notify/`, `watch/`, `demo/`, `vercel.json` | Member 1 |
| 3 | The whole `web/` app: student, staff and demo pages, push subscribe UI; after 13 Dec: main slides and demo video | `web/` | Member 2 |
| 4 | Queue Engine (Appendix A) with unit tests, simulator, evaluation, survey | `engine/`, `sim/`, evaluation scripts | Member 3 |

Why the Engine is with Member 4: it is a set of pure functions with no I/O, and the simulator uses the same formulas (call rate, ETA range, safe arrival deadline), so one owner keeps them consistent and tests one against the other. Why the staff panel is with Member 3: the student, staff and demo pages are one React app that shares one demo-session hook (Appendix B.4).

Every member must still be able to explain the full architecture and the agent's responsibilities.

### 17.2 Plan by phase (aligned with Section 16)

| Phase | Member 1 | Member 2 | Member 3 | Member 4 |
| --- | --- | --- | --- | --- |
| 28–30 Nov | Tool schema, mock tools returning sample Engine output, draft prompt | Accounts, repository, spike on Vercel and Supabase (29 Nov), web push spike (30 Nov), interface contract (Appendix D) | Vite shell, routing, push subscribe button | Survey live, Engine function signatures, test skeleton |
| 1–2 Dec | LLM round trip and time parsing (with Member 2) | Tick and keep-alive endpoints (1 Dec), spike review on 2 Dec | Student page, first version | Engine A.2–A.4 (external cron-job.org dropped; event/poll/demo-advance driven), **hand over A.5 threshold defaults and test fixtures to Member 1 (2 Dec)** |
| 3–5 Dec | Agent loop with mock tools, number check, **`gate.py` first version with table-driven tests (3 Dec)** | Database schema, state, sessions, registration and status endpoints, notification module | Student page: registration, ETA range, freshness label, Return Plan form | Simulator with five-number rule scenarios |
| 6–8 Dec | Connect agent to the real Engine and API, Return Plan | Watch module (events and tick) and demo mode with Member 4's scenarios, end-to-end push with Member 3 | Demo page, decision trace view | Simulator connected to `/demo`, demo scenarios |
| 9–10 Dec | Scenario tests (20–30 cases), rule-based fallback | Rate limits, per-session LLM limit, student-reported number (FR-11) | Minimal staff page (Next, Skip, Withdrawn, Completed) | Evaluation scripts, user-test design |
| 11–12 Dec | Agent fixes from test results | Deployment hardening, Supabase keep-alive and size check | User tests with Member 4 | Run simulation: Baseline, Basic, Rules, Agent, plus sensitivity |
| 13–15 Dec | Agent slides, optional Word proposal | Pre-submission checklist (Appendix B.10.3), backup video stored outside Vercel | Main slides and demo video | Evaluation slides and charts |
| 15–16 Dec | Full pre-submission test by all members; the team leader submits on 15 Dec once the test passes (16 Dec is the deadline and the buffer) | | | |
| 17–20 Dec | Cross Q&A rehearsal, keep Vercel and Supabase active, warm up before the final | | | |

Checkpoints are unchanged: 2 Dec infrastructure spike passed, 5 Dec registration and ETA work, 10 Dec Watch works end-to-end with a real browser notification, 12 Dec feature freeze.

### 17.3 Working rules

1. **Interface contract by 30 Nov.** The Engine output (ETA low, point and high; `D_safe`; `L_depart`; conflict flag; freshness), the API endpoint list and the agent tool schemas are written down and agreed. After that, the agent, web app and Engine are built in parallel against mock data and connected from 6 to 10 Dec.
2. **One owner per folder.** Changes in another member's folder go through a pull request reviewed by the owner. After the 12 Dec freeze, only tested bug fixes.
3. **Daily 10-minute check** for blockers.
4. **Cross Q&A rehearsal on 14 Dec.** Each member answers questions about another member's area, because judges' questions are scored (Section 14).
5. **Cost and quota owners.** Member 1 owns the LLM spending cap and the receipts. Member 2 owns the Supabase keep-alive and project status check. The reimbursement claim (Appendix B.7) must be signed by all four members and sent by 29 Dec.

### 17.4 Attendance on 20 Dec

- Team leader: **[CONFIRM]** (required on site).
- On-site representatives (one to two): **[CONFIRM]**.
- Pitch parts and Q&A topics are assigned to those who attend. Members who do not attend prepare answers and notes for their own area.

---

## 18. Presentation and Demonstration

10-minute presentation + 5-minute Q&A.

| Time | Content |
| --- | --- |
| 0:00–1:30 | Problem, official memo, interview and survey evidence |
| 1:30–2:30 | Solution and differentiation |
| 2:30–6:30 | Live demonstration |
| 6:30–8:30 | Evaluation: Baseline vs Basic vs Rules vs Agent |
| 8:30–9:30 | Practical impact and pilot path |
| 9:30–10:00 | Conclusion |

**Demo scenario**

1. Student gets physical slip (Queue #42, code `K7P2QX`) and enters ticket code `K7P2QX` into QueuePilot.
2. Student says: “Class until 3:30, 10 minutes’ walk.”
3. QueuePilot reports current number 27 and safe arrival deadline.
4. Queue progresses to 35. Agent recalculates, sends leave-by alert **as a real browser push notification** (desktop, shown while the QueuePilot tab is in the background).
5. Queue accelerates. Agent sends urgent reminder.
6. Student-reported update arrives (via a planned freshness gap in `demo_flow`). Agent shows source and confidence.
7. Presenter taps Call Next in the staff view to call 42. Agent informs student.
8. Presenter taps Completed in the staff view to confirm collection. Session marked completed.
9. (Optional) Show withdraw case.

Accelerate queue progression in simulator to fit time limit.

The demo page keeps advancing the simulation while its tab is hidden (it keeps polling `POST /api/demo/advance`), because the simulated clock only moves when requests arrive. Without this, the push in step 4 would not fire while another window is in front.

**Expected judge questions:** why not just watch display; how accurate is ETA; what if queue suddenly speeds up; how are multiple counters handled; what if student misses turn; what makes this an agent and not a notification app; does Mailing Room management approve; where does queue data come from if staff cannot update; how is privacy protected; what if LLM API fails.

---

## 19. Competition Compliance

- Eligibility: XMUM undergraduate or postgraduate students. Teams of 1–6, one project per participant.
- All proposals, slides, demonstrations in English.
- Submission via online form by **16 December 2026**: slides and prototype access details. Word proposal optional but recommended.
- Project must be original. Disclose all tools, AI models, frameworks, hosting platforms, AI coding tools.
- No Personal, Non-Public or Confidential (PNC) information. Prior permission required for non-public operational information.
- Staff engagement arranged in advance through IEC or relevant contact.
- On-site attendance mandatory 20 December, team leader present.
- API reimbursement: maximum RM150 per team, one claim, official receipts and proof of payment, claim form signed by all members, email to innovation@xmu.edu.my by 29 December 2026, subject to IEC and Finance approval.

---

## 20. Risks and Mitigation

| Risk | Mitigation |
| --- | --- |
| No access to live queue data | Simulator plus student-reported input (Section 5) |
| Staff cannot update a panel | Student-reported fallback; demonstrate with simulator, state limitation |
| Student-reported number is wrong | Validation rules, consensus, never used alone for forfeiture warnings |
| ETA inaccurate | Ranges, confidence labels, validation against real data |
| Queue suddenly speeds up | Recalculate on every relevant event, conservative safe arrival deadline |
| Student misses notification | Web push plus in-app, urgent alerts, delivery retry |
| Web push fails during demo (permission denied, OS notification settings, venue network, offline) | Permission granted and OS settings checked on the demo laptop beforehand, phone hotspot as network backup, in-app fallback, recorded backup video |
| Phone support not finished | Last priority and not a requirement. The demo is complete on the web without it. Dropped if not done before the 12 Dec freeze |
| Agent hallucinates queue data | All numbers come from tools, scenario tests for invention attempts |
| LLM API failure | Rule-based fallback |
| Interview contradicts assumptions | Update Section 8 and Appendix A parameters before slides final |
| Privacy concerns | Anonymous sessions, synthetic data, no photos |
| Insufficient time | Prioritise P0, apply Scope Rule |
| Submission cannot be amended | Mandatory 15 Dec pre-submission test |
| Hosting failure | Stable deployment, backup video |

---

## 21. Definition of Done

QueuePilot v2.6 complete when:

- Students can claim their queue ticket using the printed 6-character ticket code and set personal constraints.
- System shows queue state with source and freshness.
- Python calculates ETA range, safe arrival deadline, leave-by time.
- ETA updates when queue conditions change.
- Agent decides between silence, information, reminder, urgent, advisory messages.
- Notifications reach the desktop browser through web push, and in-app.
- Five-number rule represented in simulator and Engine.
- Staff can call, skip, mark withdrawn, complete entries.
- Students can withdraw, reminded to return number.
- Queue events recorded.
- LLM-independent fallback exists.
- Simulation, scenario tests, user tests completed, including Baseline vs Basic vs Rules vs Agent.
- Interview findings reflected in operational parameters.
- All members can explain architecture and agent responsibilities.

---

## 22. Interview Findings Log and Remaining Questions

Staff interview done. **Rows 1–6, 10 and 11 are filled in. Rows 7, 8, 9 and 12 still need answers before finalising.** Each finding must state impact on PRD.

| # | Question | Finding (fill in) | PRD impact |
| --- | --- | --- | --- |
| 1 | Can queue status be accessed by an external app? | Yes. Technical details and permission not yet known. | Section 5: official feed becomes Level 0 primary source, subject to written permission; FR-25 added |
| 2 | Is there a digital system recording called numbers? | Yes, a software system exists. | Section 5; call history can feed the call-rate estimate (A.2) once access is approved |
| 3 | Can staff provide updates through a simple panel? | Inconclusive (yes / maybe / no). | H5 stays inconclusive; panel (FR-12 to FR-15) kept as fallback and for demo, no reliance on staff effort |
| 4 | How many counters serve at the same time? | No fixed number; taken from user input (flexible). | Section 8, A.1: `A` is a configurable input, placeholder default 3 |
| 5 | Actual average and range of service duration? | No fixed value; taken from user input (flexible). | Section 8, A.1: `T` is a configurable input, placeholder default 3 min |
| 6 | How does the five-subsequent-numbers rule work in practice (fifth call or sixth number)? | If five numbers after the student's own number have been called and the student has not arrived, the turn is forfeited. | QR-05, A.4: reading confirmed; `k_f = 4` kept as a one-number safety margin, configurable |
| 7 | How are skipped and absent numbers recorded? | \[fill in\] | FR-13, FR-15 |
| 8 | How often do students miss their turn? | \[fill in\] | H3, Section 1.3 |
| 9 | Can aggregate queue data be used for a pilot? | \[fill in\] | Section 15 |
| 10 | Which notification methods are acceptable? | Web or app notifications only. | FR-09 changed to web push; Telegram removed |
| 11 | Are photos of the display screen acceptable? | Not needed; feature removed. | FR-18 removed |
| 12 | What privacy and operational approvals are needed? | \[fill in\] | Section 15 |

---

## Appendix A — Queue Engine Formulas (draft, parameters are assumptions)

### A.1 Definitions

- `n`: student’s queue number. `c`: current called number. `t_now`: current time.
- `S`: confirmed skipped or withdrawn numbers between c and n.
- `A`: active counters. `T`: mean service cycle time per student per counter in minutes (including retrieval). Both are configurable inputs (set by staff, student or simulator); the observed call rate takes over as data accumulates (A.2).
- `m`: calls still needed until n called: `m = (n − c) − |S|`.

### A.2 Call rate

```
λ_prior = A / T                       (numbers per minute)
λ_obs   = calls in last W minutes / W (default W = 10)
α       = min(1, k / k0)              (k = observed calls in window, k0 = 5)
λ       = α·λ_obs + (1 − α)·λ_prior
```

With little observed data, estimate leans on prior. Late in queue, observed speed dominates.

### A.3 ETA range

```
ETA_point = t_now + m / λ
ETA_low   = t_now + m / λ_high
ETA_high  = t_now + m / λ_low
```

`λ_high` and `λ_low` come from 80th and 20th percentile of observed call rates. When data insufficient, use ±30% around λ (assumption), mark ETA low confidence. If data source stale, widen range and flag it.

### A.4 Safe arrival deadline and leave-by time

Reading of the five-number rule assumed: after number `n` is called, if five subsequent numbers (n+1 … n+5) are called before the student arrives, the turn is forfeited. Being called is therefore not yet a forfeit. This reading is **confirmed by staff** (Section 22 Q6). `k_f = 4` keeps a one-number safety margin and stays configurable.

```
k_f       = 4   (five-number rule confirmed by staff; 4 keeps a one-number safety margin)
m_safe    = m + k_f
D_safe    = t_now + m_safe / λ_high              ARRIVAL time: latest safe arrival at the counter
L_depart  = D_safe − (travel_minutes + buffer)   DEPARTURE time: latest time to leave
```

Two separate outputs, one arrival time and one departure time. Never combine them in one range. Arriving before `D_safe` is safe by the Engine's conservative estimate, so there is no lower bound. Earlier drafts used the terms "safe return window" and "safe window"; both now mean arriving before `D_safe`. Using `m_safe = m + k_f` matches `ETA_low` of number `n + k_f` when no number after `n` is skipped, and stays safe when staff skip numbers beyond `n` (since skipped numbers are never called and do not count toward the five-number rule). For information, the agent may also show the call-time range `ETA_low(n)` to `ETA_high(n)`.

Using `ETA_low` of the later number is deliberately conservative, since the queue may speed up. Conflict check: if `available_from > L_depart` (equivalently `available_from + travel_minutes + buffer > D_safe`), the Engine returns a conflict flag and the agent issues a conflict advisory.

### A.5 Notification triggers (experimental defaults)

| Condition | Action |
| --- | --- |
| ETA shift < 3 min and no threshold crossed | Silent |
| ETA shift 3 to 5 min and no other condition | Silent (default, tuned in the sensitivity analysis) |
| ETA shift ≥ 5 min, or m ≤ 10 | Informational update |
| `t_now ≥ L_depart − lead` (lead = 5 min) | Leave-by reminder |
| m ≤ 3, or `t_now ≥ D_safe − 5 min` | Urgent reminder |
| Number called | Urgent “called” notice |
| Subsequent numbers called, staff-confirmed | Forfeit notice, guide to a new number |
| Conflict flag | Conflict advisory (once, then on change) |
| Data stale > 5 min | Ask student to refresh |

All thresholds tuned in sensitivity analysis. Minimum gap between notifications (default 3 minutes, except urgent) avoids spam. In Hybrid Agent mode, Layer 1 (Python Rules Gate) resolves these deterministic conditions at zero LLM cost and escalates only ambiguous/multi-condition cases (`NEED_LLM`) to the LLM.

---

## Appendix B — Technology Stack (summary, revision 7)

Full text, free-tier constraints, deployment steps and checklists are in the separate file *Appendix B — Technology Stack* (revision 7).

| Layer | Choice |
| --- | --- |
| Build order | Everything, including the competition demo, runs on a desktop web browser. Phone support is last priority and optional. |
| Backend and Queue Engine | Python 3.11+, FastAPI, one Vercel Function (Vercel Hobby, free) |
| AI agent | LLM with native tool calling through the provider's SDK, no agent framework. Provider and model: **[CONFIRM]** |
| Database | Supabase Postgres, Free plan, used only as managed Postgres through the transaction pooler |
| Scheduler | Not required (cron-job.org removed; evaluation runs on queue events, page polls, and `/api/demo/advance`; `/api/watch/tick` and `/api/watch/keepalive` remain optional protected endpoints) |
| Frontend | React with Vite: responsive website with a service worker |
| Notifications | Web Push (VAPID, `pywebpush`) to the desktop browser, plus in-app fallback |
| Source control | GitHub (private repository) |

All components are on free plans except the LLM API (covered by the RM150 reimbursement; keep receipts and set a spending cap). Competition disclosure: AI models and APIs, agent framework, backend and database, frontend, hosting platform, notification channel, and every AI coding tool used.