# Appendix B — Technology Stack

QueuePilot v2.6 · XMUM AI Agent Innovation Competition 2026 · Team of 4

Status: **revision 7**. Revision 7 moves the database from Neon to Supabase (used only as managed Postgres), adds a daily keep-alive job and the `watch/` and `demo/` folders, makes ticket codes unique per queue, and marks the Rules Gate share as a target to be measured (see Appendix D, the Backend PRD). Revision 6 updates B.5 for the Hybrid Two-Layer Watch Strategy (Python Rules Gate first, LLM only for Return Plan parsing, `NEED_LLM` edge cases, and `"Why?"` phrasing, plus caching and per-session/per-IP caps). Revision 5 revises team ownership (B.8): the Queue Engine moves to Member 4, the staff page moves to Member 3, and each area has a backup owner. Hosting is Vercel with a free-tier-only policy (revision 2). Revision 3 added an infrastructure spike (B.12) and time-zone handling. Revision 4 makes the demo and all testing web-only and moves phone support to last priority. The frontend is decided: React with Vite and Astryx (`@astryxdesign/core`). Items marked **[CONFIRM]** are team decisions not yet made. Fill them in before the 15 Dec pre-submission test, because the competition requires every tool, model, platform and AI coding tool to be disclosed.

**Build order (decision, 28 Nov):** everything, including the competition demo, is built and tested on a desktop web browser. Phone support is the last priority: it starts only after all P0 work is done and tested, and it is dropped if it is not finished before the 12 Dec freeze (B.12). No competition requirement depends on a phone.

**Cost policy:** every component is on a free plan. The only paid item is the LLM API, which is covered by the RM150 reimbursement (B.6).

---

## B.1 Stack Summary

| Layer | Choice | Cost | Why |
| --- | --- | --- | --- |
| Backend and Queue Engine | Python 3.11+, FastAPI, deployed as one Vercel Function (ASGI) | Free | PRD fixes the Engine as Python. One language for Engine, API and agent. |
| AI agent | LLM with native tool calling through the provider's official SDK. No agent framework. | Paid, capped | Fewer moving parts. Every member can explain the full loop. |
| LLM provider and model | **[CONFIRM]** provider, model name, version | Paid, capped | Needed for disclosure and the reimbursement receipts. |
| Hosting | Vercel Hobby (frontend and API in one project) | Free | Runs Python/FastAPI. Public HTTPS URL, required for web push. |
| Database | Supabase Postgres, Free plan, used only as managed Postgres (no Supabase client library, Auth, Storage, Realtime or Data API) | Free | Vercel functions have no persistent disk, so SQLite cannot be used. Plain Postgres keeps the code portable. |
| Scheduler | None required (external cron-job.org removed; evaluation runs on queue events, page polls, and `/api/demo/advance`; `/api/watch/tick` and `/api/watch/keepalive` kept as optional protected endpoints) | Free | Active testing and demo usage keep Supabase active. |
| Frontend | Responsive website with a service worker: student, staff and demo pages, built with React and Vite (decided 28 Nov) | Free | A normal website in the desktop browser. The service worker is required for web push. Phone installation (PWA manifest) is last priority. |
| Notifications | Web Push (VAPID, service worker) to the desktop browser with `pywebpush`, plus in-app fallback | Free | Interview result: only web or app notifications are acceptable. |
| Simulator | Python module in the same package as the Engine, seeded random generator | Free | Reproducible scenarios for demo, tests and evaluation. |
| Official queue feed | Adapter interface `QueueSource` with a mock implementation | Free | Real feed only after written permission (FR-25, P1). |
| Source control | Git, GitHub (private repository) | Free | Collaboration and disclosure. |
| Time zone | All times stored in UTC. Parsing and display use Asia/Kuala_Lumpur (UTC+8), set as `timezone` in `config.yaml`. | Free | Vercel functions run in UTC. Without this, a student time such as "class until 3:30" shifts by 8 hours. |

Free-tier limits quoted in this appendix come from vendor documentation read on 28 Nov 2026. Re-check them in each account before deploying.

---

## B.2 Free-Tier Constraints and How the Design Handles Them

| Constraint | Source | Design response |
| --- | --- | --- |
| Vercel functions have no persistent disk. `/tmp` is per instance and temporary. | Vercel runtimes docs | All state lives in Postgres. No in-memory state, no SQLite, every request independent. |
| Vercel Hobby cron: once per day only. | Vercel cron docs | Event-driven evaluation, page polls, and `/api/demo/advance` (B.3); external cron-job.org not needed. |
| Supabase Free: 500 MB database per project, 2 active projects per organization, shared CPU with 500 MB RAM. | Supabase billing and pricing docs | Small rows and a 24-hour demo cleanup (Appendix D). One project for QueuePilot. |
| Supabase Free projects are paused after about one week of low activity. | Supabase project pausing docs | Daily keep-alive job (see plan below). A paused project must be restored manually from the dashboard. |
| Supabase direct connections are IPv6 only on the Free plan. The shared pooler works over IPv4. In transaction mode (port 6543) prepared statements are not supported. | Supabase connection docs | Put the **transaction pooler** string in `DATABASE_URL` and turn prepared statements off in the driver. Verify in spike step 2 (B.12). |
| Tables in the `public` schema can be reachable through the Supabase Data API (REST) with the project's anon key unless access is restricted. | Supabase Data API security docs | Row level security on every table, grants for the API roles revoked, no anon key anywhere in the app. Verify with an anon-key request in spike step 2 and on 15 Dec. |
| cron-job.org free: minimum interval 1 minute, 30-second limit per call. | cron-job.org FAQ | The tick endpoint answers fast and does bounded work. |
| Vercel Hobby: limit of 12 functions per deployment. | Vercel runtimes docs | One FastAPI app is one function. |
| Vercel functions that are not invoked get archived, adding at least 1 second to the next start. | Vercel runtimes docs | Warm up the site before the demo. |
| Vercel Hobby terms (non-commercial use). | Plan page could not be read | **[CONFIRM]** read the terms in the account. The competition project is non-commercial. |
| The maximum run time of a Vercel function may be shorter than a slow LLM call. | Not checked in this appendix | **[CONFIRM]** read the limit in the account. Measure real LLM latency in spike step 5 (B.12). Set an LLM timeout below the limit and fall back to rules. |

**Supabase keep-alive plan.** A Free project is paused after about a week of low activity, and a paused project needs a manual restore. The project must stay active from now until the results are announced after 20 Dec.

- Create a cron-job.org job for `POST /api/watch/keepalive` (with the token header) that runs **once a day and stays on**. The endpoint writes one heartbeat row and runs housekeeping, so the database sees real activity every day.
- The tick job stays **off** except during scheduled test windows and the demo day. The reason is no longer the database: it avoids needless function calls and log noise. The tick endpoint exits early when there are no active sessions.
- Use the shared team email for the Supabase account, so a pause warning email reaches everyone. Check the project status in the dashboard every few days and on the 15 Dec checklist.
- The simulator generates its own events, so the demo does not depend on the cron tick.

---

## B.3 Watch Loop Without a Running Process

Free serverless has no always-on process, so the Watch module is event-driven. The agent re-evaluates a session when any of these happens:

1. **Queue event:** staff tap, student-reported number, simulator step, or official feed update.
2. **Student action:** a message to the agent, registration, withdrawal.
3. **Tick:** cron-job.org calls `/api/watch/tick` once per minute during active windows. The endpoint finds sessions where a time-based trigger is due (`t_now ≥ L_depart − lead`, `t_now ≥ D_safe − 5 min`, stale data) and evaluates only those.
4. **Open page:** the student page polls every 30 to 60 seconds while it is open.

Rules for the tick endpoint:

- Protected by a secret token in the request header. Requests without it get a rejection.
- Idempotent: running it twice in the same minute sends no duplicate notification (check the notification history and the minimum gap).
- Fast: finishes well inside the 30-second limit, and the LLM is called only for sessions that need a decision.
- The keep-alive endpoint `/api/watch/keepalive` follows the same token rule and is called once a day (B.2).

---

## B.4 Mapping to PRD Components

| PRD component | Implementation |
| --- | --- |
| AI Agent | `agent/` module: system prompt, tool definitions, decision loop, rule-based fallback |
| Queue Engine | `engine/` module: pure functions for λ, ETA range, `D_safe`, `L_depart`, conflict flag (Appendix A) |
| Queue State Manager | `state/` module: current number, source, freshness, validation of student-reported numbers |
| Monitoring Manager | `sessions/` module: ticket-code verification (6-char uppercase alphanumeric, unique per queue, one claim per ticket) and anonymous sessions linked to queue numbers |
| Notification Manager | `notify/` module: web push, in-app queue, retry, minimum gap between messages |
| Watch pipeline | `watch/` module: evaluation, locking, tick and keep-alive (Appendix D section 9) |
| Demo mode | `demo/` module: demo sessions, virtual clock, lazy catch-up (Appendix D section 12) |
| Staff Control Panel | `/staff` page: one-tap Next, Skip, Withdrawn, Completed |
| Simulator | `sim/` module and `/demo` page |
| Database | Supabase Postgres (plain managed Postgres through the transaction pooler), tables per PRD Section 11 and Appendix D, schema in `db/schema.sql`, Supabase hardening in `db/supabase_hardening.sql` |

Suggested layout:

```
queuepilot/
  api/
    index.py     # FastAPI app, the single Vercel Function entry point
  engine/        # Appendix A formulas, no I/O, fully unit tested
  sim/           # scenarios, five-number rule, fixed seeds
  state/
  sessions/
  agent/         # prompts, tools, decision loop, rule-based fallback
  notify/
  watch/         # evaluation pipeline, tick, keep-alive (Member 2)
  demo/          # demo sessions, virtual clock, catch-up (Member 2)
  db/
    schema.sql
    supabase_hardening.sql
  web/           # React (Vite) app: student, staff, demo pages. public/sw.js is the service worker
  tests/         # engine tests, agent scenario tests (20-30 cases)
  config.yaml    # A, T, k_f, W, k0, buffer, lead, staleness limit, timezone
  vercel.json
  requirements.txt
```

All operational parameters (`A`, `T`, `k_f`, `W`, `k0`, buffer, lead, staleness limit, minimum notification gap, timezone) live in `config.yaml`, never in code. The Engine receives `t_now` as an argument and never reads the clock itself, so the simulator can run time faster than real time. Secrets (LLM key, database URL, VAPID keys, tick token, staff access code, token pepper) live in Vercel environment variables, never in the repository.

**Frontend notes (React with Vite):**

- Vite builds `web/` to static files that Vercel serves. The FastAPI function stays under `/api`. `vercel.json` rewrites `/api/*` to the function and every other path to `index.html`, so `/staff` and `/demo` open correctly on refresh.
- The service worker is a plain file at `web/public/sw.js`, not bundled, so it is served from the site root with full scope.
- The demo session ID is read from local storage in one place (a small shared hook) used by both the student and the staff pages.
- Keep it simple: React state plus polling every 30 to 60 seconds, no state-management library, few dependencies.
- On `/demo` the page keeps calling `POST /api/demo/advance` every few seconds **even when the tab is hidden**, because the simulated clock only advances when requests arrive and the demo must show a push while another window is in front (Appendix D section 12.5). The student and staff pages pause polling when hidden.
- The browser talks only to `/api`. No Supabase URL or key is ever used in `web/`.
- Local development: Vite dev server with an API proxy to a local FastAPI (uvicorn).
- Verify the build and the rewrites in spike step 1 (B.12), on the production URL and not only locally.

---

## B.5 Agent Design Notes

- **Hybrid Two-Layer Decision Gate (cost & latency control):**
  - **Layer 1 — Python Rules Gate (target: about 95% of Watch evaluations, 0 LLM tokens; measured from the decision log, not yet a result):** deterministic thresholds (PRD Appendix A.5) resolve clear-cut cases directly (`silent` when unchanged, `urgent` template when `m ≤ 3` or called, `conflict_advisory`, `ask_to_refresh`) and only return `NEED_LLM` for ambiguous or multi-condition edge cases.
  - **Layer 2 — LLM (target: under 5% of Watch evaluations):** called only for (1) parsing Return Plan natural-language text (**cached per session** until updated), (2) **Proactive Re-Planning** & `NEED_LLM` edge-case Watch decisions (multi-step tool chain: `get_queue_state` → `compute_eta` → `compute_return_plan` → `get_notification_history` → choose action), (3) **Self-Correcting Conflict Resolution** (1-turn negotiation proposing an earlier departure before issuing conflict advisory/withdraw), and (4) phrasing conflict advisories or escalated notifications (each decision stores a `reason` string so `"Why?"` in the UI reads the stored reason with zero extra LLM calls). Simple notifications use template strings.
- **Tools exposed to the LLM:** `get_queue_state`, `parse_constraints` (output schema: `available_from`, `travel_minutes`, `buffer_preference`), `compute_eta`, `compute_return_plan`, `send_notification`, `close_session`, `get_notification_history`. *(Note: `claim_ticket_session` is not exposed to the LLM; ticket claim/resume stay on IP-rate-limited HTTP endpoints.)*
- **Decision step:** when escalated to Layer 2, the LLM receives a state snapshot (Engine output, freshness, source, previous notifications) and chooses one of six actions: silent, inform, leave-by reminder, urgent, conflict advisory, ask to refresh.
- **LLM never calculates.** All numbers in messages come from tool output. A check rejects any number not present in the tool result. The check compares normalised values (3:35 PM and 15:35 are the same time, "5 min" and "5 minutes" are the same duration), so correct messages are not rejected because of formatting.
- **Decision trace:** every decision (both Layer 1 Rules and Layer 2 LLM) is stored with its inputs, mode (`Agent`, `Rules`, or `Rules fallback`), and chosen action, and shown in the demo UI ("why I stayed silent").
- **Fallback and evaluation arm:** if the LLM API fails, times out, or hits per-session/per-IP caps, the rule-based version (Appendix A.5 thresholds with the Return Plan) takes over. The same rule-based mode can also be switched on by configuration, so the evaluation can compare Basic, Rules with Return Plan, and Agent (PRD Section 13.2).
- **No LLM call inside a plain GET request.** Vercel functions are frozen after the response, so an escalation that cannot run now is queued and handled by the tick, the demo advance call or the student's next action (Appendix D section 9.1).
- **Cost control:** small/fast model tier (`[CONFIRM]`), Return Plan parse caching per session, per-session LLM call cap (e.g. max 3–5 calls), per-IP rate limit, and API spending cap.

---

## B.6 Disclosure Checklist (competition requirement)

| Item | Disclosure |
| --- | --- |
| AI model(s) and API | **[CONFIRM]** provider, model, version, purpose: constraint parsing, decision selection, message phrasing |
| Vision model | None. Photo input was removed (FR-18, interview Q11). |
| Agent framework | None. Provider SDK with native tool calling. |
| Backend | Python, FastAPI, `pywebpush` |
| Database | Supabase Postgres (Free plan), used as managed Postgres only |
| Frontend | React and Vite, responsive website with a service worker |
| Hosting platform | Vercel (Hobby plan) |
| Scheduler | None required (cron-job.org removed; `/api/watch/tick` and `/api/watch/keepalive` available on demand) |
| Source control | GitHub |
| Notification channel | Web Push (VAPID) and in-app |
| AI coding tools used | **[CONFIRM]** list every tool, who used it, and for what |
| Open-source libraries | Generated from `requirements.txt` and `package.json` at submission |
| Data | Synthetic only. Random 6-char ticket codes and anonymous session tokens only — no student names, IDs, parcel data or photos. Push subscription tokens are used only for delivery and are deletable. Free text typed for the Return Plan is sent to the LLM provider to read times and walking time, and is not stored. |

---

## B.7 Reimbursement (RM150 per team, one claim)

- Only AI API expenses during the competition period are eligible.
- Keep the official receipt or invoice and proof of payment for every paid API charge.
- Claim form completed by the team leader and signed by all 4 members.
- Submit by email to innovation@xmu.edu.my by **29 December 2026**. The project submission must be complete and verified first.
- Set a spending cap on the API account so costs stay within the claimable amount.

---

## B.8 Team Ownership (from PRD Section 17)

| Member | Owns | Stack areas | Backup |
| --- | --- | --- | --- |
| 1 | AI agent, `gate.py` (Layer 1 Rules Gate), prompts, tool calling, Return Plan parsing, number check, scenario tests, LLM cost control | `agent/`, `agent/gate.py`, `tests/` (agent scenarios) | Member 4 |
| 2 | Infrastructure, FastAPI, database, state, sessions (including ticket-code verification and single-claim enforcement), web push, tick and keep-alive endpoints, Watch pipeline (`watch/`), demo mode (`demo/`), Vercel and Supabase setup and deployment | `api/`, `db/`, `state/`, `sessions/`, `notify/`, `watch/`, `demo/`, `vercel.json` | Member 1 |
| 3 | The whole `web/` app: student, staff and demo pages, push subscribe UI; main slides and demo video from 13 Dec | `web/` | Member 2 |
| 4 | Queue Engine (Appendix A formulas) with unit tests, simulator, evaluation scripts, survey | `engine/`, `sim/`, evaluation scripts | Member 3 |

Notes:

- The Engine and the simulator share the same formulas, so they have one owner.
- The student, staff and demo pages are one React app with one shared demo-session hook, so they have one owner.
- Spike leads (B.12) are unchanged. Member 2 leads the infrastructure steps and Member 1 is the backup for Vercel and Supabase, so a second person can fix the deployment.
- Cost and quota owners: Member 1 for the LLM spending cap and receipts, Member 2 for the Supabase status check (daily keep-alive job and dashboard).

Every member must still be able to explain the full architecture and the agent's responsibilities.

---

## B.9 Technical Risks and Mitigation

| Risk | Mitigation |
| --- | --- |
| Supabase project paused after low activity | Daily keep-alive job (always on), shared team email for the pause warning, status check every few days and on 15 Dec. If paused, restore it from the dashboard. |
| Database connection fails from Vercel (IPv6 direct string, or errors from prepared statements) | Use the transaction pooler string, turn prepared statements off, test in spike step 2. |
| Tables exposed through the Supabase Data API | Row level security on every table, API grants revoked, no anon key in the app, anon-key request test in the spike and on 15 Dec. |
| Free plan has no automatic backups | `db/schema.sql`, `db/supabase_hardening.sql` and a seed script are in the repository. Demo data is synthetic and can be re-created. |
| Vercel function and database far apart (slow queries) | Choose the Supabase region nearest Malaysia (Singapore if offered) and set the Vercel function region next to it if the plan allows. Measure in spike step 2 **[CONFIRM]**. |
| Vercel function cold start | Warm-up request before the demo. |
| cron-job.org tick is late or missed | Event-driven evaluation and page polling cover the gap. The simulator does not depend on the tick. |
| Tick endpoint abused | Secret token in the header, rejection otherwise, idempotent logic. |
| Web push is not delivered on a phone | Phones are not a target. If phone support is added later: iOS needs the PWA added to the home screen, so use Android Chrome. |
| Browser blocks the notification permission | Explain the prompt in the UI. In-app notifications and a recorded backup video as fallback. |
| Free-tier limits or terms differ from what was read | Re-check each account before deploying. Keep a recorded backup video. |
| LLM API outage or rate limit | Rule-based fallback, timeouts, retry once. |
| LLM invents a number | Number check against tool output, plus scenario tests for invention attempts. |
| API cost overrun | Call the LLM only at decision points. Spending cap on the account. |
| Official feed access not granted in time | Simulator plus student-reported input. State the limitation openly. |
| Phone support is not finished | Last priority and not a requirement. The demo and submission are web-only. If it is not done before the 12 Dec freeze, drop it and list it as future work. |
| Desktop notifications blocked by operating system settings (Focus Assist, Do Not Disturb) | Test on the actual demo laptop. In-app fallback. |
| Times shift by 8 hours because Vercel runs in UTC | Store UTC, parse and display in Asia/Kuala_Lumpur, unit test with the Return Plan example. |
| Student page and staff page do not share one demo session | The demo session ID is kept in the browser's local storage (not session storage), so two tabs or windows of the same browser use the same private simulation. Test with two tabs before the demo. |
| Venue network blocks or delays web push | Test on the final's network if possible, keep a phone hotspot as backup, in-app fallback, backup video. |
| React build or routing breaks on Vercel (404 on refresh, API not reached) | Verify in spike step 1 with the rewrites in `vercel.json`. Test the production URL, not only the local dev server. |

---

## B.10 Deployment and Judge Access

Only a website link is submitted, so the link must work for a judge with no help from the team. The submitted link is the **Vercel production URL** (`<project>.vercel.app`). No custom domain is needed.

### B.10.1 Deployment steps

1. Push the code to a private GitHub repository.
2. Create the Supabase project (shared team email, region per B.11) and run `db/schema.sql`, then `db/supabase_hardening.sql`, in the SQL editor. Copy the **transaction pooler** connection string (port 6543).
3. Import the repository into Vercel. Every push to the main branch redeploys the same production URL.
4. Set environment variables in Vercel: LLM API key, database URL (transaction pooler string), VAPID public and private keys, tick token, staff access code, token pepper, demo mode and rate-limit settings.
5. *(Removed)* External `cron-job.org` scheduling is no longer required; evaluations run via queue events, page polls, and `/api/demo/advance`.
6. Create all accounts (Vercel, Supabase, GitHub) under the team leader's or a shared team email, so any member can recover access.

### B.10.2 What a judge must see

| Requirement | How it is met |
| --- | --- |
| Link opens without login | Production URL only. Preview URLs may sit behind a Vercel login, so never submit one. Check in an incognito window. |
| Page explains itself | Landing page with one "Try demo" button that starts a simulator scenario. No sign-up, no install, no external messaging account. |
| Judges do not disturb each other | Each visitor gets a private simulated queue and session. No shared global queue in demo mode. |
| Staff page cannot damage data | In demo mode the staff buttons (Next, Skip, Withdrawn, Completed) act only on the visitor's own simulation. |
| Notifications work or degrade gracefully | Web push if the browser allows it, in-app notification otherwise. |
| Staff page and student page share one demo session | Both pages read the same demo session ID from the browser's local storage, so two tabs of one browser control one private simulation. |
| The page states what is simulated | Banner: "Synthetic data. Not connected to XMUM systems." |
| Public link cannot run up the LLM bill | Per-session call limit, per-IP rate limit, spending cap on the API account, rule-based replies once the limit is reached. |

### B.10.3 Pre-submission checklist (15 Dec, mandatory)

- [ ] Production URL opens in incognito on a laptop (full test) and in a phone browser (page loads and is readable, push not required), with no login.
- [ ] "Try demo" runs the full demo scenario from PRD Section 18 end to end.
- [ ] Ticket-code claim (`K7P2QX` → `#42`) maps to the queue number, blocks duplicate claims, and allows session resume with the same code.
- [ ] Return Plan example works: class until 3:30, 10 minutes' walk, conflict advisory appears.
- [ ] Web push arrives on the demo laptop's desktop browser with the tab closed.
- [ ] In-app fallback works when push permission is denied.
- [ ] The staff page and the student page in two tabs of one browser control the same demo simulation.
- [ ] The Return Plan example gives the same times when the server clock is UTC.
- [ ] Two browsers at the same time do not affect each other.
- [ ] LLM limit reached: the rule-based fallback answers and nothing crashes.
- [ ] Supabase project is active (not paused) and the daily keep-alive job ran in the last 24 hours.
- [ ] Tick job turned off (or confirmed needed). Keep-alive job still on.
- [ ] Spending cap set on the LLM account. Receipts saved.
- [ ] All secrets are in Vercel environment variables, none in the repository.
- [ ] An anon-key request to the project's REST endpoint for our tables returns no data (row level security and revoked grants).
- [ ] `DATABASE_URL` is the transaction pooler string, and the schema applies to a fresh Supabase project.
- [ ] Disclosure table (B.6) filled in and matches what is deployed.
- [ ] Backup demo video recorded and stored outside the hosting platform.
- [ ] The URL pasted in the submission form is copied from the production deployment, then opened once more from the form text.

### B.10.4 After submission

- No amendments or resubmissions are allowed, so the URL and the deployed behaviour must stay stable.
- Do not delete or pause the Vercel project, the Supabase project or the accounts until after the final on 20 Dec and the results. Keep the daily keep-alive job running until then.
- Do not push risky changes to the main branch after the freeze on 12 Dec. Bug fixes only, each tested before it goes live.
- Before the final, warm up the site and the database a few minutes ahead and check that the Supabase project is not paused. Grant the notification permission in the demo laptop's browser profile ahead of time and check the operating system notification settings.

---

## B.11 Open Decisions (fill in by 30 Nov)

1. LLM provider, model and spending cap. **[CONFIRM]**
2. Frontend approach: **decided, React with Vite (28 Nov).**
3. Vercel Hobby terms checked in the team account. **[CONFIRM]**
4. AI coding tools in use. **[CONFIRM]**
5. Repository owner and access for all 4 members. **[CONFIRM]**
6. Maximum run time of a Vercel function in the account. **[CONFIRM]**
7. Team leader and one to two on-site representatives for 20 Dec (PRD Section 17.4). **[CONFIRM]**
8. Supabase region (nearest Malaysia, Singapore if offered) and the Vercel function region next to it, if the Hobby plan allows choosing one. **[CONFIRM]**
9. Supabase account owner email (the shared team email) and who receives the pause warning. **[CONFIRM]**

Items 1 and 6 are needed by 1 Dec because spike step 5 (B.12) uses them.

---

## B.12 Infrastructure Spike and Phone Support (Last Priority)

Purpose: prove the whole chain once with a throwaway app before features are built on top of it. Runs on a desktop browser only. Target: pass by **2 Dec**.

| Date | Step | Pass criterion | Lead |
| --- | --- | --- | --- |
| 29 Nov | Accounts on a shared email, private repo, Vercel Hobby terms read. FastAPI `/api/health` and a minimal React (Vite) page on the production URL, with `/staff` and `/demo` opening on refresh. | The URL opens in an incognito window without login. | Member 2 |
| 29 Nov | Supabase: create the project, apply a test table, connect from the Vercel function with the transaction pooler string (prepared statements off), write and read through an endpoint, and measure query latency from the function. Check that an anon-key request to the REST endpoint cannot read the table. | Read and write work from the production URL. Latency is recorded. The anon-key request returns no data. | Member 2 |
| 30 Nov | Web push on desktop Chrome: VAPID keys, service worker (`web/public/sw.js`), React subscribe button, `/api/push/test` with `pywebpush`, subscription stored in Supabase. | The notification appears with the tab closed (browser still running), including with the notification settings of the demo laptop. | Member 2, 3 |
| 1 Dec | *(Removed)* External cron-job.org setup dropped; `/api/watch/tick` and `/api/watch/keepalive` remain available as optional protected endpoints. | A request without the token is rejected. Two tick calls in the same minute send one notification. The keep-alive call writes a heartbeat row. | Member 4 |
| 1 Dec | One LLM tool-calling round trip from the function. A time-parsing endpoint that handles "3:30 PM" in Asia/Kuala_Lumpur. | Latency is below the function run-time limit. The parsed time is correct while the server runs in UTC. | Member 1, 2 |
| 2 Dec | Review. | All rows passed, or a fallback for the failed row is chosen the same day. | All |

If a step fails with no clear fix, choose the fallback on 2 Dec, before more code depends on it. After a pass, delete the test endpoints and keep the project structure as the real skeleton.

**Phone support (last priority, stretch).** Not part of the submission or the demo. It starts only after all P0 work is finished and tested, and it must be finished before the 12 Dec freeze, because nothing risky is deployed to production after that (B.10.4). If it is not finished by the freeze, drop it and list it as future work. It would include an Android Chrome push test, the PWA manifest, and a pairing method between a phone and a demo session. iPhone is not a target, because push works there only after the PWA is added to the home screen.

---

## Sources

- Vercel runtimes: https://vercel.com/docs/functions/runtimes
- Vercel cron jobs, usage and pricing: https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing
- Supabase billing and Free plan limits: https://supabase.com/docs/guides/platform/billing-on-supabase
- Supabase project pausing: https://supabase.com/docs/guides/platform/project-pausing
- Supabase connecting to Postgres (poolers, IPv4, prepared statements): https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase securing the Data API: https://supabase.com/docs/guides/database/hardening-data-api
- cron-job.org FAQ: https://cron-job.org/faq/
