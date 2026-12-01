import { useState, useRef, useEffect, useCallback } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Grid } from '@astryxdesign/core/Grid'
import { Card } from '@astryxdesign/core/Card'
import { Section } from '@astryxdesign/core/Section'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Divider } from '@astryxdesign/core/Divider'
import { List, ListItem } from '@astryxdesign/core/List'
import { SourceBadge, ConfirmDialog } from './SharedChrome.jsx'
import { apiRequest, broadcastQueueSync, subscribeQueueRealtime } from '../api/client.js'

const INITIAL_EVENTS = [
  { id: 'e1', time: '3:14 PM', action: 'Called #27', detail: 'Counter 1 · Called from desk' },
  { id: 'e2', time: '3:12 PM', action: 'Completed #24', detail: 'Counter 2 · Confirmed' },
  { id: 'e3', time: '3:09 PM', action: 'Called #26', detail: 'Counter 2 · Called from desk' },
  { id: 'e4', time: '3:05 PM', action: 'Skipped #23', detail: 'Counter 1 · No show after 5 subsequent calls' },
]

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
}) {
  const isLiveApi = Boolean(staffToken && !staffToken.startsWith('stf_'))
  const [internalCalled, setInternalCalled] = useState(1)
  const calledNumber = controlledCalled ?? internalCalled
  const setCalledNumber = onCalledNumberChange ?? setInternalCalled

  const counterId = 'Main Counter'
  const [lastSynced, setLastSynced] = useState('Synced · live')
  const [canUndoCall, setCanUndoCall] = useState(false)
  const [actionNotice, setActionNotice] = useState(null)
  const [activeServing, setActiveServing] = useState(() =>
    [calledNumber].filter((n) => n > 0),
  )

  const [skipInput, setSkipInput] = useState(String(calledNumber))
  const [skipError, setSkipError] = useState(null)

  const [withdrawnInput, setWithdrawnInput] = useState('')
  const [withdrawnError, setWithdrawnError] = useState(null)

  const [completedInput, setCompletedInput] = useState('')
  const [completedError, setCompletedError] = useState(null)
  const [showOtherComplete, setShowOtherComplete] = useState(false)
  const [showAllEvents, setShowAllEvents] = useState(false)

  const [events, setEvents] = useState(INITIAL_EVENTS)
  const [confirmAction, setConfirmAction] = useState(null)
  const eventSeq = useRef(1)
  const inFlightRef = useRef(0)
  const actionChainRef = useRef(Promise.resolve())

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
        setSkipInput(String(qstate.called_number))
      }
      if (Array.isArray(qstate.active_numbers)) {
        setActiveServing(qstate.active_numbers)
      }
      if (Array.isArray(evRes.events)) {
        setEvents(
          evRes.events.map((ev) => ({
            id: String(ev.id),
            time: ev.occurred_at ? new Date(ev.occurred_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'Just now',
            action: `${ev.type.replace('_', ' ')} #${ev.queue_number ?? ''}`.trim(),
            detail: `Source level ${ev.source_level}`,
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
    }
  }, [isLiveApi, isDemo, staffToken, syncStaffState])

  const sendStaffAction = (action, number, { skipSync = false } = {}) => {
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
  }

  const pushEvent = (action, detail) => {
    eventSeq.current += 1
    setEvents((prev) => [
      { id: `ev-${eventSeq.current}`, time: 'Just now', action, detail },
      ...prev.slice(0, 9),
    ])
  }

  const handleCallNext = async () => {
    const prevCalled = calledNumber
    const optimisticNext = prevCalled + 1
    setCalledNumber(optimisticNext)
    setSkipInput(String(optimisticNext))
    setSkipError(null)
    setCanUndoCall(true)
    setLastSynced('Syncing...')
    setActiveServing([optimisticNext])
    setActionNotice(`Called #${optimisticNext} at ${counterId}.`)
    pushEvent(`Called #${optimisticNext}`, `${counterId} · Called from desk`)

    if (isLiveApi) {
      broadcastQueueSync({ action: 'call_next', number: optimisticNext })
      const res = await sendStaffAction('call_next', null, { skipSync: true })
      if (!res?.ok) {
        setCalledNumber(prevCalled)
        setSkipInput(String(prevCalled))
        setActiveServing([prevCalled])
        return
      }
      if (res.data?.number != null && res.data.number !== optimisticNext && inFlightRef.current === 0) {
        setCalledNumber(res.data.number)
        setSkipInput(String(res.data.number))
        setActiveServing([res.data.number])
        setActionNotice(`Called #${res.data.number} at ${counterId}.`)
      }
      if (inFlightRef.current === 0) {
        setLastSynced('Synced just now')
      }
    }
  }

  const handleUndoCall = () => {
    if (!canUndoCall || calledNumber <= 1) return
    const prevNum = calledNumber - 1
    setActiveServing((prev) => prev.filter((n) => n !== calledNumber))
    setCalledNumber(prevNum)
    setSkipInput(String(prevNum))
    setCanUndoCall(false)
    setLastSynced('Synced just now')
    setActionNotice(`Reverted call back to #${prevNum}.`)
    pushEvent(`Reverted to #${prevNum}`, `${counterId} · Undo last call`)
  }

  const completeNumber = (num) => {
    sendStaffAction('completed', num)
    setCompletedError(null)
    setLastSynced('Synced just now')
    setActiveServing((prev) => prev.filter((n) => n !== num))
    setActionNotice(`Marked #${num} as completed at ${counterId}.`)
    pushEvent(`Completed #${num}`, `${counterId} · Confirmed`)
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

  return (
    <VStack gap={4} width="100%">
      <Section variant="surface" padding={3}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text type="label" weight="semibold">
              Mailing Room 109 · Main Counter
            </Text>
          </HStack>

          <HStack gap={2} vAlign="center" wrap="wrap">
            <Token
              label={isLiveApi ? lastSynced : 'Offline mock (re-login to sync)'}
              color={isLiveApi ? 'green' : 'orange'}
              size="sm"
            />
            <Button
              label="Sync now"
              variant="ghost"
              size="sm"
              onClick={() => {
                setLastSynced('Synced just now')
                syncStaffState()
              }}
            />
            {!isDemo && (
              <Button
                label="Reset (#1)"
                variant="ghost"
                size="sm"
                onClick={async () => {
                  const res = await sendStaffAction('reset', 1)
                  if (!isLiveApi || res?.ok) {
                    broadcastQueueSync({ action: 'reset', number: 1 })
                    setCalledNumber(1)
                    setSkipInput('1')
                    setActiveServing([1])
                    setActionNotice('Queue reset to #1.')
                  }
                }}
              />
            )}
          </HStack>
        </HStack>
      </Section>

      <Grid columns={isDemo ? 1 : { minWidth: 300, max: 2 }} gap={isDemo ? 4 : 6} align="start">
        <VStack gap={isDemo ? 4 : 6}>
          <Card padding={6}>
            <VStack gap={5}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={isDemo ? 2 : 1}>Queue Control</Heading>
                <HStack gap={2} wrap="wrap">
                  <SourceBadge level={isDemo ? 3 : 1} />
                  <Token label="12 active sessions" color="gray" size="sm" />
                </HStack>
              </HStack>

              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={4}>
                <VStack gap={1} aria-live="polite">
                  <Text type="supporting" color="secondary">
                    Current called number
                  </Text>
                  <Heading level={isDemo ? 3 : 2} type="display-2">
                    #{calledNumber}
                  </Heading>
                  <Text type="supporting" color="secondary">
                    {counterId} · Serving: {activeServing.length > 0 ? activeServing.map((n) => `#${n}`).join(', ') : 'None'}
                  </Text>
                </VStack>

                <HStack gap={2} wrap="wrap" vAlign="center">
                  <Button
                    label={`Call next (#${calledNumber + 1})`}
                    variant={isDemo ? 'secondary' : 'primary'}
                    size="lg"
                    onClick={handleCallNext}
                  />
                  {canUndoCall && (
                    <Button
                      label="Undo"
                      variant="ghost"
                      size="sm"
                      onClick={handleUndoCall}
                    />
                  )}
                </HStack>
              </HStack>

              <Divider />

              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                  <Text type="label" weight="semibold" color="secondary">
                    Confirm completed
                  </Text>
                  <Button
                    label={showOtherComplete ? 'Hide manual input' : 'Other number...'}
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowOtherComplete((prev) => !prev)}
                  />
                </HStack>

                {activeServing.length > 0 && (
                  <HStack gap={2} wrap="wrap">
                    {activeServing.map((num) => (
                      <Button
                        key={num}
                        label={`Complete #${num}`}
                        variant="secondary"
                        size="sm"
                        onClick={() => completeNumber(num)}
                      />
                    ))}
                  </HStack>
                )}

                {showOtherComplete && (
                  <HStack gap={2} vAlign="end" wrap="wrap">
                    <TextInput
                      label="Other number"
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
                      label="Complete"
                      variant="secondary"
                      size="sm"
                      isDisabled={!completedInput.trim()}
                      onClick={handleCompletedSubmit}
                    />
                  </HStack>
                )}
              </VStack>

              {actionNotice && (
                <Text type="supporting" color="accent" aria-live="polite">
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

          <Section variant="surface" padding={5}>
            <VStack gap={4}>
              <VStack gap={1}>
                <Text type="label" weight="semibold" color="secondary">
                  Exception Controls
                </Text>
                <Text type="supporting" color="secondary">
                  Mark a number skipped if the student has not arrived after 5 subsequent calls.
                </Text>
              </VStack>

              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  label="Skip number"
                  value={skipInput}
                  onChange={(val) => {
                    setSkipInput(val)
                    if (skipError) setSkipError(null)
                  }}
                  placeholder="e.g. 27"
                  size="sm"
                  status={skipError ? { type: 'error', message: skipError } : undefined}
                  onEnter={handleRequestSkip}
                />
                <Button
                  label="Skip"
                  variant="secondary"
                  size="sm"
                  isDisabled={!skipInput.trim()}
                  onClick={handleRequestSkip}
                />
              </HStack>

              <Divider />

              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  label="Mark withdrawn"
                  value={withdrawnInput}
                  onChange={(val) => {
                    setWithdrawnInput(val)
                    if (withdrawnError) setWithdrawnError(null)
                  }}
                  placeholder="e.g. 31"
                  size="sm"
                  status={withdrawnError ? { type: 'error', message: withdrawnError } : undefined}
                  onEnter={handleRequestWithdrawn}
                />
                <Button
                  label="Withdrawn"
                  variant="secondary"
                  size="sm"
                  isDisabled={!withdrawnInput.trim()}
                  onClick={handleRequestWithdrawn}
                />
              </HStack>
            </VStack>
          </Section>
        </VStack>

        <Card padding={5}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Heading level={2}>Recent activity</Heading>
              <HStack gap={2} vAlign="center">
                <Token label={`${events.length} logged`} color="gray" size="sm" />
                {events.length > 5 && (
                  <Button
                    label={showAllEvents ? 'Show less' : `Show all (${events.length})`}
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAllEvents((prev) => !prev)}
                  />
                )}
              </HStack>
            </HStack>
            <Divider />
            <List hasDividers density="compact">
              {(showAllEvents ? events : events.slice(0, 5)).map((ev) => (
                <ListItem
                  key={ev.id}
                  itemKey={ev.id}
                  label={<Text type="body">{ev.action}</Text>}
                  description={
                    <Text type="supporting" color="secondary">
                      {ev.detail}
                    </Text>
                  }
                  endContent={
                    <Text type="supporting" color="secondary">
                      {ev.time}
                    </Text>
                  }
                />
              ))}
            </List>
          </VStack>
        </Card>
      </Grid>

      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null)
        }}
        title={
          confirmAction?.type === 'skip'
            ? `Skip number #${confirmAction?.number ?? ''}?`
            : `Mark number #${confirmAction?.number ?? ''} as withdrawn?`
        }
        description={
          confirmAction?.type === 'skip'
            ? 'This marks the number as skipped in the queue event log.'
            : 'This removes the number from the ETA calculation of numbers behind it.'
        }
        actionLabel={confirmAction?.type === 'skip' ? 'Confirm skip' : 'Confirm withdrawn'}
        onAction={() => {
          setLastSynced('Synced just now')
          if (confirmAction?.type === 'skip') {
            sendStaffAction('skip', confirmAction.number)
            setActiveServing((prev) => prev.filter((n) => n !== confirmAction.number))
            setActionNotice(`Skipped #${confirmAction.number} at ${counterId}.`)
            pushEvent(`Skipped #${confirmAction.number}`, `${counterId} · Confirmed`)
          } else if (confirmAction?.type === 'withdrawn') {
            sendStaffAction('withdrawn', confirmAction.number)
            setActiveServing((prev) => prev.filter((n) => n !== confirmAction.number))
            setActionNotice(`Marked #${confirmAction.number} as withdrawn.`)
            pushEvent(`Withdrawn #${confirmAction.number}`, `${counterId} · Removed from downstream ETA`)
            setWithdrawnInput('')
          }
          setConfirmAction(null)
        }}
      />
    </VStack>
  )
}
