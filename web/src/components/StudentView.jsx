import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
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
import { buildReturnPlanFromParts, formatClockMinutes, getNowTotalMins } from './returnPlanUtils.js'
import { apiRequest, ApiClientError, subscribeQueueRealtime, urlBase64ToUint8Array } from '../api/client.js'

const SAMPLE_NOTIFICATIONS = [
  {
    id: 'n1',
    type: 'Leave-by reminder',
    mode: 'Agent',
    color: 'blue',
    time: 'Just now',
    channel: 'Web Push + In-app',
    text: 'Leave soon to reach Mailing Room 109 before your safe arrival deadline.',
    why: 'Your leave-by time is approaching based on current queue pace.',
  },
]

function formatIsoTime(isoStr) {
  if (!isoStr) return null
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
}

function getHumanConfidenceLabel(conf) {
  const lower = (conf || 'medium').toLowerCase()
  if (lower === 'high') return 'Estimate: high accuracy'
  if (lower === 'low') return 'Estimate: early (refines as queue moves)'
  return 'Estimate: fairly accurate'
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
  const [liveEtaText, setLiveEtaText] = useState(null)
  const [liveAsOfText, setLiveAsOfText] = useState(() =>
    new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
  )
  const [liveActiveNumbers, setLiveActiveNumbers] = useState([1])

  const currentCalled = demoCalledNumber ?? liveCalledNumber ?? 1
  const claimedNum = queueNumber ? String(queueNumber) : null
  const registeredNumber = isDemo ? (demoRegisteredNumber ? String(demoRegisteredNumber) : '42') : claimedNum
  const registeredInt = registeredNumber ? Number.parseInt(registeredNumber, 10) : 0
  const numbersAhead = Math.max(0, registeredInt - currentCalled)
  const progressPct = registeredInt > 0 ? Math.min(100, Math.round((currentCalled / registeredInt) * 100)) : 0

  // Always compute a human-friendly fallback ETA instead of showing "Calculating..."
  const estimatedMinsAway = Math.max(1, numbersAhead * 3)
  const fallbackWindow = useMemo(() => {
    if (numbersAhead === 0) return 'Now'
    const nowMins = getNowTotalMins()
    const low = formatClockMinutes(nowMins + Math.max(1, Math.round(numbersAhead * 2.5)))
    const high = formatClockMinutes(nowMins + Math.max(2, Math.round(numbersAhead * 3.5)))
    return `${low}–${high}`
  }, [numbersAhead])
  const displayedEtaWindow = liveEtaText || fallbackWindow

  const [isAssistantOpen, setIsAssistantOpen] = useState(false)
  const [parsedPlan, setParsedPlan] = useState(() =>
    isDemo
      ? buildReturnPlanFromParts({
          availableTotalMins: getNowTotalMins(),
          availableText: 'Now',
          walkMinutes: 10,
          locationLabel: 'Block C',
        })
      : null,
  )

  const [notifications, setNotifications] = useState(() => {
    if (isDemo) return SAMPLE_NOTIFICATIONS
    if (claimedNum) {
      const aheadInit = Math.max(0, Number(claimedNum) - currentCalled)
      return [
        {
          id: 'init-1',
          type: 'Queue update',
          mode: 'Rules',
          color: 'gray',
          time: 'Just now',
          channel: 'In-app',
          text: `Ticket #${claimedNum} verified. Counter is at #${currentCalled} (${aheadInit} ahead).`,
          why: 'Initial status update after claiming your physical ticket code.',
        },
      ]
    }
    return []
  })

  const [reportInput, setReportInput] = useState('')
  const [reportFeedback, setReportFeedback] = useState(null)
  const [freshnessText, setFreshnessText] = useState('Updated just now')

  const [pushState, setPushState] = useState('default')
  const [openWhyId, setOpenWhyId] = useState(null)
  const [showTechDetails, setShowTechDetails] = useState(false)
  const [showMoreOptions, setShowMoreOptions] = useState(false)

  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false)
  const [isWithdrawn, setIsWithdrawn] = useState(false)
  const [showPossibleMissed, setShowPossibleMissed] = useState(false)
  const [modalNotif, setModalNotif] = useState(null)
  const seenNotifIdsRef = useRef(new Set(notifications.map((n) => n.id)))
  const hasLoadedNotifsRef = useRef(false)

  // Group identical notifications (e.g. multiple test alerts) so the feed stays clean
  const groupedNotifications = useMemo(() => {
    const groups = []
    const byKey = new Map()
    for (const n of notifications) {
      const key = `${n.type}::${n.text}`
      if (byKey.has(key)) {
        const existing = byKey.get(key)
        existing.count += 1
      } else {
        const entry = { ...n, count: 1 }
        byKey.set(key, entry)
        groups.push(entry)
      }
    }
    return groups
  }, [notifications])

  const refreshSession = useCallback(async () => {
    if (!isLiveApi) return
    try {
      const [view, notifRes] = await Promise.all([
        apiRequest(`/api/sessions/${studentSessionId}`, { token: studentToken }),
        apiRequest(`/api/sessions/${studentSessionId}/notifications`, { token: studentToken }),
      ])
      if (view.queue) {
        if (view.queue.called_number != null) setLiveCalledNumber(view.queue.called_number)
        if (view.queue.source?.level != null) setLiveSourceLevel(view.queue.source.level)
        if (view.queue.freshness) setLiveFreshnessState(view.queue.freshness)
        if (Array.isArray(view.queue.active_numbers) && view.queue.active_numbers.length > 0) {
          setLiveActiveNumbers(view.queue.active_numbers)
        }
        const qt = formatIsoTime(view.queue.queue_time)
        if (qt) setLiveAsOfText(qt)
        setFreshnessText(view.queue.stale ? 'Older than 5 min' : 'Updated just now')
      }
      if (view.eta) {
        const low = formatIsoTime(view.eta.low)
        const high = formatIsoTime(view.eta.high)
        if (low && high) setLiveEtaText(`${low}–${high}`)
        if (view.eta.confidence) {
          const c = view.eta.confidence
          setLiveConfidence(c.charAt(0).toUpperCase() + c.slice(1))
        }
      } else if (view.eta_unavailable_reason === 'number_already_called') {
        setLiveEtaText('Number called')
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
      if (Array.isArray(notifRes.notifications) && notifRes.notifications.length > 0) {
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
      }
    } catch {
      // Keep last known UI state if backend is unreachable
    }
  }, [isLiveApi, studentSessionId, studentToken])

  useEffect(() => {
    const handleRealtimeUpdate = (payload) => {
      if (payload?.number != null) {
        setLiveCalledNumber(Number(payload.number))
        setLiveActiveNumbers([Number(payload.number)])
        setFreshnessText('Updated just now')
      }
      if (isLiveApi) {
        setTimeout(() => refreshSession(), 400)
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

  const handleAssistantPlanResolved = async (nextPlan, rawMessage) => {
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
        type: 'Plan adjusted',
        mode: 'Agent',
        color: 'green',
        time: 'Just now',
        channel: 'In-app',
        text: `Return plan adjusted. Leave by ${parsedPlan.leaveByText} to arrive before ${parsedPlan.safeArrivalText}.`,
        why: `Shifted departure ${parsedPlan.earlyMinutes} min earlier to stay within safe arrival deadline.`,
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
        why: 'Student unable to leave early; issued conflict advisory.',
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
      text: `Test notification for #${registeredNumber}. Queue alerts will pop up clearly like this.`,
      why: 'Triggered manually from developer test controls.',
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
        setReportFeedback({ type: 'success', message: `Reported #${parsed}. Thank you for helping keep the queue accurate.` })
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
      setReportFeedback({ type: 'error', message: `Rejected: number cannot be lower than last known (#${currentCalled}).` })
      return
    }
    const maxPlausible = Math.max(currentCalled + 15, registeredInt)
    if (parsed > maxPlausible) {
      setReportFeedback({ type: 'error', message: `Rejected: jump exceeds plausible range (max #${maxPlausible}).` })
      return
    }
    setReportFeedback({ type: 'success', message: `Reported #${parsed}. Thank you for helping keep the queue accurate.` })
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
        type: 'Session withdrawn',
        mode: 'Agent',
        color: 'orange',
        time: 'Just now',
        channel: 'In-app',
        text: `Session closed. Please return physical slip #${registeredNumber} to Mailing Room 109 staff.`,
        why: 'Session closed per Mailing Room rule QR-09.',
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
          title="Your turn may have been missed"
          description={`Counter is at #${currentCalled} (past your #${registeredNumber}). Check with Mailing Room staff, or withdraw and return your paper slip for a new number.`}
          endContent={
            <HStack gap={2} wrap="wrap">
              <Button
                label="Withdraw my number"
                variant="destructive"
                size="sm"
                onClick={() => setIsWithdrawOpen(true)}
              />
              {isDemo && showPossibleMissed && (
                <Button
                  label="Hide preview"
                  variant="secondary"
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
          description={`Please hand your physical paper slip #${registeredNumber} back to Mailing Room 109 staff, and take a new number if you still need to collect today.`}
        />
      )}

      {/* Clear Top Context + Labeled Progress */}
      <Section variant="surface" padding={5}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <VStack gap={1}>
              <Heading level={1}>Parcel Collection Queue · Mailing Room 109</Heading>
              <Text type="body" color="secondary">
                Your position: #{registeredNumber} · {numbersAhead === 0 ? 'Your turn is up now' : `${numbersAhead} numbers ahead of you (about ${estimatedMinsAway} min)`}
              </Text>
            </VStack>
            <Token
              label={isWithdrawn ? 'Withdrawn' : isDemo ? 'Demo simulation' : 'Active ticket'}
              color={isWithdrawn ? 'orange' : isDemo ? 'gray' : 'green'}
              size="sm"
            />
          </HStack>
          <ProgressBar
            label={`Queue progress (#${currentCalled} called out of your #${registeredNumber})`}
            value={progressPct}
            max={100}
            hasValueLabel
            formatValueLabel={() => `Called #${currentCalled} / Your #${registeredNumber}`}
          />
        </VStack>
      </Section>

      <Grid columns={isDemo ? 1 : { minWidth: 320, max: 2 }} gap={isDemo ? 4 : 5} align="start">
        {/* Left Column: ETA & Primary Return Plan CTA */}
        <VStack gap={isDemo ? 4 : 5}>
          <Card padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Queue Status & ETA</Heading>
                <Button
                  label={showTechDetails ? 'Hide details' : 'Details'}
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowTechDetails((prev) => !prev)}
                />
              </HStack>

              <HStack hAlign="between" wrap="wrap" gap={6}>
                <VStack gap={1}>
                  <Text type="label" color="secondary">
                    Now serving
                  </Text>
                  <Heading level={3} type="display-2">
                    #{currentCalled}
                  </Heading>
                  <Text type="body" color="secondary">
                    Main Counter · #{liveActiveNumbers[0] ?? currentCalled}
                  </Text>
                </VStack>

                <VStack gap={1}>
                  <Text type="label" color="secondary">
                    Estimated call window
                  </Text>
                  <Heading level={3} type="display-2">
                    {displayedEtaWindow}
                  </Heading>
                  <Text type="body" color="secondary">
                    {numbersAhead === 0
                      ? 'Report to Mailing Room 109 now'
                      : `About ${estimatedMinsAway} min away · refines as queue moves`}
                  </Text>
                </VStack>
              </HStack>

              {showTechDetails && (
                <>
                  <Divider />
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <SourceBadge level={liveSourceLevel} />
                    <ConfidenceChip level={liveConfidence} />
                    <FreshnessLabel text={`${freshnessText} (as of ${liveAsOfText})`} state={liveFreshnessState} />
                  </HStack>
                </>
              )}

              <Divider />

              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Text type="body" color="secondary">
                  {getHumanConfidenceLabel(liveConfidence)} · {freshnessText}
                </Text>
                {isDemo ? (
                  <Button
                    label={showPossibleMissed ? 'Hide missed-turn preview' : 'Preview missed turn'}
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowPossibleMissed((prev) => !prev)}
                  />
                ) : (
                  <Button
                    label="Refresh"
                    variant="secondary"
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

          {/* Primary Feature Card: My Return Plan */}
          <Card padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>My Return Plan</Heading>
                {parsedPlan?.conflictState === 'negotiating' && (
                  <Token label="Schedule conflict" color="orange" size="sm" />
                )}
                {parsedPlan?.conflictState === 'resolved' && (
                  <Token label="Adjusted" color="green" size="sm" />
                )}
                {parsedPlan?.conflictState === 'advisory' && (
                  <Token label="Likely late" color="orange" size="sm" />
                )}
              </HStack>

              {parsedPlan ? (
                <VStack gap={3}>
                  <Text type="body">
                    {numbersAhead === 0
                      ? 'Your number is up. Head to Mailing Room 109 now.'
                      : `Your turn is about ${estimatedMinsAway} min away. Leave by ${parsedPlan.leaveByText}.`}
                  </Text>

                  <HStack hAlign="between" wrap="wrap" gap={4}>
                    <VStack gap={1}>
                      <Text type="label" color="secondary">
                        Leave by
                      </Text>
                      <Heading level={3} type="display-3">
                        {parsedPlan.leaveByText}
                      </Heading>
                    </VStack>
                    <VStack gap={1}>
                      <Text type="label" color="secondary">
                        Arrive by (latest safe time)
                      </Text>
                      <Heading level={3} type="display-3">
                        {parsedPlan.safeArrivalText}
                      </Heading>
                    </VStack>
                  </HStack>

                  <HStack gap={2} wrap="wrap">
                    <Token label={`Free: ${parsedPlan.availableText}`} color="default" size="sm" />
                    {parsedPlan.locationLabel && (
                      <Token label={`From: ${parsedPlan.locationLabel}`} color="blue" size="sm" />
                    )}
                    <Token label={`Walk: ${parsedPlan.walkMinutes} min`} color="default" size="sm" />
                    <Token label={`Buffer: ${parsedPlan.bufferMinutes} min`} color="default" size="sm" />
                  </HStack>

                  <HStack hAlign="start">
                    <Button
                      label="Plan when to head back"
                      variant="primary"
                      onClick={() => setIsAssistantOpen(true)}
                    />
                  </HStack>
                </VStack>
              ) : (
                <VStack gap={3} hAlign="start">
                  <Text type="body" color="secondary">
                    Tell QueuePilot where you are on campus or when your class ends so we can alert you at the exact time to walk back.
                  </Text>
                  <Button
                    label="Plan when to head back"
                    variant="primary"
                    onClick={() => setIsAssistantOpen(true)}
                  />
                </VStack>
              )}
            </VStack>
          </Card>
        </VStack>

        {/* Right Column: Notifications + More Options (balanced height) */}
        <VStack gap={isDemo ? 4 : 5}>
          <Card padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Alerts & Notifications</Heading>
                <HStack gap={2}>
                  {pushState !== 'granted' ? (
                    <Button
                      label="Enable alerts"
                      variant="secondary"
                      size="sm"
                      onClick={handleEnablePush}
                    />
                  ) : (
                    <Button
                      label="Turn off alerts"
                      variant="secondary"
                      size="sm"
                      onClick={handleUnsubscribePush}
                    />
                  )}
                </HStack>
              </HStack>

              {pushState === 'denied' && (
                <Text type="body" color="secondary">
                  Browser notifications are blocked. You will still see alerts right here in-app.
                </Text>
              )}

              <Divider />

              {groupedNotifications.length === 0 ? (
                <Text type="body" color="secondary">
                  No alerts yet. We will notify you here when your leave-by time or turn approaches.
                </Text>
              ) : (
                <List hasDividers density="balanced">
                  {groupedNotifications.map((n) => (
                    <ListItem
                      key={n.id}
                      itemKey={n.id}
                      label={
                        <HStack gap={2} vAlign="center" wrap="wrap">
                          <Text type="body" weight="semibold">{n.type}</Text>
                          {n.count > 1 && <Token label={`×${n.count}`} color="gray" size="sm" />}
                          <Text type="supporting" color="secondary">{n.time}</Text>
                        </HStack>
                      }
                      description={
                        <VStack gap={2}>
                          <Text type="body">{n.text}</Text>
                          {openWhyId === n.id && (
                            <Text type="supporting" color="secondary">
                              Why: {n.why}
                            </Text>
                          )}
                        </VStack>
                      }
                      endContent={
                        <Button
                          label={openWhyId === n.id ? 'Hide' : 'Why?'}
                          variant="secondary"
                          size="sm"
                          onClick={() => setOpenWhyId((prev) => (prev === n.id ? null : n.id))}
                        />
                      }
                    />
                  ))}
                </List>
              )}

              {(isDemo || showTechDetails) && (
                <>
                  <Divider />
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                    <Text type="supporting" color="secondary">
                      Developer alert test
                    </Text>
                    <Button
                      label="Send test notification"
                      variant="secondary"
                      size="sm"
                      onClick={handleSendTestPush}
                    />
                  </HStack>
                </>
              )}
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center">
                <Heading level={3}>More options</Heading>
                <Button
                  label={showMoreOptions ? 'Hide' : 'Open'}
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowMoreOptions((prev) => !prev)}
                />
              </HStack>

              {!showMoreOptions ? (
                <Text type="body" color="secondary">
                  Report the number on the Mailing Room screen, or withdraw if you cannot collect today.
                </Text>
              ) : (
                <VStack gap={4}>
                  <Divider />
                  <VStack gap={2}>
                    <Text type="body" weight="semibold">
                      Help update the queue for everyone
                    </Text>
                    <Text type="body" color="secondary">
                      Passing by Mailing Room 109? Enter the number currently shown on the display screen to keep ETAs accurate for other students.
                    </Text>
                    <HStack gap={2} vAlign="end" wrap="wrap">
                      <TextInput
                        label="Number on screen"
                        value={reportInput}
                        onChange={(val) => {
                          setReportInput(val)
                          if (reportFeedback) setReportFeedback(null)
                        }}
                        placeholder="e.g. 28"
                        size="sm"
                        status={
                          reportFeedback
                            ? {
                                type: reportFeedback.type === 'error' ? 'error' : 'info',
                                message: reportFeedback.message,
                              }
                            : undefined
                        }
                        onEnter={handleReport}
                      />
                      <Button
                        label="Report"
                        variant="secondary"
                        size="sm"
                        isDisabled={!reportInput.trim()}
                        onClick={handleReport}
                      />
                    </HStack>
                  </VStack>

                  <Divider />

                  <VStack gap={2} hAlign="start">
                    <Text type="body" weight="semibold">
                      Unable to collect today?
                    </Text>
                    <Text type="body" color="secondary">
                      Withdraw your monitoring session and hand your physical paper slip back to Mailing Room staff so the queue stays accurate.
                    </Text>
                    <Button
                      label="Withdraw my number"
                      variant="destructive"
                      size="sm"
                      isDisabled={isWithdrawn}
                      onClick={() => setIsWithdrawOpen(true)}
                    />
                  </VStack>
                </VStack>
              )}
            </VStack>
          </Card>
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
        description="Your monitoring session will close as withdrawn. Please return your physical paper slip to Mailing Room staff."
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
                  <Text type="body" color="secondary">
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
