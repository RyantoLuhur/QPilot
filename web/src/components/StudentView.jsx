import { useState, useEffect, useCallback, useRef } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Grid } from '@astryxdesign/core/Grid'
import { Card } from '@astryxdesign/core/Card'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Section } from '@astryxdesign/core/Section'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Banner } from '@astryxdesign/core/Banner'
import { Divider } from '@astryxdesign/core/Divider'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { List, ListItem } from '@astryxdesign/core/List'
import {
  SourceBadge,
  FreshnessLabel,
  ConfidenceChip,
  ConfirmDialog,
} from './SharedChrome.jsx'
import { ReturnPlanAssistantModal } from './ReturnPlanAssistantModal.jsx'
import { buildReturnPlanFromParts } from './returnPlanUtils.js'
import { apiRequest, ApiClientError, subscribeQueueRealtime, urlBase64ToUint8Array } from '../api/client.js'
import './queue-status.css'

const SAMPLE_NOTIFICATIONS = [
  {
    id: 'n1',
    type: 'Leave-by reminder',
    mode: 'Agent',
    color: 'blue',
    time: '3:15 PM',
    channel: 'Web Push + In-app',
    text: 'Leave by 3:17 PM to reach Mailing Room 109 before your safe arrival deadline (3:32 PM).',
    why: 'Proactive check: your leave-by time (3:17 PM) is approaching based on current queue pace.',
  },
  {
    id: 'n2',
    type: 'Info update',
    mode: 'Rules',
    color: 'gray',
    time: '3:06 PM',
    channel: 'In-app',
    text: 'Queue #27 called. Estimated call window for #42 is 3:35–3:50 PM (15 numbers ahead).',
    why: 'Initial ETA range computed after ticket verification.',
  },
]

function formatIsoTime(isoStr) {
  if (!isoStr) return null
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
}

function SyncSkeleton({ width, height }) {
  return <span className="qp-sync-skeleton" style={{ width, height }} aria-hidden="true" />
}

export function StudentView({
  isDemo = false,
  demoCalledNumber,
  demoRegisteredNumber,
  queueNumber,
  studentToken,
  studentSessionId,
}) {
  const isLiveApi = Boolean(studentToken && studentSessionId && !studentToken.startsWith('stu_'))
  const [liveCalledNumber, setLiveCalledNumber] = useState(null)
  const [liveSourceLevel, setLiveSourceLevel] = useState(isDemo ? 3 : 1)
  const [liveConfidence, setLiveConfidence] = useState('Medium')
  const [liveFreshnessState, setLiveFreshnessState] = useState('fresh')
  const [liveEtaText, setLiveEtaText] = useState('Calculating...')
  const [isQueueSyncing, setIsQueueSyncing] = useState(false)
  const [liveAsOfText, setLiveAsOfText] = useState(() =>
    new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
  )
  const [liveActiveNumbers, setLiveActiveNumbers] = useState([])

  const currentCalled = demoCalledNumber ?? liveCalledNumber ?? (isLiveApi ? 0 : 1)
  const claimedNum = queueNumber ? String(queueNumber) : null
  const registeredNumber = isDemo ? (demoRegisteredNumber ? String(demoRegisteredNumber) : '42') : claimedNum

  const [isAssistantOpen, setIsAssistantOpen] = useState(false)
  const [parsedPlan, setParsedPlan] = useState(() =>
    isDemo
      ? buildReturnPlanFromParts({
          availableTotalMins: 15 * 60,
          availableText: '3:00 PM',
          walkMinutes: 10,
          locationLabel: 'Block C',
        })
      : null,
  )

  const [notifications, setNotifications] = useState(() => {
    if (isDemo) return SAMPLE_NOTIFICATIONS
    if (claimedNum) {
      return [
        {
          id: 'init-1',
          type: 'Info update',
          mode: 'Rules',
          color: 'gray',
          time: 'Just now',
          channel: 'In-app',
          text: `Ticket verified for #${claimedNum}. Current called is #${currentCalled} (15 numbers ahead).`,
          why: 'Initial status update after claiming your physical ticket code.',
        },
      ]
    }
    return []
  })

  const [reportInput, setReportInput] = useState('')
  const [reportFeedback, setReportFeedback] = useState(null)
  const [freshnessText, setFreshnessText] = useState('Updated 1 min ago')

  const [pushState, setPushState] = useState('default')
  const [openWhyId, setOpenWhyId] = useState(null)
  const [showSecondaryActions, setShowSecondaryActions] = useState(false)

  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false)
  const [isWithdrawn, setIsWithdrawn] = useState(false)
  const [showPossibleMissed, setShowPossibleMissed] = useState(false)
  const [modalNotif, setModalNotif] = useState(null)
  const seenNotifIdsRef = useRef(new Set(notifications.map((n) => n.id)))
  const hasLoadedNotifsRef = useRef(false)
  const queueSyncSequenceRef = useRef(0)

  const refreshSession = useCallback(async () => {
    if (!isLiveApi) return
    const syncSequence = ++queueSyncSequenceRef.current
    setIsQueueSyncing(true)
    try {
      const view = await apiRequest(`/api/sessions/${studentSessionId}?fast=1`, { token: studentToken })
      if (syncSequence !== queueSyncSequenceRef.current) return
      if (view.queue) {
        if (view.queue.called_number != null) setLiveCalledNumber(view.queue.called_number)
        else setLiveCalledNumber((current) => current ?? 1)
        if (Array.isArray(view.queue.active_numbers)) setLiveActiveNumbers(view.queue.active_numbers)
        if (view.queue.source?.level != null) setLiveSourceLevel(view.queue.source.level)
        if (view.queue.freshness) setLiveFreshnessState(view.queue.freshness)
        const qt = formatIsoTime(view.queue.queue_time)
        if (qt) setLiveAsOfText(qt)
        setFreshnessText(view.queue.stale ? 'Older than 5 min' : 'Updated just now')
      }
      if (view.eta) {
        const low = formatIsoTime(view.eta.low)
        const high = formatIsoTime(view.eta.high)
        if (low && high) setLiveEtaText(`${low}–${high}`)
        else {
          const point = formatIsoTime(view.eta.point)
          setLiveEtaText(point ? `Around ${point}` : 'Estimate unavailable')
        }
        if (view.eta.confidence) {
          const c = view.eta.confidence
          setLiveConfidence(c.charAt(0).toUpperCase() + c.slice(1))
        }
      } else if (view.eta_unavailable_reason === 'number_already_called') {
        setLiveEtaText('Number called')
      } else {
        setLiveEtaText('Estimate unavailable')
      }
      if (view.session?.status === 'withdrawn') setIsWithdrawn(true)
      if (view.plan && view.plan.leave_by) {
        setParsedPlan({
          ok: true,
          availableTotalMins: null,
          availableText: formatIsoTime(view.plan.available_from) || 'Now',
          walkMinutes: view.plan.travel_minutes ?? 10,
          locationLabel: view.plan.location_label || null,
          bufferMinutes: view.plan.buffer_minutes ?? 5,
          leaveByText: formatIsoTime(view.plan.leave_by),
          safeArrivalText: formatIsoTime(view.plan.safe_arrival_deadline),
          hasConflict: Boolean(view.plan.conflict),
          earlyMinutes: view.plan.needed_shift_minutes || 0,
          estimatedArrivalText: null,
          conflictState: view.plan.negotiation_status === 'accepted'
            ? 'resolved'
            : view.plan.negotiation_status === 'declined'
              ? 'advisory'
              : view.plan.conflict
                ? 'negotiating'
                : 'none',
        })
      }
      apiRequest(`/api/sessions/${studentSessionId}/notifications`, { token: studentToken })
        .then((notifRes) => {
          if (syncSequence !== queueSyncSequenceRef.current || !Array.isArray(notifRes.notifications) || notifRes.notifications.length === 0) return
          const mapped = notifRes.notifications.map((n) => ({
            id: n.id,
            type: n.type,
            mode: n.mode,
            color: n.type === 'urgent' || n.type === 'called' ? 'orange' : n.type === 'leave_by' ? 'blue' : 'gray',
            time: formatIsoTime(n.queue_time) || 'Just now',
            channel: n.push_status === 'sent' ? 'Web Push + In-app' : 'In-app',
            text: n.text,
            why: n.reason,
          }))
          if (hasLoadedNotifsRef.current) {
            const newest = mapped.find((m) => !seenNotifIdsRef.current.has(m.id))
            if (newest) setModalNotif(newest)
          }
          mapped.forEach((m) => seenNotifIdsRef.current.add(m.id))
          hasLoadedNotifsRef.current = true
          setNotifications(mapped)
        })
        .catch(() => {})
    } catch {
      // Keep last known UI state if backend is offline or unreachable
      if (syncSequence === queueSyncSequenceRef.current) {
        setLiveEtaText((current) => current === 'Calculating...' ? 'Estimate unavailable · retrying' : current)
      }
    } finally {
      if (syncSequence === queueSyncSequenceRef.current) setIsQueueSyncing(false)
    }
  }, [isLiveApi, studentSessionId, studentToken])

  useEffect(() => {
    const handleRealtimeUpdate = (payload) => {
      // SSE sends called_number; same-browser staff updates send number after
      // the server confirms call_next. Ignore unrelated affected ticket numbers.
      const calledNumber = payload?.called_number ?? (payload?.action === 'call_next' ? payload.number : null)
      if (calledNumber != null) {
        setLiveCalledNumber(Number(calledNumber))
        if (Array.isArray(payload.active_numbers)) setLiveActiveNumbers(payload.active_numbers)
        else if (payload.action === 'call_next') setLiveActiveNumbers([Number(calledNumber)])
        setFreshnessText('Updated just now')
      }
      if (isLiveApi) {
        refreshSession()
      }
    }

    const unsubscribeRealtime = subscribeQueueRealtime({
      token: isLiveApi ? studentToken : null,
      onUpdate: handleRealtimeUpdate,
    })

    if (!isLiveApi) {
      return () => unsubscribeRealtime()
    }

    const initTimer = setTimeout(() => {
      refreshSession()
    }, 0)
    const timer = setInterval(() => {
      if (!document.hidden) refreshSession()
    }, 10000)
    return () => {
      clearTimeout(initTimer)
      unsubscribeRealtime()
      clearInterval(timer)
    }
  }, [isLiveApi, studentToken, refreshSession])

  const registeredInt = registeredNumber ? Number.parseInt(registeredNumber, 10) : 0
  const numbersAhead = currentCalled > 0 ? Math.max(0, registeredInt - currentCalled) : null
  const progressPct = registeredInt > 0 && currentCalled > 0 ? Math.min(100, Math.round((currentCalled / registeredInt) * 100)) : 0

  const handleAssistantPlanResolved = async (nextPlan, rawMessage) => {
    if (isLiveApi && !rawMessage) {
      await refreshSession()
      return
    }
    setParsedPlan(nextPlan)
    if (isLiveApi && rawMessage) {
      apiRequest(`/api/sessions/${studentSessionId}/message`, {
        method: 'POST',
        token: studentToken,
        body: { text: rawMessage },
      })
        .then(() => refreshSession())
        .catch(() => {})
    }
  }

  const handleAcceptEarlyLeave = () => {
    if (!parsedPlan) return
    if (isLiveApi) {
      apiRequest(`/api/sessions/${studentSessionId}/plan/negotiation`, {
        method: 'POST',
        token: studentToken,
        body: { decision: 'accept' },
      })
        .then(() => refreshSession())
        .catch(() => {})
    }
    setParsedPlan((prev) => ({
      ...prev,
      availableText: `${prev.leaveByText} (adjusted)`,
      hasConflict: false,
      conflictState: 'resolved',
    }))
    setNotifications((prev) => [
      {
        id: `sc-${Date.now()}`,
        type: 'Self-correction',
        mode: 'Agent',
        color: 'green',
        time: 'Just now',
        channel: 'In-app',
        text: `Return plan adjusted. Leave by ${parsedPlan.leaveByText} to arrive before ${parsedPlan.safeArrivalText}.`,
        why: `Self-correcting conflict resolution: shifted departure ${parsedPlan.earlyMinutes} min earlier to stay within D_safe.`,
      },
      ...prev,
    ])
  }

  const handleDeclineEarlyLeave = () => {
    if (!parsedPlan) return
    if (isLiveApi) {
      apiRequest(`/api/sessions/${studentSessionId}/plan/negotiation`, {
        method: 'POST',
        token: studentToken,
        body: { decision: 'decline' },
      })
        .then(() => refreshSession())
        .catch(() => {})
    }
    setParsedPlan((prev) => ({
      ...prev,
      conflictState: 'advisory',
    }))
    setNotifications((prev) => [
      {
        id: `adv-${Date.now()}`,
        type: 'Conflict advisory',
        mode: 'Agent',
        color: 'orange',
        time: 'Just now',
        channel: 'In-app',
        text: `Arriving around ${parsedPlan.estimatedArrivalText} exceeds safe arrival (${parsedPlan.safeArrivalText}). Check with staff or withdraw.`,
        why: 'Student unable to leave early; issued conflict advisory per PRD 4.2.',
      },
      ...prev,
    ])
  }

  const handleEnablePush = async () => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushState('denied')
      return
    }
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') {
      setPushState('denied')
      return
    }
    setPushState('granted')
    if (isLiveApi) {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js')
        const { public_key: pubKey } = await apiRequest('/api/push/public-key')
        if (pubKey) {
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(pubKey),
          })
          const json = sub.toJSON()
          await apiRequest('/api/push/subscribe', {
            method: 'POST',
            token: studentToken,
            body: {
              endpoint: json.endpoint,
              p256dh: json.keys?.p256dh || '',
              auth: json.keys?.auth || '',
            },
          })
        }
      } catch {
        // Keep granted UI state with in-app fallback
      }
    }
  }

  const handleUnsubscribePush = async () => {
    setPushState('default')
    if (isLiveApi) {
      apiRequest('/api/push/subscribe', { method: 'DELETE', token: studentToken }).catch(() => {})
    }
  }

  const handleSendTestPush = () => {
    if (isLiveApi) {
      apiRequest('/api/push/test', { method: 'POST', token: studentToken })
        .then(() => refreshSession())
        .catch(() => {})
    }
    const testItem = {
      id: `test-${Date.now()}`,
      type: 'Test alert',
      mode: 'Rules',
      color: 'blue',
      time: 'Just now',
      channel: 'In-app Modal',
      text: `Test notification for #${registeredNumber}. Queue alerts will pop up clearly in this modal.`,
      why: 'Triggered manually via Send test notification.',
    }
    seenNotifIdsRef.current.add(testItem.id)
    setNotifications((prev) => [testItem, ...prev])
    setModalNotif(testItem)
  }

  const handleReport = async () => {
    const parsed = Number.parseInt(reportInput, 10)
    if (!Number.isInteger(parsed) || String(parsed) !== reportInput.trim()) {
      setReportFeedback({ type: 'error', message: 'Enter a valid integer shown on the display.' })
      return
    }
    if (isLiveApi) {
      try {
        await apiRequest(`/api/sessions/${studentSessionId}/report`, {
          method: 'POST',
          token: studentToken,
          body: { number: parsed },
        })
        setReportFeedback({ type: 'success', message: `Reported #${parsed}. Marked as student-reported (awaiting confirmation).` })
        setReportInput('')
        refreshSession()
        return
      } catch (err) {
        if (err instanceof ApiClientError && err.code !== 'backend_unavailable') {
          setReportFeedback({ type: 'error', message: err.message })
          return
        }
      }
    }
    if (parsed < currentCalled) {
      setReportFeedback({ type: 'error', message: `Rejected: number cannot be lower than last known (${currentCalled}).` })
      return
    }
    const maxPlausible = Math.max(currentCalled + 15, registeredInt)
    if (parsed > maxPlausible) {
      setReportFeedback({ type: 'error', message: `Rejected: jump exceeds plausible range (max #${maxPlausible}).` })
      return
    }
    setReportFeedback({ type: 'success', message: `Reported #${parsed}. Marked as student-reported (awaiting confirmation).` })
    setReportInput('')
  }

  if (!registeredNumber) {
    return (
      <Card padding={6}>
        <VStack gap={2}>
          <Heading level={2}>No active ticket</Heading>
          <Text type="body" color="secondary">
            Claim your 6-character physical queue ticket code on the Student access page to start monitoring.
          </Text>
        </VStack>
      </Card>
    )
  }

  const handleConfirmWithdraw = () => {
    if (isLiveApi) {
      apiRequest(`/api/sessions/${studentSessionId}/withdraw`, {
        method: 'POST',
        token: studentToken,
      })
        .then(() => refreshSession())
        .catch(() => {})
    }
    setIsWithdrawn(true)
    setIsWithdrawOpen(false)
    setNotifications((prev) => [
      {
        id: `wd-${Date.now()}`,
        type: 'Withdraw Coach',
        mode: 'Agent',
        color: 'orange',
        time: 'Just now',
        channel: 'In-app',
        text: `Session closed as withdrawn. Step 1: Return physical slip #${registeredNumber} to Mailing Room 109 staff. Step 2: Request a new ticket if you still need to collect today.`,
        why: 'Proactive Withdraw Coach guided session closure and physical slip return per Mailing Room rule QR-09.',
      },
      ...prev,
    ])
  }

  const isMissedTrigger = !isWithdrawn && (currentCalled > registeredInt || (isDemo && showPossibleMissed))

  return (
    <VStack gap={isDemo ? 4 : 5} width="100%">
      {isMissedTrigger && (
        <Banner
          status="warning"
          collapsible={false}
          title="Possible missed turn · Withdraw Coach"
          description={`Subsequent numbers have been called (#${currentCalled} vs your #${registeredNumber}). Your turn may have been missed. Check with Mailing Room staff, or withdraw now and return your physical slip for a new number.`}
          endContent={
            <HStack gap={2} wrap="wrap">
              <Button
                label="Withdraw & guide me"
                variant="destructive"
                size="sm"
                onClick={() => setIsWithdrawOpen(true)}
              />
              {isDemo && showPossibleMissed && (
                <Button
                  label="Hide preview"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowPossibleMissed(false)}
                />
              )}
            </HStack>
          }
        />
      )}

      {isWithdrawn && (
        <Banner
          status="info"
          collapsible={false}
          title="Session withdrawn"
          description={`Session closed. Step 1: Return physical slip #${registeredNumber} to Mailing Room 109 staff. Step 2: Request a new ticket if you still need to collect today.`}
        />
      )}

      <Section variant="surface" padding={4}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Heading level={3}>Ticket #{registeredNumber}</Heading>
              {isDemo ? (
                <Token label="Demo simulation" color="gray" size="sm" />
              ) : (
                <Token label="Ticket verified" color="green" size="sm" />
              )}
              {isWithdrawn && <Token label="Withdrawn" color="orange" size="sm" />}
            </HStack>
            <Text type="supporting" color="secondary">
              {numbersAhead === null ? <SyncSkeleton width={108} height={12} /> : numbersAhead === 0 ? 'Your turn is up' : `${numbersAhead} numbers ahead of you`}
            </Text>
          </HStack>
          {currentCalled === 0 ? <SyncSkeleton width="100%" height={8} /> : <ProgressBar value={progressPct} max={100} />}
        </VStack>
      </Section>

      <Grid columns={isDemo ? 1 : { minWidth: 340, max: 2 }} gap={isDemo ? 4 : 5} align="start">
        <VStack gap={isDemo ? 4 : 5}>
          <Card padding={6}>
            <VStack gap={5}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Queue Status & ETA</Heading>
                <HStack gap={2} wrap="wrap">
                  <SourceBadge level={liveSourceLevel} />
                  <ConfidenceChip level={liveConfidence} />
                </HStack>
              </HStack>

              <HStack hAlign="between" wrap="wrap" gap={6}>
                <VStack gap={1}>
                  <Text type="supporting" color="secondary">
                    Current called
                  </Text>
                  <Heading level={3} type="display-2">
                    {currentCalled === 0 ? <SyncSkeleton width={70} height={38} /> : `#${currentCalled}`}
                  </Heading>
                  <Text type="supporting" color="secondary">
                    {currentCalled === 0 ? <>Main Counter · Serving <SyncSkeleton width={42} height={10} /></> : `Main Counter · Serving #${liveActiveNumbers[0] ?? currentCalled}`}
                  </Text>
                </VStack>

                <VStack gap={1}>
                  <Text type="supporting" color="secondary">
                    Estimated call window
                  </Text>
                  <Heading level={3} type="display-2">
                    {currentCalled === 0 ? <SyncSkeleton width={220} height={38} /> : liveEtaText}
                  </Heading>
                  <Text type="supporting" color="secondary">
                    {numbersAhead === null ? <SyncSkeleton width={144} height={10} /> : `${numbersAhead} numbers ahead · as of ${liveAsOfText}`}
                  </Text>
                </VStack>
              </HStack>

              <Divider />

              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <HStack gap={2} vAlign="center">
                  <FreshnessLabel text={freshnessText} state={liveFreshnessState} />
                  {isQueueSyncing && <SyncSkeleton width={38} height={8} />}
                </HStack>
                {isDemo ? (
                  <Button
                    label={showPossibleMissed ? 'Hide missed-turn preview' : 'Preview possible missed turn'}
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowPossibleMissed((prev) => !prev)}
                  />
                ) : (
                  <Button
                    label="Refresh"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setFreshnessText('Updated just now')
                      refreshSession()
                    }}
                  />
                )}
              </HStack>
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Heading level={2}>My Return Plan</Heading>
                  {parsedPlan?.conflictState === 'negotiating' && (
                    <Token label="Conflict" color="orange" size="sm" />
                  )}
                  {parsedPlan?.conflictState === 'resolved' && (
                    <Token label="Adjusted" color="green" size="sm" />
                  )}
                  {parsedPlan?.conflictState === 'advisory' && (
                    <Token label="Conflict advisory" color="orange" size="sm" />
                  )}
                </HStack>
                <Button
                  label="Ask AI Assistant"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsAssistantOpen(true)}
                />
              </HStack>

              {parsedPlan ? (
                <VStack gap={3}>
                  <HStack gap={2} wrap="wrap">
                    <Token label={`Available from: ${parsedPlan.availableText}`} color="default" size="sm" />
                    {parsedPlan.locationLabel && (
                      <Token label={`From: ${parsedPlan.locationLabel}`} color="blue" size="sm" />
                    )}
                    <Token label={`Travel: ${parsedPlan.walkMinutes} min`} color="default" size="sm" />
                    <Token label={`Buffer: ${parsedPlan.bufferMinutes} min`} color="default" size="sm" />
                  </HStack>

                  <HStack hAlign="between" wrap="wrap" gap={4}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Leave by
                      </Text>
                      <Heading level={3} type="display-3">
                        {parsedPlan.leaveByText}
                      </Heading>
                    </VStack>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Arrive by (latest safe time)
                      </Text>
                      <Heading level={3} type="display-3">
                        {parsedPlan.safeArrivalText}
                      </Heading>
                    </VStack>
                  </HStack>

                  <Text type="supporting" color="secondary">
                    {parsedPlan.conflictState === 'negotiating'
                      ? `Schedule conflict detected (${parsedPlan.availableText} vs ${parsedPlan.leaveByText}). Open AI Assistant to adjust or withdraw.`
                      : parsedPlan.conflictState === 'advisory'
                        ? `Arriving at ${parsedPlan.estimatedArrivalText} exceeds safe arrival (${parsedPlan.safeArrivalText}). Check with staff or withdraw in AI Assistant.`
                        : `Leave by ${parsedPlan.leaveByText} to arrive before ${parsedPlan.safeArrivalText} with a ${parsedPlan.walkMinutes}-minute walk and ${parsedPlan.bufferMinutes}-minute safety margin.`}
                  </Text>
                </VStack>
              ) : (
                <VStack gap={3} hAlign="start">
                  <Text type="supporting" color="secondary">
                    No return plan set yet. Open the AI Assistant to share where you are or when you are free.
                  </Text>
                  <Button
                    label="Set plan with AI Assistant"
                    variant="secondary"
                    size="sm"
                    onClick={() => setIsAssistantOpen(true)}
                  />
                </VStack>
              )}
            </VStack>
          </Card>
        </VStack>

        <VStack gap={isDemo ? 4 : 5}>
          <Card padding={isDemo ? 5 : 6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Notifications</Heading>
                <Token
                  label={`Push: ${pushState === 'granted' ? 'Enabled' : pushState === 'denied' ? 'Blocked (in-app fallback)' : 'Not enabled'}`}
                  color={pushState === 'granted' ? 'green' : pushState === 'denied' ? 'orange' : 'gray'}
                  size="sm"
                />
              </HStack>

              <HStack gap={2} wrap="wrap">
                {pushState !== 'granted' && (
                  <Button
                    label="Enable push notifications"
                    variant="secondary"
                    size="sm"
                    onClick={handleEnablePush}
                  />
                )}
                {pushState === 'granted' && (
                  <>
                    <Button
                      label="Send test notification"
                      variant="secondary"
                      size="sm"
                      onClick={handleSendTestPush}
                    />
                    <Button
                      label="Remove my subscription"
                      variant="ghost"
                      size="sm"
                      onClick={handleUnsubscribePush}
                    />
                  </>
                )}
              </HStack>

              {pushState === 'denied' && (
                <Text type="supporting" color="secondary">
                  Browser push is blocked. Allow notifications in site settings, or rely on this in-app list.
                </Text>
              )}

              <Divider />

              {notifications.length === 0 ? (
                <Text type="supporting" color="secondary">
                  No notifications yet. Alerts will appear here when your leave-by time or turn approaches.
                </Text>
              ) : (
                <List hasDividers density="balanced">
                  {notifications.map((notif) => (
                    <ListItem
                      key={notif.id}
                      itemKey={notif.id}
                      label={
                        <VStack gap={1}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Token label={notif.type} color={notif.color} size="sm" />
                            <Token label={notif.mode ?? 'Rules'} color={notif.mode === 'Agent' ? 'blue' : 'default'} size="sm" />
                            <Text type="supporting" color="secondary">
                              {notif.time} · {notif.channel}
                            </Text>
                          </HStack>
                          <Text type="body">{notif.text}</Text>
                        </VStack>
                      }
                      description={
                        openWhyId === notif.id ? (
                          <Text type="supporting" color="secondary">
                            Why: {notif.why}
                          </Text>
                        ) : undefined
                      }
                      endContent={
                        <Button
                          label={openWhyId === notif.id ? 'Hide' : 'Why?'}
                          variant="ghost"
                          size="sm"
                          onClick={() => setOpenWhyId(openWhyId === notif.id ? null : notif.id)}
                        />
                      }
                    />
                  ))}
                </List>
              )}
            </VStack>
          </Card>

          <Section variant="surface" padding={4}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Text type="label" weight="semibold" color="secondary">
                  More options (Report or Withdraw)
                </Text>
                <Button
                  label={showSecondaryActions ? 'Hide' : 'Show'}
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowSecondaryActions((prev) => !prev)}
                />
              </HStack>

              {showSecondaryActions && (
                <VStack gap={4}>
                  <Divider />
                  <VStack gap={2}>
                    <Heading level={3}>Report displayed number</Heading>
                    <Text type="supporting" color="secondary">
                      Help update the queue by typing the number shown on the Mailing Room display.
                    </Text>
                    <HStack gap={2} vAlign="end" wrap="wrap">
                      <TextInput
                        label="Displayed number"
                        value={reportInput}
                        onChange={(val) => {
                          setReportInput(val)
                          if (reportFeedback) setReportFeedback(null)
                        }}
                        placeholder="e.g. 29"
                        size="sm"
                        status={reportFeedback ? { type: reportFeedback.type, message: reportFeedback.message } : undefined}
                        onEnter={handleReport}
                      />
                      <Button label="Report" variant="secondary" size="sm" onClick={handleReport} />
                    </HStack>
                  </VStack>

                  <Divider />

                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                    <VStack gap={1} maxWidth={300}>
                      <Heading level={3}>Unable to collect?</Heading>
                      <Text type="supporting" color="secondary">
                        Close your monitoring session and return your physical number to staff.
                      </Text>
                    </VStack>
                    <Button
                      label="Withdraw my number"
                      variant="destructive"
                      size="sm"
                      isDisabled={isWithdrawn}
                      onClick={() => setIsWithdrawOpen(true)}
                    />
                  </HStack>
                </VStack>
              )}
            </VStack>
          </Section>
        </VStack>
      </Grid>

      <ReturnPlanAssistantModal
        isOpen={isAssistantOpen}
        onOpenChange={setIsAssistantOpen}
        isDemo={isDemo}
        currentCalled={currentCalled}
        registeredNumber={registeredNumber}
        numbersAhead={numbersAhead}
        parsedPlan={parsedPlan}
        studentToken={studentToken}
        studentSessionId={studentSessionId}
        onPlanResolved={handleAssistantPlanResolved}
        onAcceptEarlyLeave={handleAcceptEarlyLeave}
        onDeclineEarlyLeave={handleDeclineEarlyLeave}
        onRequestWithdraw={() => setIsWithdrawOpen(true)}
      />

      <ConfirmDialog
        isOpen={isWithdrawOpen}
        onOpenChange={setIsWithdrawOpen}
        title="Withdraw queue session?"
        description="Your monitoring session will close as withdrawn. Please return your physical queue number to Mailing Room staff."
        actionLabel="Confirm withdraw"
        onAction={handleConfirmWithdraw}
      />

      <Dialog
        isOpen={Boolean(modalNotif)}
        onOpenChange={(open) => {
          if (!open) setModalNotif(null)
        }}
        width={440}
        purpose="info"
        padding={5}
      >
        {modalNotif && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title={modalNotif.type}
              subtitle={`QueuePilot Alert · ${modalNotif.time}`}
              onOpenChange={(open) => {
                if (!open) setModalNotif(null)
              }}
            />
            <HStack gap={2} wrap="wrap">
              <Token label={modalNotif.mode} color={modalNotif.color || 'blue'} size="sm" />
              <Token label={modalNotif.channel || 'In-app'} color="gray" size="sm" />
            </HStack>
            <Text type="body">{modalNotif.text}</Text>
            {modalNotif.why && (
              <Section variant="surface" padding={3}>
                <VStack gap={1}>
                  <Text type="label" weight="semibold" color="secondary">
                    Why?
                  </Text>
                  <Text type="supporting" color="secondary">
                    {modalNotif.why}
                  </Text>
                </VStack>
              </Section>
            )}
            <HStack hAlign="end" width="100%">
              <Button label="Got it" variant="primary" size="sm" onClick={() => setModalNotif(null)} />
            </HStack>
          </VStack>
        )}
      </Dialog>
    </VStack>
  )
}
