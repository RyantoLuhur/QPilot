# Appendix F — Engine, Simulator and Evaluation PRD (QueuePilot)

Version 1.0 · 28 November 2026 · Companion to PRD v2.6, Appendix A (formulas), Appendix B rev7, Appendix C v1.4, Appendix D v1.1 and Appendix E v1.0 · Owner: Member 4 · Backup: Member 3

## 1. Purpose and Scope

This document defines what the Queue Engine (`engine/`), the simulator (`sim/`) and the evaluation (`eval/`) must do, what they must never do, and how they are built, tested and measured. If it conflicts with PRD v2.6, the PRD wins. For formulas, Appendix A is the source and this document makes it executable. Appendix D owns the API, the Watch pipeline and the database. Appendix E owns the agent.

**In scope (P0):**

- The Queue Engine: ETA range, safe arrival deadline `D_safe`, leave-by time `L_depart`, conflict flag, confidence.
- The scenario simulator used by the demo page (Appendix D 12.2) and by the tests.
- The offline population simulator and the evaluation of four arms: Baseline, Basic, Rules, Agent (PRD 13.2).
- Metrics, sensitivity analysis, honest reporting.
- The student survey and the user test design (with Member 3).
- Engine and simulator tests, and the evaluation charts for the slides.

**Out of scope:** the Rules Gate and the LLM (Member 1), the API, database and Watch pipeline (Member 2), screens (Member 3), and any real XMUM data. Real queue observation is only possible with permission and in aggregate (PRD 1.5); this document works without it.

**Honest positioning.** Every number in the Engine and the simulator is an assumption until measured. Simulation shows behaviour under stated assumptions, not real improvement (PRD 13.5). If the Agent arm does not beat the Rules arm, we report that.

## 2. Design Principles

1. **Pure and deterministic.** Engine and scenarios have no I/O, no global state, no clock reads. The same input always gives the same output.
2. **The clock is injected.** `t_now` is an argument. The simulator can run faster than real time (Appendix D 2).
3. **What the student sees is what was decided.** All comparisons (conflict, thresholds) use the rounded values that are returned. Display and decision never disagree.
4. **Conservative on safety, honest on uncertainty.** `D_safe` and `ETA_low` round down. Ranges widen when data is stale. Low data means low confidence, not a confident guess.
5. **Configurable, never hard-coded.** Every parameter comes from `config.yaml` (Appendix D 14.1).
6. **One set of formulas.** The simulator uses the same Engine code as production, so one is tested against the other.
7. **Reproducible.** Fixed seeds, versioned configs, committed result files, one command to regenerate (`make eval`).
8. **Privacy.** Synthetic data only. The survey and user tests collect no names, student IDs or contact details.

## 3. Position in the System

| File (Member 4) | Responsibility |
| --- | --- |
| `engine/compute.py` | `compute(EngineInput) -> EngineOutput`, pure |
| `engine/rate.py` | Call rate and percentile helpers, pure |
| `engine/config.py` | Load and validate Engine parameters (no secrets) |
| `sim/scenario.py` | `Scenario` contract, timeline builder, slicing |
| `sim/scenarios/` | `demo_flow` and the six scenario definitions |
| `sim/rng.py` | Seeded random streams (one per concern) |
| `eval/popsim.py` | Offline population simulator (discrete-event) |
| `eval/arms.py` | The four arms, built on `gate.decide` and the Engine |
| `eval/metrics.py`, `eval/run.py` | Metric calculation, batch runs, CSV output |
| `eval/sensitivity.py`, `eval/charts.py` | Sensitivity runs and charts |
| `eval/survey/`, `eval/usertest/` | Survey questions, user test protocol and analysis |
| `tests/engine/`, `tests/sim/` | Unit and property tests |

**Interfaces (frozen by 30 Nov, extends Appendix D 3.1 and 8):**

| Interface | Consumer | Notes |
| --- | --- | --- |
| `engine.compute(EngineInput) -> EngineOutput` | `watch/`, `sessions/`, `eval/` | Pure. Shape in Section 4.1 |
| `Scenario.init(seed, start_time)` and `Scenario.events_between(seed, start_time, t0, t1)` | `demo/` | Section 5.1. Interval is `(t0, t1]` |
| `gate.decide(snapshot, config)` | `eval/arms.py` | From Member 1. The Rules arm is the production code |
| `python -m eval.run --config ...` | Team | Regenerates all results and charts |

*(All proposed Engine interface fields — `aging_after_seconds`, `conflict { flag, needed_shift_minutes }`, and `notes` as reason codes — are now incorporated into Appendix D Section 8.)*

## 4. Queue Engine

### 4.1 Contract

```
EngineInput:  n, c, S (skipped or withdrawn numbers strictly between c and n),
              t_now, call_times (called events in the last 60 minutes, ascending),
              A, T, W, k0, k_f, spread, lambda_floor, min_gap_seconds,
              data_age_seconds, stale_limit_seconds, aging_after_seconds,
              travel_minutes?, buffer_minutes?, available_from?
EngineOutput: m, lambda_per_min, confidence ("high" | "medium" | "low"),
              eta { low, point, high } or null,
              d_safe or null, l_depart or null,
              conflict { flag, needed_shift_minutes } or null,
              notes [reason codes]
```

All times are timezone-aware (UTC inside the Engine, Appendix B.1). The caller formats them in Asia/Kuala_Lumpur. `t_now` is the queue clock.

### 4.2 Algorithm (executable form of Appendix A.1 to A.4)

```
1. m = (n − c) − |S|
   if m ≤ 0: return eta=null, d_safe=null, l_depart=null, conflict=null,
             notes=[number_already_called]

2. Call rate (calls per minute)
   times  = call_times inside (t_now − W, t_now]          k = len(times)
   λ_prior = A / T
   λ_obs   = k / W
   α       = min(1, k / k0)
   λ       = max(α·λ_obs + (1 − α)·λ_prior, lambda_floor)

3. Rate band
   gaps = consecutive differences of times, each at least min_gap_seconds
   if len(gaps) ≥ k0: λ_low = pct20(1/gap), λ_high = pct80(1/gap)
   else:              λ_low = λ·(1 − spread), λ_high = λ·(1 + spread)   (low-data fallback)
   if data is stale:  λ_low ·= (1 − spread), λ_high ·= (1 + spread)     (widen, A.3)
   clamp:             λ_low = max(min(λ_low, λ), lambda_floor), λ_high = max(λ_high, λ)

4. ETA range
   point = t_now + m / λ        low = t_now + m / λ_high        high = t_now + m / λ_low

5. Safe arrival deadline
   m_safe = m + k_f
   D_safe = t_now + m_safe / λ_high

6. Leave-by and conflict (only with travel_minutes)
   L_depart = D_safe − (travel_minutes + buffer_minutes)
   if available_from given: flag = available_from > L_depart
                            needed_shift_minutes = ceil((available_from − L_depart) in minutes) if flag else 0

7. Rounding (output values, then step 6 uses the rounded values)
   low, D_safe, L_depart: floor to the minute      high: ceil to the minute      point: nearest minute

8. Confidence (Section 4.4)
```

**Why `m + k_f`.** The five-number rule counts numbers that were called after the student's own number (Section 22 Q6 of the PRD). Numbers that staff skipped after `n` are never called, so they do not count. The calls still needed before the turn is forfeited are therefore `m + k_f`, whatever skips happen beyond `n`. This equals Appendix A.4 (`ETA_low` of number `n + k_f`) when no number after `n` is skipped, and it is safe when some are. *(Confirmed and aligned with PRD Appendix A.4.)*

**Percentile method (draft).** `1/gap` is the instantaneous rate between two consecutive calls. The 20th and 80th percentile use linear interpolation between sorted values. The range is not a calibrated prediction interval, so the evaluation measures its real coverage (Section 7.3) and `spread` or the percentile pair is tuned in simulation.

**Parameter defaults** are in Appendix D 14.1: `A=3`, `T=3`, `W=10`, `k0=5`, `spread=0.30`, `k_f=4`, `buffer_minutes` minimal 2 / normal 5 / extra 10. **Proposed new keys (assumptions):** `lambda_floor=0.05` per minute, `min_gap_seconds=5`.

### 4.3 Worked examples (golden tests)

`t_now = 15:00`, `A=3`, `T=3`, `W=10`, `k0=5`, `k_f=4`, `spread=0.30`, data fresh.

| | Example 1: no observed calls | Example 2: 3 calls in 10 min |
| --- | --- | --- |
| `n`, `c`, `S` | 42, 27, none | 42, 35, none |
| `m` | 15 | 7 |
| `k`, `α` | 0, 0 | 3, 0.6 |
| `λ` | 1.00 | 0.18 + 0.40 = 0.58 |
| Band (fallback, fewer than 5 gaps) | 0.70 to 1.30 | 0.406 to 0.754 |
| ETA low / point / high (unrounded) | 11.54 / 15.00 / 21.43 min | 9.28 / 12.07 / 17.24 min |
| ETA output | 15:11 / 15:15 / 15:22 | 15:09 / 15:12 / 15:18 |
| `D_safe` (unrounded, output) | 14.62 min, 15:14 | 14.59 min, 15:14 |
| `L_depart`, travel 10 and buffer 5 | 14:59 | 14:59 |
| Conflict for `available_from = 15:05` | yes, shift 6 min | yes, shift 6 min |
| Confidence | low (prior only) | medium (`k < k0`) |

Example 1 also shows why a low-confidence prior should not drive an urgent decision alone. Appendix D 9.3 row 10 sends such cases to `NEED_LLM(ambiguous)` or a template.

### 4.4 Confidence

| Label | Condition |
| --- | --- |
| `low` | Data stale, or `k = 0` (prior only) |
| `medium` | `1 ≤ k < k0`, or `data_age_seconds > aging_after_seconds` |
| `high` | `k ≥ k0`, data fresh |

The backend also forces `low` when `reports_conflict` is true (Appendix D 7.2). That flag is not an Engine input, so the override stays in the backend.

### 4.5 Edge cases and reason codes

| Case | Result |
| --- | --- |
| `m ≤ 0` | `number_already_called`, no ETA, no `D_safe`. The Gate uses its own flags (`called`, `possible_missed`) for rows 2 to 4 |
| `A ≤ 0`, `T ≤ 0`, negative travel or buffer, `n ≤ 0` | Rejected when the config loads or the input is built. The Engine raises `ValueError`, it never returns a guess |
| `call_times` not ascending, or a call after `t_now` | Sorted and filtered, note `call_times_adjusted` |
| Two calls within `min_gap_seconds` | Gap raised to `min_gap_seconds` (several counters can finish together) |
| `λ` at the floor | Note `rate_at_floor`, confidence `low` |
| Stale data | Widened band, `low`, note `stale_widened` |
| No `travel_minutes` | `l_depart = null`, `conflict = null` |
| `L_depart` already in the past | Returned as is. The Gate decides (urgent or conflict), the Engine does not |

Reason codes: `number_already_called`, `call_times_adjusted`, `rate_at_floor`, `stale_widened`, `prior_only`, `low_data_band`.

### 4.6 Capacity helper

`capacity_per_hour(A, T) = A · 60 / T` (PRD 8.2). It is a theoretical figure, reported as such, and used only to label simulator scenarios.

## 5. Simulator

The simulator has two parts: scenarios for the demo and tests (Section 5.1 to 5.4), and a population simulator for evaluation (Section 7.2).

### 5.1 Scenario contract (from Appendix D 12.2)

```
Scenario.init(seed, start_time) -> { last_issued, student_slip: {queue_number, ticket_code}, params }
Scenario.events_between(seed, start_time, t0, t1) -> [SimEvent(at, type, number, source_level, payload)]
```

- **Pure and deterministic.** The full timeline is built from the seed (one internal function, `build_timeline`) up to a horizon of 4 virtual hours, then sliced. The same seed always gives the same events.
- **Interval is `(t0, t1]`** (open at `t0`, closed at `t1`). The backend stores `applied_through = t1`, so no event is applied twice and none is skipped.
- **Slice consistency.** Events of `(t0, t1]` plus events of `(t1, t2]` equal the events of `(t0, t2]`, in the same order. Ties are ordered by `(at, sequence)`.
- **Event types:** `called`, `skipped`, `withdrawn`, `service_started`, `completed` at source level 3, and `student_report` at source level 2 (Appendix D 4).
- **Service model:** `A` parallel counters, service time drawn from a gamma distribution with mean `T` and coefficient of variation 0.5 (assumption). A `called` event is emitted each time a counter frees up. Each concern (service times, skips, reports) has its own random stream so changing one does not change the others.

### 5.2 Scenarios

Each scenario is also an acceptance test: the pass condition is checked against the Engine and, where noted, the Gate (Member 1).

| Scenario | Event pattern | Pass condition |
| --- | --- | --- |
| `demo_flow` | PRD 18 steps 1 to 9 with slip `#42`, ticket `K7P2QX`. See 5.3 | Reproduces every step without a reload |
| `normal` | Steady calls near `λ_prior`, no skips | ETA coverage and ordering hold, no urgent before `m ≤ 3` |
| `accelerate` | `T` is halved at a set time, so calls double in speed | `D_safe` moves earlier on the next evaluation, an urgent or leave-by decision follows, no missed turn for a student who reacts |
| `class_conflict` | Slow queue with a plan whose `available_from` is later than `L_depart` | Engine returns `conflict.flag = true` with the right shift, Gate returns `NeedLlm(conflict_negotiation)` |
| `stale_data` | The simulator stops emitting events | After `stale_limit` the ETA is `low`, the band widens, the Gate asks for a refresh |
| `conflicting_reports` | Simulator events stop (level 3 goes stale), then two level 2 reports differ by more than 1 within 3 minutes | The state resolver uses the lower value and forces `low` confidence (Appendix D 7.2) |
| `withdraw` | A student withdraws, staff mark the number withdrawn | `S` grows by one and the ETA of later numbers moves earlier |

### 5.3 Calibration of `demo_flow`

PRD 18 uses “Class until 3:30, 10 minutes’ walk”. Appendix C section 6.4 sketches “Class until 3:00”. With 15 numbers ahead and an ordinary call rate, a plan with class until 3:30 gives a conflict, so the flow would open with a negotiation instead of a plain leave-by alert. The scenario must therefore be calibrated, not guessed. Requirements:

1. At registration, with the demo plan (`available_from` 15:30, 10 min walk, normal buffer 5), `conflict.flag` is false.
2. The leave-by reminder fires when the called number is about 35 (step 4).
3. The queue then accelerates and an urgent reminder follows (step 5).
4. **Step 6 needs a deliberate gap.** The state resolver prefers levels 0, 1, 3 before level 2 (Appendix D 7.2), so a fresh simulator value always hides a student report. The scenario therefore stops emitting for a little longer than the staleness limit. The Gate asks for a refresh, then the report arrives and the UI shows its source and the lower confidence. This also demonstrates stale handling. **[CONFIRM] with Members 2 and 3.**
5. Steps 7 and 8: the simulator emits calls up to 41 and holds. The presenter taps **Call next** (42) and **Completed** in the staff view (level 1), so the staff steps are real actions, not scripted events. **[CONFIRM] with Member 3.**

Starting values (illustrative, to be tuned by test): start 15:15 virtual, called 27, `A=3`, `T≈4.3` minutes. A unit test fixes requirements 1 to 4 so a later config change cannot break the demo silently.

### 5.4 Demo speed

At 10x, a 45-minute scenario runs in about 4.5 real minutes. The 4-minute live demo slot (PRD 18, 2:30 to 6:30) uses 10x with the gap in 5.3 kept short in virtual time. The presenter can switch scenarios and reset without a reload (Appendix C 6.6).

## 6. Configuration

All keys live in `config.yaml` and are assumptions until measured. Engine and simulator keys not already in Appendix D 14.1:

| Key | Default | Used by |
| --- | --- | --- |
| `lambda_floor` | 0.05 per min | Engine |
| `min_gap_seconds` | 5 | Engine |
| `sim_horizon_hours` | 4 | Scenarios |
| `service_cv` | 0.5 | Scenarios, population simulator |
| `eval_replications` | 30 | Evaluation |
| `eval_students` | 150 | Population simulator |

## 7. Evaluation

### 7.1 Three layers (PRD 13.1)

| Layer | Owner | What it shows |
| --- | --- | --- |
| 1. Queue simulation | Member 4 | Baseline, Basic, Rules and Agent compared on identical synthetic days |
| 2. Agent scenario tests (20 to 30) | Member 1 | The agent behaves safely and correctly. Member 4 supplies the scenario timelines |
| 3. User tests (5 to 10 students) | Member 4 with Member 3 | Ease of claiming, clarity of the ETA range, usefulness of alerts |

Testing and Validation is worth 3% of the score, so layer 1 is kept lean (Section 7.6). The effort goes first to a stable demo.

### 7.2 Population simulator (layer 1)

A discrete-event model of one service day.

| Element | Model (all assumptions) |
| --- | --- |
| Arrivals | Numbers are issued from 13:50 (memo). A non-homogeneous Poisson process with a peak shape. `eval_students = 150` per run |
| Service | `A` counters, gamma service time with mean `T` and CV `service_cv`. Retrieval is included in `T` (A.1) |
| Calls | First come, first served. Same event types and source levels as the scenarios |
| Student type | **Stayers** wait in the room. **Steppers** (share `p_away`, default 0.5) leave after taking a number |
| Steppers | `unavailable_until` (class, uniform 10 to 60 min after registration) and `travel` (uniform 3 to 15 min). Both are known to the student, and both feed the Return Plan in the Rules and Agent arms |
| Response | After a notification the student reacts after a delay (uniform 1 to 4 min) and only if available. Share of students who receive it: `p_reach` (default 0.8) |
| Forfeit | A student who arrives after `k = 5` numbers were called following their own is forfeited and must take a new number at the back of the queue (QR-05, QR-06) |
| Withdraw | A student with a conflict who chooses to give up withdraws with probability `p_withdraw` (default 0.3). The number stays in the ETA of later numbers until marked withdrawn |

**Arms**

| Arm | Student information | Behaviour of the stepper |
| --- | --- | --- |
| Baseline | Display only | Returns at `unavailable_until + travel`, whatever the queue is doing |
| Basic | ETA and fixed alerts (`m ≤ 10` inform, `m ≤ 3` urgent), no personal context | Reacts to alerts, then travels |
| Rules | Return Plan with `L_depart`, Rules Gate decisions (`watch_mode = rules`) | Leaves at the leave-by alert, or on conflict advisory goes anyway or withdraws |
| Agent | Rules plus the negotiation step (Appendix E 8) | On a conflict proposal accepts with probability `p_accept` (default 0.3) and leaves that many minutes earlier |

**Honest limit of the Agent arm.** The LLM cannot be simulated faithfully inside a population run. Appendix E expects most decisions to come from the Rules Gate, so the Agent arm in simulation is the Rules arm plus a modelled negotiation. The Agent and Rules arms will therefore look similar, and the report says so. The value of free-text understanding, explanations and safety behaviour is shown by the scenario suite (layer 2) and the user tests (layer 3), not by the population simulator.

**Basic thresholds.** `watch_mode = basic` must come from the same `gate.decide` (a mode that skips the plan rows), so the arms differ only by configuration. **[CONFIRM] with Member 1** (Section 10, item 3).

**Common random numbers.** For one seed, all four arms see the same arrivals, service times and student attributes. Comparisons are paired.

### 7.3 Metrics (PRD 13.3, defined)

| Metric | Definition | Notes |
| --- | --- | --- |
| Average and maximum waiting time | Number issued to entering the room | Per student |
| Time at Mailing Room | Minutes physically present, from arrival until leaving | Stayers: whole wait. Steppers: early arrival plus service |
| Throughput | Students served per hour | Same for all arms in simulation, shown as a sanity check |
| Missed-turn rate | Forfeited turns divided by numbers issued | Main outcome |
| ETA error | Absolute difference between `ETA point` and the real call time | Measured at `m = 10, 5, 3` |
| ETA interval coverage | Share of cases where the real call time is inside `[low, high]` | Compare with the intended share and tune `spread` |
| Notification lead time | Real call time minus the time of the leave-by or urgent alert | Minutes |
| Notifications per student | Count of non-silent decisions per student | Spam check |
| Leave-by success rate | Share of steppers who arrive at or before the true `D_safe` | PRD 13.3 |
| `D_safe` violation rate | Share of cases where arrival at the Engine's `D_safe` would still have been forfeited | **Safety metric.** Target is near zero (assumption) |
| Unnecessary waiting | Minutes spent in the room beyond the minimum needed | Supports goal G1 |
| Notification delivery rate | Delivered over sent | Simulation: `p_reach`. Demo tests: from `push_status` |
| Decision mix by mode | Share of Rules, Agent, Rules fallback | From `db/metrics.sql`. The 95 / 5 split is a target, not a result |
| Scenario pass rate | Passed over run | Member 1 |
| User satisfaction | Questionnaire score (Section 7.5) | Layer 3 |

### 7.4 Sensitivity analysis (PRD 13.4)

One factor at a time around the base case, plus one two-factor grid (`T` by `p_away`). No full factorial.

| Factor | Range |
| --- | --- |
| Service duration `T` | 1, 2, 3, 4 min |
| Counters `A` | 2, 3, 4 |
| Arrival pattern | Even, one early burst, two waves |
| Share stepping away `p_away` | 0.2, 0.5, 0.8 |
| Queue speed change | None, +100% for 15 min, −50% for 15 min |
| Notification thresholds | `lead` 3, 5, 10 min. `inform_shift` 3, 5 min |
| Student response delay | 1 to 4 min, 3 to 8 min |
| Data source quality | Fresh staff data, student-reported only, stale |

### 7.5 Survey and user tests

**Survey (live by 30 Nov, target 5 Dec, 30 to 50 students).** Anonymous. No name, student ID, e-mail or phone. A short consent line says the answers are aggregated and used for the competition. Questions map to the hypotheses (PRD 1.4):

| Maps to | Question (draft) |
| --- | --- |
| H1 | How long did you wait the last time you collected a parcel (minutes, range)? |
| H2 | How often do you check the display while waiting? |
| H3 | Have you ever missed or nearly missed your turn? How many times in the last semester? |
| H3 | If you missed it, what happened (stepped out, class, did not hear, other)? |
| H4 | Would you use an estimated call time and a leave-by alert? (1 to 5) |
| H4 | Which notification do you accept: browser, in-app? (matches interview Q10) |
| Context | Typical travel time from class to the Mailing Room (range) |
| Context | Do you step away while waiting? (never, sometimes, often) |

Q8 of the interview (how often students miss their turn) is still open. The survey answers it from the student side. Report the results as survey findings, not as official statistics.

**User test (5 to 10 students, 11 to 12 Dec, with Member 3).** About 10 minutes each, synthetic data only, one moderator and one note taker, no recording that identifies a person.

| Task | Measure |
| --- | --- |
| Claim the ticket code | Success, time |
| Read the ETA and say when they would come back | Correct understanding of a range |
| Enter “Class until 3:30, 10 minutes’ walk” | Success, confusion points |
| React to a leave-by alert and to a conflict proposal | Understanding, accept or decline |
| Withdraw | Understands “return your physical number to staff” |

After the tasks: five Likert items (ease, clarity of the range, usefulness of alerts, trust, would use) and two open questions. Report the means and the main quotes, and keep sample size honest (small).

### 7.6 Statistical reporting and scope

- 30 replications per cell (`eval_replications`), fixed seeds, paired across arms.
- Report mean and a 95% interval (bootstrap). Do not claim a difference when the intervals overlap.
- Report negative and null results. If Agent equals Rules on a metric, say so.
- Every chart and table says “simulation under stated assumptions”. Assumptions are listed on one slide.
- If time is short, cut in this order: the two-factor grid, then thresholds and response-delay sensitivity, then arrival patterns. Never cut the four-arm comparison, the safety metric or the ETA coverage.

### 7.7 Real data

No real queue data is available. Observation at Mailing Room needs permission and only aggregate data may be used (PRD 1.5, handbook PNC rule). If permission arrives, compare Engine ETA and real call times and report the error. Without it, say that ETA accuracy is validated in simulation only. This answers the expected judge question “how accurate is the ETA”.

## 8. Tests

All tests are table-driven and run in CI. The LLM is not involved.

**Engine**

| Test | Pass condition |
| --- | --- |
| Golden examples 1 and 2 (Section 4.3) | Exact outputs after rounding |
| Ordering | `low ≤ point ≤ high` and `D_safe ≥ low` for random valid inputs |
| Monotonicity | More calls needed gives a later ETA. A higher `λ` gives an earlier ETA |
| Skips | Adding a number to `S` lowers `m` by one and moves the ETA earlier |
| Withdraw | A withdrawn number is removed from `m` of numbers behind it |
| Five-number rule | `m_safe = m + k_f`. Skips after `n` do not change `D_safe` |
| Stale | Band is wider than the fresh band, confidence `low` |
| Low data | Fallback band used with fewer than `k0` gaps |
| Percentile | Matches a reference implementation on known samples |
| Conflict | Shift is the next whole minute above the real shift |
| Rounding | `low`, `D_safe`, `L_depart` never later than the unrounded value |
| Edge cases | Each row of Section 4.5 |
| Time zone | The Return Plan example gives the same local times with the server clock in UTC |
| Purity | Same input gives the same output. The module imports no I/O, no clock, no random |
| Config | Invalid values are rejected when loading |

**Simulator**

| Test | Pass condition |
| --- | --- |
| Determinism | Same seed gives the same timeline |
| Slice consistency | `(t0, t1]` plus `(t1, t2]` equals `(t0, t2]`, no duplicates, no gaps |
| Order | Events are sorted by `(at, sequence)` |
| Streams | Changing the report stream does not change the call stream |
| Scenarios | Each pass condition in Section 5.2 |
| `demo_flow` | Requirements 1 to 4 of Section 5.3 hold with the production Engine and Gate |
| Cross-check | Over many seeds, Engine ETA coverage is reported and compared with the nominal band. A large gap is a finding, not a failure to hide |
| Population run | Counts are conserved (issued = served + forfeited-and-reissued + withdrawn) |

Target: at least 90% line coverage for `engine/` (assumption). Formulas are never changed by an AI coding tool without a failing test first (Appendix D 18). Fixtures (EngineInput and EngineOutput JSON) are shared with Member 2 and Member 1 in `docs/contract/`.

## 9. Rubric Mapping (what to show judges)

| Handbook sub-criterion | Evidence from this appendix |
| --- | --- |
| Problem definition, target user, significance (20% together) | Survey results, staff interview, five-number rule arithmetic (Section 4.3), missed-turn rate in simulation |
| Originality and novelty (10%) | Personal `L_depart` from the safe arrival deadline, the Basic, Rules, Agent comparison |
| Innovative application of agent capabilities (10%) | The Rules vs Agent comparison, reported honestly (Section 7.2) |
| Technical architecture and integration (5%) | Pure Engine, seeded simulator, shared code between production and evaluation |
| Accuracy and reliability (5%) | ETA coverage and error, `D_safe` violation rate, stale and conflict handling |
| Prototype completeness (4%) | `demo_flow` end to end (Section 5.3) |
| Testing and validation (3%) | Section 8 suite, simulation, survey, user tests |
| Practical usefulness (6%) | Missed-turn rate, unnecessary waiting, lead time |
| Response to judges (5%) | Prepared answers: how accurate is the ETA, what if the queue speeds up, how are multiple counters handled, why not just watch the display |

## 10. Delivery Plan (Member 4)

| Dates | Work |
| --- | --- |
| 28–30 Nov | Freeze `EngineInput`, `EngineOutput` and the scenario signatures (with the additions in Section 3). Test skeleton and golden examples. **Survey live.** Read the interview notes for Q4 to Q6 and Q8 |
| 1–2 Dec | `engine/compute.py` and `rate.py` (A.2 to A.4) with tests (external cron-job.org removed). Spike review 2 Dec |
| 2 Dec | Hand over the threshold defaults and test fixtures for the Gate to Member 1 (ahead of `gate.py` on 3 Dec). |
| 3–5 Dec | `sim/` core: timeline, slicing, service model, `normal` and `accelerate`. **Checkpoint 5 Dec: registration and ETA work.** Survey closes 5 Dec |
| 6–8 Dec | Remaining scenarios and `demo_flow`. Connect to `/demo` with Members 2 and 3. Survey analysis |
| 9–10 Dec | `eval/popsim.py`, arms, metrics, first run. User test design and pilot with one student. **Checkpoint 10 Dec** |
| 11–12 Dec | Full runs (30 replications), sensitivity, charts. User tests with Member 3. **Feature freeze 12 Dec** |
| 13–15 Dec | Evaluation slides (3 charts at most for the 2-minute slot, PRD 18, 6:30 to 8:30), assumptions slide, results committed. Pre-submission test |
| 14 Dec | Cross Q&A rehearsal |
| 17–20 Dec | Keep the deployment active. Rehearse the answers on ETA accuracy |

**Dependencies.** `gate.decide` and the `basic` mode from Member 1 by 3 Dec. `WatchSnapshot` frozen by 30 Nov. Scenario hooks in `demo/` from Member 2 by 6 Dec.

## 11. Risks and Open Decisions

| Risk | Mitigation |
| --- | --- |
| Percentile band is not a real prediction interval | Measure coverage in simulation, tune `spread`, and describe the band honestly |
| Prior parameters (`A`, `T`) are far from reality | They are inputs. Observed rate takes over after `k0` calls. Sensitivity covers `T` and `A` |
| `demo_flow` conflicts with the plan example | Calibration test (Section 5.3), decide 3:30 or 3:00 once and align Appendix C |
| A fresh simulator value hides the student report in the demo | Planned gap in `demo_flow`, or change the resolver priority |
| Simulation looks like proof of real impact | Honest labels on every chart (PRD 13.5) |
| Agent arm equals Rules arm in simulation | Say so. Show layer 2 and layer 3 evidence |
| Too much work for one person (Engine, simulator, evaluation, survey, user tests) | Engine and `demo_flow` come first. Evaluation scope cut order in Section 7.6. Backup: Member 3 (also busy), so agree the cut order early |
| Survey has too few answers by 5 Dec | Share in class groups early, state the real sample size, never inflate |
| Permission for observation not given | Simulation only, stated openly |

**Closed decisions (29 Nov):**

1. Engine interface additions (`aging_after_seconds`, `conflict { flag, needed_shift_minutes }`, `notes` reason codes): **decided**, incorporated into Appendix D Section 8.
2. `D_safe` formula (`m + k_f`): **decided**, aligned across PRD Appendix A.4, Appendix D Section 8, and Section 4.2 here.
3. Basic arm & A.5 thresholds: **decided**, Member 4 hands over threshold defaults and fixtures by **2 Dec**, Member 1 implements `gate.py` (`watch_mode = basic` and Rules Gate) by **3 Dec** (PRD Section 17.2).
4. `demo_flow` calibration: **decided, class until 3:30** (PRD Section 18 and Appendix C sketch aligned).
5. Step 6 of the demo: **decided, planned freshness gap** in `demo_flow` so student-reported updates appear.
6. Steps 7 and 8 of the demo: **decided, presenter taps** in the staff view (PRD Section 18).
7. `call_times` window: **decided**, Appendix D passes 60 minutes for evaluation; Engine uses only the last `W` minutes (default `W = 10`).

**Open parameters (tuned after survey/calibration):**

- Student behaviour parameters (`p_away`, `p_reach`, `p_withdraw`, `p_accept`, response delay), to be adjusted with the survey results.
- Survey tool disclosure (no personal data collected). **[CONFIRM]**
