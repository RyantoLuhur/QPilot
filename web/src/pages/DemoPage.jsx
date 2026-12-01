import { useState, useEffect, useRef } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { Card } from '@astryxdesign/core/Card'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { Token } from '@astryxdesign/core/Token'
import { Divider } from '@astryxdesign/core/Divider'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { List, ListItem } from '@astryxdesign/core/List'
import { Grid } from '@astryxdesign/core/Grid'
import { StudentView } from '../components/StudentView.jsx'
import { StaffView } from '../components/StaffView.jsx'
import { apiRequest } from '../api/client.js'

// ---------------------------------------------------------------------------
// Scenario fixture definitions
// Each step: { calledNumber, traceEntry }
// ---------------------------------------------------------------------------

const SCENARIOS = {
  'demo-flow': {
    label: 'Demo flow',
    registeredNumber: 42,
    steps: [
      {
        called: 24,
        trace: {
          id: 's1',
          time: '3:06 PM',
          action: 'Informational update',
          mode: 'Agent',
          color: 'green',
          why: '#42 registered. ETA window 3:35–3:50 PM (18 numbers ahead).',
        },
      },
      {
        called: 25,
        trace: {
          id: 's2',
          time: '3:08 PM',
          action: 'Stayed silent',
          mode: 'Agent',
          color: 'gray',
          why: 'ETA change < 3 min. No leave-by or urgency threshold crossed.',
        },
      },
      {
        called: 27,
        trace: {
          id: 's3',
          time: '3:14 PM',
          action: 'Stayed silent',
          mode: 'Agent',
          color: 'gray',
          why: 'Queue on-track. No new threshold crossed.',
        },
      },
      {
        called: 30,
        trace: {
          id: 's4',
          time: '3:15 PM',
          action: 'Leave-by reminder',
          mode: 'Agent',
          color: 'blue',
          why: 'Leave by 3:20 PM is 5 min away. Safe arrival deadline 3:32 PM. Push + In-app sent.',
        },
      },
      {
        called: 35,
        trace: {
          id: 's5',
          time: '3:22 PM',
          action: 'Urgency alert',
          mode: 'Agent',
          color: 'orange',
          why: 'Student past leave-by time. ETA window narrowing. Alert escalated.',
        },
      },
      {
        called: 42,
        trace: {
          id: 's6',
          time: '3:38 PM',
          action: '#42 called',
          mode: 'System',
          color: 'green',
          why: 'Number called at Counter 1. Session complete.',
        },
      },
    ],
  },
  accelerates: {
    label: 'Queue accelerates',
    registeredNumber: 38,
    steps: [
      {
        called: 24,
        trace: {
          id: 'a1',
          time: '3:00 PM',
          action: 'Informational update',
          mode: 'Agent',
          color: 'green',
          why: '#38 registered. ETA window 3:28–3:40 PM (14 numbers ahead).',
        },
      },
      {
        called: 28,
        trace: {
          id: 'a2',
          time: '3:04 PM',
          action: 'ETA revision',
          mode: 'Agent',
          color: 'blue',
          why: 'Queue rate 20% faster than baseline. ETA shifted earlier to 3:20–3:30 PM.',
        },
      },
      {
        called: 32,
        trace: {
          id: 'a3',
          time: '3:08 PM',
          action: 'Early leave-by reminder',
          mode: 'Agent',
          color: 'blue',
          why: 'Revised leave-by 3:12 PM now 4 min away. Push + In-app sent.',
        },
      },
      {
        called: 36,
        trace: {
          id: 'a4',
          time: '3:12 PM',
          action: 'Urgency alert',
          mode: 'Agent',
          color: 'orange',
          why: 'Queue ahead < 3. Student must leave now.',
        },
      },
      {
        called: 38,
        trace: {
          id: 'a5',
          time: '3:15 PM',
          action: '#38 called',
          mode: 'System',
          color: 'green',
          why: 'Number called at Counter 2. Session complete.',
        },
      },
    ],
  },
  conflict: {
    label: 'Class conflict',
    registeredNumber: 44,
    steps: [
      {
        called: 27,
        trace: {
          id: 'c1',
          time: '3:00 PM',
          action: 'Informational update',
          mode: 'Agent',
          color: 'green',
          why: '#44 registered. ETA window 3:40–3:55 PM (17 numbers ahead).',
        },
      },
      {
        called: 29,
        trace: {
          id: 'c2',
          time: '3:05 PM',
          action: 'Conflict advisory',
          mode: 'Rules fallback',
          color: 'orange',
          why: 'Free from 3:30 PM + 10 min walk = 3:40 PM. Safe arrival deadline 3:32 PM. Arrival likely too late.',
        },
      },
      {
        called: 33,
        trace: {
          id: 'c3',
          time: '3:10 PM',
          action: 'Withdraw suggestion',
          mode: 'Agent',
          color: 'orange',
          why: 'Conflict unresolved. Agent suggests withdrawing to avoid skip penalty.',
        },
      },
      {
        called: 37,
        trace: {
          id: 'c4',
          time: '3:18 PM',
          action: 'Withdrawn',
          mode: 'System',
          color: 'gray',
          why: 'Student self-withdrew. Removed from downstream ETA calculations.',
        },
      },
    ],
  },
  stale: {
    label: 'Stale data',
    registeredNumber: 40,
    steps: [
      {
        called: 25,
        trace: {
          id: 'st1',
          time: '3:02 PM',
          action: 'Informational update',
          mode: 'Agent',
          color: 'green',
          why: '#40 registered. ETA window 3:30–3:45 PM (15 numbers ahead).',
        },
      },
      {
        called: 27,
        trace: {
          id: 'st2',
          time: '3:08 PM',
          action: 'Freshness warning',
          mode: 'Agent',
          color: 'orange',
          why: 'Queue data 8 min stale. Rate estimate unreliable. ETA range widened.',
        },
      },
      {
        called: 30,
        trace: {
          id: 'st3',
          time: '3:14 PM',
          action: 'Stayed silent',
          mode: 'Agent',
          color: 'gray',
          why: 'Stale data: suppressed ETA revision to avoid misleading student.',
        },
      },
      {
        called: 33,
        trace: {
          id: 'st4',
          time: '3:18 PM',
          action: 'Data refreshed',
          mode: 'System',
          color: 'green',
          why: 'Staff synced queue. ETA recalculated: 3:28–3:38 PM.',
        },
      },
      {
        called: 40,
        trace: {
          id: 'st5',
          time: '3:28 PM',
          action: '#40 called',
          mode: 'System',
          color: 'green',
          why: 'Number called at Counter 1. Session complete.',
        },
      },
    ],
  },
}

const SPEED_MS = { '1x': 3000, '5x': 600, '10x': 300 }

const SCENARIO_ID_MAP = {
  'demo-flow': 'demo_flow',
  accelerates: 'accelerates',
  conflict: 'class_conflict',
  stale: 'stale_data',
}

export function DemoPage({ demoSessionId, onDemoSessionId, onBack }) {
  const [scenario, setScenario] = useState('demo-flow')
  const [stepIndex, setStepIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState('5x')
  const [roleView, setRoleView] = useState('student')
  const [demoTokens, setDemoTokens] = useState({ studentToken: null, studentSessionId: null, staffToken: null })
  const intervalRef = useRef(null)
  const backendAdvanceRef = useRef(null)

  // Initialize backend demo session + view-as tokens (best-effort; falls back cleanly if offline)
  useEffect(() => {
    let active = true
    async function initDemo() {
      try {
        const sess = await apiRequest('/api/demo/session', { demoSessionId })
        if (!active) return
        const sid = sess.demo_session_id
        if (sid && onDemoSessionId) onDemoSessionId(sid)
        const [stu, stf] = await Promise.all([
          apiRequest('/api/demo/view-as', { method: 'POST', demoSessionId: sid, body: { role: 'student' } }),
          apiRequest('/api/demo/view-as', { method: 'POST', demoSessionId: sid, body: { role: 'staff' } }),
        ])
        if (!active) return
        setDemoTokens({
          studentToken: stu.token,
          studentSessionId: stu.session_id,
          staffToken: stf.token,
        })
      } catch {
        // Offline / Vite-only mode
      }
    }
    initDemo()
    return () => { active = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep calling POST /api/demo/advance every 3s while playing, even when tab is hidden (PRD 18)
  useEffect(() => {
    if (!isPlaying || !demoSessionId) {
      clearInterval(backendAdvanceRef.current)
      return undefined
    }
    backendAdvanceRef.current = setInterval(() => {
      apiRequest('/api/demo/advance', { method: 'POST', demoSessionId }).catch(() => {})
    }, 3000)
    return () => clearInterval(backendAdvanceRef.current)
  }, [isPlaying, demoSessionId])

  const scenarioData = SCENARIOS[scenario]
  const steps = scenarioData.steps
  const totalSteps = steps.length
  const currentStep = steps[Math.min(stepIndex, totalSteps - 1)]
  const calledNumber = currentStep.called
  const registeredNumber = scenarioData.registeredNumber
  const isFinished = stepIndex >= totalSteps - 1

  // Derive trace from steps seen so far (no setState in effect)
  const trace = steps
    .slice(0, stepIndex + 1)
    .map((s) => s.trace)
    .filter(Boolean)
    .reverse()

  // Advance step
  const advance = () => {
    setStepIndex((prev) => {
      const next = prev + 1
      if (next >= totalSteps) {
        setIsPlaying(false)
        return totalSteps - 1
      }
      return next
    })
  }

  // Interval player
  useEffect(() => {
    if (isPlaying && !isFinished) {
      intervalRef.current = setInterval(advance, SPEED_MS[speed])
    } else {
      clearInterval(intervalRef.current)
    }
    return () => clearInterval(intervalRef.current)
  }, [isPlaying, speed, isFinished]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleReset = () => {
    setIsPlaying(false)
    setStepIndex(0)
    if (demoSessionId) {
      apiRequest('/api/demo/control', {
        method: 'POST',
        demoSessionId,
        body: { action: 'reset', scenario_id: SCENARIO_ID_MAP[scenario] || 'demo_flow' },
      }).catch(() => {})
    }
  }

  const handleScenarioChange = (val) => {
    setIsPlaying(false)
    setScenario(val)
    setStepIndex(0)
    if (demoSessionId) {
      apiRequest('/api/demo/control', {
        method: 'POST',
        demoSessionId,
        body: { action: 'set_scenario', scenario_id: SCENARIO_ID_MAP[val] || 'demo_flow' },
      }).catch(() => {})
    }
  }

  return (
    <VStack gap={0} width="100%">
      <Center axis="horizontal" width="100%">
        <VStack gap={4} paddingInline={6} paddingBlock={4} maxWidth={1280} width="100%">
          {/* ── Presenter Console Card ───────────────────────────────── */}
          <Card padding={5}>
            <VStack gap={4}>
              {/* Title row */}
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                <HStack vAlign="center" gap={2} wrap="wrap">
                  <Heading level={1}>Demo Presenter Console</Heading>
                  <Token label="SIMULATED DATA" color="orange" size="sm" />
                  <Token label={`Session ${demoSessionId}`} color="gray" size="sm" />
                </HStack>
                <Button label="Back to home" variant="ghost" size="sm" onClick={onBack} />
              </HStack>

              {/* Controls row */}
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={4}>
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Button
                    label={isPlaying ? 'Pause' : isFinished ? 'Replay' : 'Play'}
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (isFinished) {
                        handleReset()
                        setTimeout(() => setIsPlaying(true), 50)
                      } else {
                        setIsPlaying((p) => !p)
                      }
                    }}
                  />
                  <Button
                    label="Reset"
                    variant="secondary"
                    size="sm"
                    onClick={handleReset}
                  />
                  <SegmentedControl label="Speed" value={speed} onChange={setSpeed} size="sm">
                    <SegmentedControlItem value="1x" label="1x" />
                    <SegmentedControlItem value="5x" label="5x" />
                    <SegmentedControlItem value="10x" label="10x" />
                  </SegmentedControl>
                </HStack>

                <HStack gap={3} vAlign="center" wrap="wrap">
                  <SegmentedControl label="Scenario" value={scenario} onChange={handleScenarioChange} size="sm">
                    <SegmentedControlItem value="demo-flow" label="Demo flow" />
                    <SegmentedControlItem value="accelerates" label="Accelerates" />
                    <SegmentedControlItem value="conflict" label="Class conflict" />
                    <SegmentedControlItem value="stale" label="Stale data" />
                  </SegmentedControl>

                  <SegmentedControl label="Role view" value={roleView} onChange={setRoleView} size="sm">
                    <SegmentedControlItem value="student" label="Student" />
                    <SegmentedControlItem value="staff" label="Staff" />
                  </SegmentedControl>
                </HStack>
              </HStack>

              {/* Step indicator + ProgressBar */}
              <VStack gap={1}>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                  <Text type="supporting" color="secondary">
                    Step {Math.min(stepIndex + 1, totalSteps)} of {totalSteps} — {currentStep.trace?.action ?? 'Running'}
                  </Text>
                  <Token
                    label={isPlaying ? `Running ${speed}` : isFinished ? 'Complete' : 'Paused'}
                    color={isPlaying ? 'green' : isFinished ? 'blue' : 'gray'}
                    size="sm"
                  />
                </HStack>
                <ProgressBar
                  label={`Queue progression (Called #${calledNumber} toward Your #${registeredNumber})`}
                  value={calledNumber}
                  max={registeredNumber}
                  hasValueLabel
                  formatValueLabel={(v, m) => `Called #${v} / Your #${m}`}
                />
              </VStack>
            </VStack>
          </Card>

          {/* ── Split panel: View + Decision Log ────────────────────── */}
          <Grid columns={{ minWidth: 460, max: 2 }} gap={5} align="start">
            {/* Left: embedded role view */}
            <VStack gap={3}>
              <Text type="label" weight="semibold" color="secondary">
                {roleView === 'student' ? 'Student view (no login)' : 'Staff view (no login)'}
              </Text>
              {roleView === 'student' ? (
                <StudentView
                  isDemo
                  demoCalledNumber={calledNumber}
                  demoRegisteredNumber={registeredNumber}
                  studentToken={demoTokens.studentToken}
                  studentSessionId={demoTokens.studentSessionId}
                />
              ) : (
                <StaffView
                  isDemo
                  staffToken={demoTokens.staffToken}
                  calledNumber={calledNumber}
                  onCalledNumberChange={() => {}}
                />
              )}
            </VStack>

            {/* Right: decision trace */}
            <VStack gap={3}>
              <Text type="label" weight="semibold" color="secondary">
                Agent Decision Trace
              </Text>
              <Card padding={5}>
                <VStack gap={3}>
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                    <Heading level={2}>Decision Log</Heading>
                    <Token label={`${trace.length} event${trace.length !== 1 ? 's' : ''}`} color="gray" size="sm" />
                  </HStack>
                  <Divider />
                  {trace.length === 0 ? (
                    <Text type="supporting" color="secondary">
                      Press Play to start the simulation.
                    </Text>
                  ) : (
                    <List hasDividers density="balanced">
                      {trace.map((entry) => (
                        <ListItem
                          key={entry.id}
                          itemKey={entry.id}
                          label={
                            <Text type="body" weight="medium">
                              {entry.time} · {entry.action}
                            </Text>
                          }
                          description={
                            <Text type="supporting" color="secondary">
                              {entry.why}
                            </Text>
                          }
                          endContent={<Token label={entry.mode} color={entry.color} size="sm" />}
                        />
                      ))}
                    </List>
                  )}
                </VStack>
              </Card>
            </VStack>
          </Grid>
        </VStack>
      </Center>
    </VStack>
  )
}
