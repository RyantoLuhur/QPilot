import { useState, useRef, useEffect, useCallback } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Grid } from '@astryxdesign/core/Grid'
import { Card } from '@astryxdesign/core/Card'
import { Section } from '@astryxdesign/core/Section'
import { Banner } from '@astryxdesign/core/Banner'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Divider } from '@astryxdesign/core/Divider'
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea'
import { ConfirmDialog } from './SharedChrome.jsx'
import { apiRequest, broadcastQueueSync, subscribeQueueRealtime } from '../api/client.js'

const EVENT_BADGE = {
  called: { label: 'Called', color: 'blue' },
  completed: { label: 'Done', color: 'green' },
  skipped: { label: 'Skipped', color: 'orange' },
  skip: { label: 'Skipped', color: 'orange' },
  withdrawn: { label: 'Withdrawn', color: 'red' },
  reset: { label: 'Reset', color: 'red' },
  undo: { label: 'Undo', color: 'gray' },
}

function formatClockTime(isoOrDate) {
  const d = isoOrDate ? new Date(isoOrDate) : new Date()
  if (Number.isNaN(d.getTime())) return 'Just now'
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

function buildInitialEvents(startNumber) {
  return [
    {
      id: 'ev-init-1',
      type: 'called',
      time: formatClockTime(),
      action: `Called #${startNumber}`,
      detail: 'Main Counter · Ready at desk',
    },
  ]
}

function formatServerEventTitle(type, queueNumber) {
  const numPart = queueNumber != null ? ` #${queueNumber}` : ''
  switch (type) {
    case 'called':
    case 'call_next':
      return `Called${numPart}`
    case 'completed':
      return `Completed${numPart}`
    case 'skip':
    case 'skipped':
      return `Skipped${numPart}`
    case 'withdrawn':
      return `Withdrawn${numPart}`
    case 'reset':
      return `Reset${numPart}`
    default:
      return `${String(type || 'update').replace('_', ' ')}${numPart}`.trim()
  }
}

function parsePositiveInt(val) {
  const trimmed = val.trim()
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isInteger(parsed) || String(parsed) !== trimmed || parsed <= 0) {
    return null
  }
  return parsed
}

export function StaffView({
  isDemo = false,
  staffToken,
  calledNumber: controlledCalled,
  onCalledNumberChange,
  onSignOut,
}) {
  const isLiveApi = Boolean(staffToken && !staffToken.startsWith('stf_'))
  const [internalCalled, setInternalCalled] = useState(1)
  const calledNumber = controlledCalled ?? internalCalled
  const setCalledNumber = onCalledNumberChange ?? setInternalCalled

  const counterId = 'Main Counter'
  const [lastSynced, setLastSynced] = useState('Synced · live')
  const [undoSnapshot, setUndoSnapshot] = useState(null)
  const [actionNotice, setActionNotice] = useState(null)
  const [activeServing, setActiveServing] = useState(() =>
    [calledNumber].filter((n) => n > 0),
  )

  const [skipInput, setSkipInput] = useState('')
  const [skipError, setSkipError] = useState(null)

  const [withdrawnInput, setWithdrawnInput] = useState('')
  const [withdrawnError, setWithdrawnError] = useState(null)

  const [completedInput, setCompletedInput] = useState('')
  const [completedError, setCompletedError] = useState(null)
  const [showOtherComplete, setShowOtherComplete] = useState(false)

  const [events, setEvents] = useState(() => buildInitialEvents(calledNumber))
  const [withdrawnNumbers, setWithdrawnNumbers] = useState([])
  const [completedCount, setCompletedCount] = useState(0)
  const [skippedCount, setSkippedCount] = useState(0)
  const [confirmAction, setConfirmAction] = useState(null)
  const eventSeq = useRef(1)
  const inFlightRef = useRef(0)
  const actionChainRef = useRef(Promise.resolve())
  const pendingCallTargetRef = useRef(null)
  const callFlushTimerRef = useRef(null)

  const syncStaffState = useCallback(async () => {
    if (!isLiveApi || inFlightRef.current > 0) return
    try {
      const [qstate, evRes] = await Promise.all([
        apiRequest('/api/queue/state', { token: staffToken }),
        apiRequest('/api/queue/events?limit=10', { token: staffToken }),
      ])
      if (inFlightRef.current > 0) return
      if (qstate.called_number != null) {
        setCalledNumber(qstate.called_number)
      }
      if (Array.isArray(qstate.active_numbers)) {
        setActiveServing(qstate.active_numbers)
      }
      if (Array.isArray(evRes.events) && evRes.events.length > 0) {
        const sorted = [...evRes.events].sort((a, b) => {
          const ta = a.occurred_at ? new Date(a.occurred_at).getTime() : 0
          const tb = b.occurred_at ? new Date(b.occurred_at).getTime() : 0
          return tb - ta
        })
        setEvents(
          sorted.slice(0, 25).map((ev) => ({
            id: String(ev.id),
            type: ev.type || 'called',
            time: ev.occurred_at ? formatClockTime(ev.occurred_at) : 'Just now',
            action: formatServerEventTitle(ev.type, ev.queue_number),
            detail: counterId,
          })),
        )
      }
      setLastSynced('Synced just now')
    } catch {
      // Keep local state if backend unreachable
    }
  }, [isLiveApi, staffToken, setCalledNumber])

  useEffect(() => {
    if (!isLiveApi || isDemo) return undefined
    const initTimer = setTimeout(() => {
      syncStaffState()
    }, 0)
    const unsubscribeRealtime = subscribeQueueRealtime({
      token: staffToken,
      onUpdate: syncStaffState,
    })
    const timer = setInterval(() => {
      if (!document.hidden) syncStaffState()
    }, 10000)
    return () => {
      clearTimeout(initTimer)
      unsubscribeRealtime()
      clearInterval(timer)
      if (callFlushTimerRef.current) {
        clearTimeout(callFlushTimerRef.current)
      }
    }
  }, [isLiveApi, isDemo, staffToken, syncStaffState])

  const sendStaffAction = useCallback((action, number, { skipSync = false } = {}) => {
    if (!isLiveApi) return Promise.resolve({ ok: true, offline: true })
    inFlightRef.current += 1
    setLastSynced(`Saving (${inFlightRef.current})...`)
    const run = actionChainRef.current.then(async () => {
      try {
        eventSeq.current += 1
        const clientActionId = crypto.randomUUID ? crypto.randomUUID() : `act-${eventSeq.current}`
        const res = await apiRequest('/api/staff/action', {
          method: 'POST',
          token: staffToken,
          body: { action, number: number ?? null, client_action_id: clientActionId },
        })
        broadcastQueueSync({ action, number: res?.number ?? number ?? null })
        return { ok: true, data: res }
      } catch (err) {
        setActionNotice(err?.message || 'Action failed on server.')
        return { ok: false, error: err?.message }
      } finally {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1)
        if (!skipSync && inFlightRef.current === 0) {
          syncStaffState()
        }
      }
    })
    actionChainRef.current = run.catch(() => {})
    return run
  }, [isLiveApi, staffToken, syncStaffState])

  const pushEvent = useCallback((type, action, detail) => {
    eventSeq.current += 1
    setEvents((prev) => [
      { id: `ev-${eventSeq.current}`, type, time: formatClockTime(), action, detail },
      ...prev.slice(0, 24),
    ])
  }, [])

  const getNextCallableNumber = useCallback(
    (fromNum) => {
      let candidate = fromNum + 1
      const withdrawnSet = new Set(withdrawnNumbers)
      while (withdrawnSet.has(candidate)) {
        candidate += 1
      }
      return candidate
    },
    [withdrawnNumbers],
  )

  const handleCompleteAndCallNext = useCallback(async () => {
    const prevCalled = calledNumber
    const prevActive = activeServing
    const shouldCompleteCurrent = prevActive.includes(prevCalled)
    const optimisticNext = getNextCallableNumber(prevCalled)

    const nextActive = [
      ...prevActive.filter((n) => n !== prevCalled),
      optimisticNext,
    ]

    setUndoSnapshot({
      prevCalled,
      prevActive,
      newNumber: optimisticNext,
      wasCompleted: shouldCompleteCurrent,
    })
    setCalledNumber(optimisticNext)
    setActiveServing(nextActive)
    setLastSynced(isLiveApi ? 'Syncing...' : 'Saved locally')

    if (shouldCompleteCurrent) {
      setCompletedCount((c) => c + 1)
      setActionNotice(`Completed #${prevCalled} and called #${optimisticNext} at ${counterId}.`)
      pushEvent('completed', `Completed #${prevCalled} · Called #${optimisticNext}`, `${counterId} · Confirmed & called next`)
    } else {
      setActionNotice(`Called #${optimisticNext} at ${counterId}.`)
      pushEvent('called', `Called #${optimisticNext}`, `${counterId} · Called from desk`)
    }

    if (isLiveApi) {
      broadcastQueueSync({ action: 'call_next', number: optimisticNext })
      pendingCallTargetRef.current = optimisticNext
      if (callFlushTimerRef.current) {
        clearTimeout(callFlushTimerRef.current)
      }
      setLastSynced('Syncing latest...')
      callFlushTimerRef.current = setTimeout(async () => {
        const targetToSync = pendingCallTargetRef.current
        pendingCallTargetRef.current = null
        callFlushTimerRef.current = null
        if (targetToSync == null) return
        const res = await sendStaffAction('call_next', targetToSync, { skipSync: true })
        if (!res?.ok) {
          setActionNotice(res?.error || `Failed to sync #${targetToSync} to server.`)
          return
        }
        if (inFlightRef.current === 0 && pendingCallTargetRef.current == null) {
          setLastSynced('Synced just now')
        }
      }, 250)
    }
  }, [calledNumber, activeServing, isLiveApi, setCalledNumber, pushEvent, sendStaffAction, getNextCallableNumber])

  useEffect(() => {
    if (isDemo) return undefined
    const handleKeyDown = (e) => {
      if (e.code !== 'Space' || e.repeat || confirmAction) return
      const tag = e.target?.tagName?.toUpperCase()
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'A' ||
        e.target?.isContentEditable
      ) {
        return
      }
      e.preventDefault()
      handleCompleteAndCallNext()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isDemo, confirmAction, handleCompleteAndCallNext])

  const handleUndoCall = async () => {
    if (!undoSnapshot) return
    if (callFlushTimerRef.current) {
      clearTimeout(callFlushTimerRef.current)
      callFlushTimerRef.current = null
    }
    pendingCallTargetRef.current = null
    const { prevCalled, prevActive, newNumber, wasCompleted } = undoSnapshot
    setCalledNumber(prevCalled)
    setActiveServing(prevActive)
    if (wasCompleted) {
      setCompletedCount((c) => Math.max(0, c - 1))
    }
    setUndoSnapshot(null)
    setActionNotice(`Reverted call #${newNumber} back to #${prevCalled}.`)
    pushEvent('undo', `Reverted to #${prevCalled}`, `${counterId} · Undo call #${newNumber}`)

    if (isLiveApi) {
      const res = await sendStaffAction('reset', prevCalled, { skipSync: true })
      if (res?.ok && inFlightRef.current === 0) {
        setLastSynced('Synced just now')
      }
    }
  }

  const completeNumber = (num) => {
    sendStaffAction('completed', num)
    setCompletedError(null)
    setCompletedCount((c) => c + 1)
    setLastSynced(isLiveApi ? 'Synced just now' : 'Saved locally')
    setActiveServing((prev) => prev.filter((n) => n !== num))
    setActionNotice(`Marked #${num} as completed at ${counterId}.`)
    pushEvent('completed', `Completed #${num}`, `${counterId} · Confirmed`)
  }

  const handleCompletedSubmit = () => {
    const num = parsePositiveInt(completedInput)
    if (!num) {
      setCompletedError('Enter a valid positive queue number.')
      return
    }
    completeNumber(num)
    setCompletedInput('')
  }

  const handleRequestSkip = () => {
    const num = parsePositiveInt(skipInput)
    if (!num) {
      setSkipError('Enter a valid positive queue number.')
      return
    }
    setSkipError(null)
    setConfirmAction({ type: 'skip', number: num })
  }

  const handleRequestWithdrawn = () => {
    const num = parsePositiveInt(withdrawnInput)
    if (!num) {
      setWithdrawnError('Enter a valid positive queue number.')
      return
    }
    setWithdrawnError(null)
    setConfirmAction({ type: 'withdrawn', number: num })
  }

  const isCurrentActive = activeServing.includes(calledNumber)
  const earlierPending = activeServing.filter((n) => n !== calledNumber)
  const nextCallableNumber = getNextCallableNumber(calledNumber)
  const primaryLabel = isCurrentActive
    ? `Complete #${calledNumber} & Call Next (#${nextCallableNumber})`
    : `Call Next (#${nextCallableNumber})`

  const upcomingNumbers = []
  let probe = calledNumber + 1
  const withdrawnSet = new Set(withdrawnNumbers)
  while (upcomingNumbers.length < 5) {
    if (!withdrawnSet.has(probe)) {
      upcomingNumbers.push(probe)
    }
    probe += 1
  }

  return (
    <VStack gap={4} width="100%">
      {!isLiveApi && !isDemo && (
        <Banner
          status="warning"
          collapsible={false}
          title="Offline demo mode"
          description="Changes stay in this browser only and will not sync to students or other counters. Sign in again to reconnect to the live queue."
          endContent={
            onSignOut ? (
              <Button
                label="Sign in again"
                variant="secondary"
                size="sm"
                onClick={onSignOut}
              />
            ) : null
          }
        />
      )}

      <Section variant="surface" padding={3}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
          <Text type="body" weight="semibold">
            Mailing Room 109 · Main Counter
          </Text>

          <HStack gap={2} vAlign="center" wrap="wrap">
            {isLiveApi && (
              <Token label={lastSynced} color="green" size="sm" />
            )}
            <Button
              label="Sync now"
              variant="secondary"
              size="sm"
              onClick={() => {
                setLastSynced(isLiveApi ? 'Synced just now' : 'Saved locally')
                syncStaffState()
              }}
            />
          </HStack>
        </HStack>
      </Section>

      <Grid columns={isDemo ? 1 : { minWidth: 340, max: 2 }} gap={isDemo ? 4 : 6} align="start">
        <VStack gap={isDemo ? 4 : 6}>
          <Card padding={6}>
            <VStack gap={5}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={isDemo ? 2 : 1}>Queue Control</Heading>
                {undoSnapshot && (
                  <Button
                    label={`Undo #${undoSnapshot.newNumber}`}
                    variant="secondary"
                    size="sm"
                    onClick={handleUndoCall}
                  />
                )}
              </HStack>

              <VStack gap={2} aria-live="polite">
                <Text type="label" color="secondary">
                  Current called number
                </Text>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                  <Heading level={isDemo ? 3 : 2} type="display-1">
                    #{calledNumber}
                  </Heading>
                  <Button
                    label={`Skip #${calledNumber}`}
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmAction({ type: 'skip', number: calledNumber })}
                  />
                </HStack>
                <Text type="body" color="secondary">
                  {counterId} · Serving:{' '}
                  {activeServing.length > 0 ? activeServing.map((n) => `#${n}`).join(', ') : 'None'}
                </Text>
              </VStack>

              <VStack gap={2}>
                <Button
                  label={primaryLabel}
                  variant={isDemo ? 'secondary' : 'primary'}
                  size="lg"
                  onClick={handleCompleteAndCallNext}
                />
                {!isDemo && (
                  <Text type="supporting" color="secondary">
                    Shortcut: press Spacebar when not typing in a field.
                  </Text>
                )}
              </VStack>

              <Divider />

              <VStack gap={2}>
                <Text type="label" color="secondary">
                  Next in line
                </Text>
                <HStack gap={2} wrap="wrap" vAlign="center">
                  {upcomingNumbers.map((num, idx) => (
                    <Token
                      key={num}
                      label={idx === 0 ? `#${num} · Next up` : `#${num}`}
                      color={idx === 0 ? 'blue' : 'gray'}
                      size="md"
                    />
                  ))}
                </HStack>
              </VStack>

              <Divider />

              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                  <Text type="body" weight="semibold">
                    Earlier pending numbers
                  </Text>
                  <Button
                    label={showOtherComplete ? 'Hide manual entry' : 'Complete another number'}
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowOtherComplete((prev) => !prev)}
                  />
                </HStack>

                {earlierPending.length > 0 ? (
                  <VStack gap={2}>
                    {earlierPending.map((num) => {
                      const callsAfter = Math.max(0, calledNumber - num)
                      const readyToSkip = callsAfter >= 5
                      return (
                        <HStack key={num} hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Text type="body" weight="semibold">
                              #{num}
                            </Text>
                            <Token
                              label={
                                readyToSkip
                                  ? `${callsAfter} calls after · Ready to skip`
                                  : `${callsAfter} / 5 calls after`
                              }
                              color={readyToSkip ? 'orange' : 'gray'}
                              size="sm"
                            />
                          </HStack>
                          <HStack gap={2} vAlign="center">
                            <Button
                              label={`Complete #${num}`}
                              variant="secondary"
                              size="sm"
                              onClick={() => completeNumber(num)}
                            />
                            <Button
                              label={`Skip #${num}`}
                              variant="secondary"
                              size="sm"
                              onClick={() => setConfirmAction({ type: 'skip', number: num })}
                            />
                          </HStack>
                        </HStack>
                      )
                    })}
                  </VStack>
                ) : (
                  <Text type="supporting" color="secondary">
                    No earlier numbers waiting at the counter.
                  </Text>
                )}

                {showOtherComplete && (
                  <HStack gap={2} vAlign="end" wrap="wrap">
                    <TextInput
                      label="Complete a specific number"
                      value={completedInput}
                      onChange={(val) => {
                        setCompletedInput(val)
                        if (completedError) setCompletedError(null)
                      }}
                      placeholder="e.g. 24"
                      size="sm"
                      status={completedError ? { type: 'error', message: completedError } : undefined}
                      onEnter={handleCompletedSubmit}
                    />
                    <Button
                      label="Mark completed"
                      variant="secondary"
                      size="sm"
                      isDisabled={!completedInput.trim()}
                      onClick={handleCompletedSubmit}
                    />
                  </HStack>
                )}
              </VStack>

              {actionNotice && (
                <Text type="body" color="accent" aria-live="polite">
                  {actionNotice}
                </Text>
              )}

              {isDemo && (
                <Text type="supporting" color="secondary">
                  Actions affect only your private simulation.
                </Text>
              )}
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={4}>
              <VStack gap={1}>
                <Heading level={2}>Exception Controls</Heading>
                <Text type="body" color="secondary">
                  Mark a number skipped if the student has not arrived after 5 subsequent calls.
                </Text>
              </VStack>

              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  label="Skip another number"
                  value={skipInput}
                  onChange={(val) => {
                    setSkipInput(val)
                    if (skipError) setSkipError(null)
                  }}
                  placeholder="Enter ticket #"
                  size="sm"
                  status={skipError ? { type: 'error', message: skipError } : undefined}
                  onEnter={handleRequestSkip}
                />
                <Button
                  label="Skip number"
                  variant="secondary"
                  size="sm"
                  isDisabled={!skipInput.trim()}
                  onClick={handleRequestSkip}
                />
              </HStack>

              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  label="Withdrawn ticket number"
                  value={withdrawnInput}
                  onChange={(val) => {
                    setWithdrawnInput(val)
                    if (withdrawnError) setWithdrawnError(null)
                  }}
                  placeholder="Enter ticket #"
                  size="sm"
                  status={withdrawnError ? { type: 'error', message: withdrawnError } : undefined}
                  onEnter={handleRequestWithdrawn}
                />
                <Button
                  label="Mark withdrawn"
                  variant="secondary"
                  size="sm"
                  isDisabled={!withdrawnInput.trim()}
                  onClick={handleRequestWithdrawn}
                />
              </HStack>
              <Text type="supporting" color="secondary">
                Withdrawn numbers are skipped automatically when calling next and removed from downstream ETA.
              </Text>
              {withdrawnNumbers.length > 0 && (
                <HStack gap={2} wrap="wrap" vAlign="center">
                  <Text type="supporting" color="secondary">
                    Withdrawn this session:
                  </Text>
                  {withdrawnNumbers.map((num) => (
                    <Token key={num} label={`#${num}`} color="red" size="sm" />
                  ))}
                </HStack>
              )}

              {!isDemo && (
                <>
                  <Divider />
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                    <VStack gap={1}>
                      <Text type="body" weight="semibold">
                        Reset queue counter
                      </Text>
                      <Text type="supporting" color="secondary">
                        Returns the active counter to #1 for all displays.
                      </Text>
                    </VStack>
                    <Button
                      label="Reset to #1"
                      variant="destructive"
                      size="sm"
                      onClick={() => setConfirmAction({ type: 'reset', number: 1 })}
                    />
                  </HStack>
                </>
              )}
            </VStack>
          </Card>
        </VStack>

        <VStack gap={isDemo ? 4 : 6}>
          <Card padding={6}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Desk Summary</Heading>
                <Text type="supporting" color="secondary">
                  This session
                </Text>
              </HStack>
              <Grid columns={4} gap={3} align="stretch">
                <Section variant="surface" padding={3}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary">
                      Next up
                    </Text>
                    <Heading level={3}>#{nextCallableNumber}</Heading>
                  </VStack>
                </Section>
                <Section variant="surface" padding={3}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary">
                      At counter
                    </Text>
                    <Heading level={3}>{activeServing.length}</Heading>
                  </VStack>
                </Section>
                <Section variant="surface" padding={3}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary">
                      Completed
                    </Text>
                    <Heading level={3}>{completedCount}</Heading>
                  </VStack>
                </Section>
                <Section variant="surface" padding={3}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary">
                      Skipped
                    </Text>
                    <Heading level={3}>{skippedCount}</Heading>
                  </VStack>
                </Section>
              </Grid>
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Recent activity</Heading>
                <Text type="supporting" color="secondary">
                  Newest first · Scroll for history
                </Text>
              </HStack>
              <Divider />
              <ScrollableArea axis="block" label="Recent activity log" height={420}>
                <VStack gap={3} paddingInlineEnd={2}>
                  {events.map((ev, idx) => {
                    const badge = EVENT_BADGE[ev.type] || { label: 'Update', color: 'gray' }
                    return (
                      <VStack key={ev.id} gap={2}>
                        {idx > 0 && <Divider />}
                        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Token label={badge.label} color={badge.color} size="sm" />
                            <Text type="body" weight="semibold">
                              {ev.action}
                            </Text>
                          </HStack>
                          <Text type="supporting" color="secondary">
                            {ev.time}
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary">
                          {ev.detail}
                        </Text>
                      </VStack>
                    )
                  })}
                </VStack>
              </ScrollableArea>
            </VStack>
          </Card>
        </VStack>
      </Grid>

      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null)
        }}
        title={
          confirmAction?.type === 'reset'
            ? 'Reset queue counter to #1?'
            : confirmAction?.type === 'skip'
              ? `Skip number #${confirmAction?.number ?? ''}?`
              : `Mark number #${confirmAction?.number ?? ''} as withdrawn?`
        }
        description={
          confirmAction?.type === 'reset'
            ? 'This resets the active queue number to #1 for all connected staff and student screens.'
            : confirmAction?.type === 'skip'
              ? 'This marks the number as skipped in the queue event log.'
              : 'This removes the number from the ETA calculation of numbers behind it.'
        }
        actionLabel={
          confirmAction?.type === 'reset'
            ? 'Confirm reset'
            : confirmAction?.type === 'skip'
              ? 'Confirm skip'
              : 'Confirm withdrawn'
        }
        onAction={async () => {
          setLastSynced(isLiveApi ? 'Synced just now' : 'Saved locally')
          if (confirmAction?.type === 'reset') {
            if (callFlushTimerRef.current) {
              clearTimeout(callFlushTimerRef.current)
              callFlushTimerRef.current = null
            }
            pendingCallTargetRef.current = null
            const res = await sendStaffAction('reset', 1)
            if (!isLiveApi || res?.ok) {
              broadcastQueueSync({ action: 'reset', number: 1 })
              setCalledNumber(1)
              setActiveServing([1])
              setUndoSnapshot(null)
              setWithdrawnNumbers([])
              setCompletedCount(0)
              setSkippedCount(0)
              setSkipInput('')
              setActionNotice('Queue reset to #1.')
              pushEvent('reset', 'Reset to #1', `${counterId} · Queue counter reset`)
            }
          } else if (confirmAction?.type === 'skip') {
            sendStaffAction('skip', confirmAction.number)
            setActiveServing((prev) => prev.filter((n) => n !== confirmAction.number))
            setSkippedCount((c) => c + 1)
            setActionNotice(`Skipped #${confirmAction.number} at ${counterId}.`)
            pushEvent('skipped', `Skipped #${confirmAction.number}`, `${counterId} · Confirmed`)
            setSkipInput('')
          } else if (confirmAction?.type === 'withdrawn') {
            sendStaffAction('withdrawn', confirmAction.number)
            setActiveServing((prev) => prev.filter((n) => n !== confirmAction.number))
            setWithdrawnNumbers((prev) =>
              prev.includes(confirmAction.number) ? prev : [...prev, confirmAction.number].sort((a, b) => a - b),
            )
            setActionNotice(`Marked #${confirmAction.number} as withdrawn. Call Next will skip #${confirmAction.number}.`)
            pushEvent('withdrawn', `Withdrawn #${confirmAction.number}`, `${counterId} · Skipped automatically`)
            setWithdrawnInput('')
          }
          setConfirmAction(null)
        }}
      />
    </VStack>
  )
}
