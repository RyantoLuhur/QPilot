import { useEffect, useRef, useState } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea'
import {
  ChatMessageList,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageMetadata,
  ChatToolCalls,
  ChatComposer,
} from '@astryxdesign/core/Chat'
import {
  buildReturnPlanFromParts,
  extractTimeMinutes,
  extractWalkContext,
  formatClockMinutes,
  getNowTotalMins,
} from './returnPlanUtils.js'

const QUICK_PROMPTS = [
  'Class at Block C until 3:30',
  'Lunch at D6, free in 15 min',
  'What if I take 10 min?',
  'How many ahead?',
]

export function ReturnPlanChat({
  isDemo = false,
  currentCalled,
  registeredNumber,
  numbersAhead,
  parsedPlan,
  studentToken,
  studentSessionId,
  onPlanResolved,
  onAcceptEarlyLeave,
  onDeclineEarlyLeave,
  onRequestWithdraw,
}) {
  const [messages, setMessages] = useState(() => {
    if (isDemo && parsedPlan) {
      return [
        {
          id: 'm-init',
          sender: 'assistant',
          time: 'Just now',
          text: `Tracking Ticket #${registeredNumber} (${numbersAhead} ahead of #${currentCalled}). Your current leave-by time is ${parsedPlan.leaveByText}. Tell me if your schedule changes.`,
        },
      ]
    }
    return [
      {
        id: 'm-init',
        sender: 'assistant',
        time: 'Just now',
        text: `Tracking Ticket #${registeredNumber || '42'} (${numbersAhead} ahead of #${currentCalled}). Tell me where you are or when you are free, and I will calculate when to head back.`,
      },
    ]
  })

  const [draft, setDraft] = useState('')
  const [pendingAvailability, setPendingAvailability] = useState(null)
  const [dismissedAdvisoryIds, setDismissedAdvisoryIds] = useState(() => new Set())
  const [savedMessageIds, setSavedMessageIds] = useState(() => new Set())
  const scrollRef = useRef(null)
  const msgSeqRef = useRef(1)

  useEffect(() => {
    const el = scrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages])

  const appendMessage = (prefix, msg) => {
    msgSeqRef.current += 1
    const id = `${prefix}-${msgSeqRef.current}`
    setMessages((prev) => [...prev, { ...msg, id }])
  }

  const handleSaveCandidatePlan = (msgId, planCandidate, rawText) => {
    onPlanResolved(planCandidate, rawText)
    setSavedMessageIds((prev) => new Set(prev).add(msgId))
  }

  const handleSendMessage = (rawText) => {
    const text = rawText.trim()
    if (!text) return

    const nowLabel = 'Just now'
    appendMessage('u', {
      sender: 'user',
      time: nowLabel,
      text,
    })
    setDraft('')

    // 0. Greetings, thanks, and help
    if (/^(?:hi|hello|hey|yo|good\s*(?:morning|afternoon|evening)|halo|hai)[!?. ]*$/i.test(text)) {
      const statusPart = parsedPlan
        ? `Your current leave-by time is ${parsedPlan.leaveByText} (safe arrival ${parsedPlan.safeArrivalText}).`
        : 'Tell me where you are or when you are free, and I will calculate when to head back.'
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        text: `Hi! I am watching Ticket #${registeredNumber} (counter at #${currentCalled}, ${numbersAhead} ahead). ${statusPart}`,
      })
      return
    }

    if (/^(?:thanks?|thank you|ty|ok|okay|cool|got it|nice)[!?. ]*$/i.test(text)) {
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        text: `Anytime! I will keep monitoring Ticket #${registeredNumber} and alert you if the queue pace shifts.`,
      })
      return
    }

    if (/\b(?:help|what can you do|how does this work)\b/i.test(text)) {
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        text: 'Tell me your class end time or campus block (e.g. "Lunch at D6 until 3:20"), ask "What if I take 10 min?", check queue status, or withdraw if you cannot collect today.',
      })
      return
    }

    // 1. Conflict negotiation reply
    if (parsedPlan?.conflictState === 'negotiating') {
      if (/^(?:yes|yeah|ok|okay|sure|can|i can|leave early)/i.test(text)) {
        onAcceptEarlyLeave()
        appendMessage('a', {
          sender: 'assistant',
          time: nowLabel,
          toolCalls: [
            { name: 'compute_return_plan', status: 'complete', target: `adjusted ${parsedPlan.leaveByText}` },
          ],
          text:
            parsedPlan.earlyMinutes > 0 && parsedPlan.earlyMinutes <= 180
              ? `Saved. Your departure is adjusted ${parsedPlan.earlyMinutes} min earlier to ${parsedPlan.leaveByText} so you arrive before ${parsedPlan.safeArrivalText}.`
              : `Saved. Your departure is adjusted to ${parsedPlan.leaveByText} so you arrive before ${parsedPlan.safeArrivalText}.`,
        })
        return
      }
      if (/^(?:no|nope|cannot|can't|cant|impossible)/i.test(text)) {
        onDeclineEarlyLeave()
        appendMessage('a', {
          sender: 'assistant',
          time: nowLabel,
          text: `Understood. Arriving around ${parsedPlan.estimatedArrivalText} is past your safe deadline (${parsedPlan.safeArrivalText}). Check with Mailing Room staff or withdraw below.`,
          actionType: 'advisory',
          advisorySnapshot: parsedPlan,
        })
        return
      }
    }

    const isLiveSession = Boolean(studentToken && studentSessionId && !studentToken.startsWith('stu_'))
    if (isLiveSession) {
      msgSeqRef.current += 1
      const pendingId = `a-${msgSeqRef.current}`
      setMessages((prev) => [
        ...prev,
        { id: pendingId, sender: 'assistant', time: nowLabel, text: 'Thinking...' },
      ])
      import('../api/client.js').then(({ apiRequest }) => {
        apiRequest(`/api/sessions/${studentSessionId}/message`, {
          method: 'POST',
          token: studentToken,
          body: { text },
        })
          .then((res) => {
            const replyText = res?.reply || 'Got it.'
            let nextPlanObj = null
            if (res?.intent === 'plan_update' && res?.plan) {
              const ev = res.evaluation || {}
              const availIso = res.plan.available_from
              const availDate = availIso ? new Date(availIso) : null
              const availMins = availDate && !Number.isNaN(availDate.getTime())
                ? availDate.getHours() * 60 + availDate.getMinutes()
                : getNowTotalMins()
              const walkMins = Number.isFinite(res.plan.travel_minutes) ? res.plan.travel_minutes : 10
              const fmtBackendIso = (iso, fallback) => {
                if (!iso) return fallback
                const d = new Date(iso)
                if (Number.isNaN(d.getTime())) return fallback
                return formatClockMinutes(d.getHours() * 60 + d.getMinutes())
              }
              nextPlanObj = buildReturnPlanFromParts({
                availableTotalMins: availMins,
                availableText: availDate && !Number.isNaN(availDate.getTime())
                  ? formatClockMinutes(availMins)
                  : 'Now',
                walkMinutes: walkMins,
                locationLabel: res.plan.location_label || null,
              })
              if (ev.leave_by_time) {
                nextPlanObj.leaveByText = fmtBackendIso(ev.leave_by_time, nextPlanObj.leaveByText)
              }
              if (ev.safe_arrival_deadline) {
                nextPlanObj.safeArrivalText = fmtBackendIso(ev.safe_arrival_deadline, nextPlanObj.safeArrivalText)
              }
              if (typeof ev.needed_shift_minutes === 'number') {
                nextPlanObj.earlyMinutes = ev.needed_shift_minutes
              }
              if (ev.conflict_state === 'negotiating') {
                nextPlanObj.hasConflict = true
                nextPlanObj.conflictState = 'negotiating'
              } else if (ev.conflict_state === 'none') {
                nextPlanObj.hasConflict = false
                nextPlanObj.conflictState = 'none'
              }
              onPlanResolved(nextPlanObj, text)
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === pendingId
                  ? {
                      ...m,
                      time: 'Just now',
                      text: replyText,
                      toolCalls: nextPlanObj
                        ? [
                            { name: 'ai_agent', status: 'complete', target: res?.mode || 'Agent' },
                            { name: 'compute_return_plan', status: 'complete', target: `leave ${nextPlanObj.leaveByText}` },
                          ]
                        : [{ name: 'ai_agent', status: 'complete', target: res?.mode || 'Agent' }],
                      actionType: nextPlanObj?.hasConflict ? 'negotiate' : res?.intent === 'withdraw' ? 'withdraw' : undefined,
                      conflictSnapshot: nextPlanObj?.hasConflict ? nextPlanObj : undefined,
                      planSaved: Boolean(nextPlanObj && !nextPlanObj.hasConflict),
                    }
                  : m,
              ),
            )
          })
          .catch(() => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === pendingId
                  ? {
                      ...m,
                      text: 'Could not reach the AI assistant right now. Try again or enter a quick time like "Free at 3:20, 10 min walk".',
                    }
                  : m,
              ),
            )
          })
      })
      return
    }

    // Offline / Demo local rules fallback below
    // 2. Withdraw intent
    if (/\b(?:withdraw|cancel|can't make it|cannot collect|give up|return number)\b/i.test(text)) {
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [{ name: 'get_queue_state', status: 'complete', target: `#${currentCalled} called` }],
        text: `If you cannot collect today, Mailing Room rule QR-09 requires returning your physical paper slip #${registeredNumber} to staff.`,
        actionType: 'withdraw',
      })
      return
    }

    // 3. What-if / conversational question (including messages that mention a return time)
    if (/\b(?:what if|if i|can i|could i|would i|would i make it|grab|stop by|detour|extra|apakah|sempat|sempet|bisa|gimana)\b|\?/i.test(text)) {
      const timeMatches = [...text.matchAll(/\b(\d{1,2})[:.](\d{2})(?:\s*(am|pm))?\b/gi)]
      const lastTimeMatch = timeMatches.length > 0 ? timeMatches[timeMatches.length - 1] : null
      let targetMins = null
      if (lastTimeMatch) {
        let h = Number.parseInt(lastTimeMatch[1], 10)
        const m = Number.parseInt(lastTimeMatch[2], 10)
        const per = lastTimeMatch[3]?.toLowerCase()
        if (per === 'pm' && h < 12) h += 12
        else if (per === 'am' && h === 12) h = 0
        else if (!per && h >= 1 && h <= 6) h += 12
        targetMins = h * 60 + m
      }
      const detourMatch = text.match(/(\d{1,2})\s*(?:min|mins|minute|minutes|menit)/i)
      const extraMins = detourMatch ? Number.parseInt(detourMatch[1], 10) : 10
      const baseWalk = extractWalkContext(text)?.walkMinutes ?? parsedPlan?.walkMinutes ?? 10
      const nowMins = getNowTotalMins()
      const availMins = targetMins ?? (nowMins + extraMins)
      const whatIfPlan = buildReturnPlanFromParts({
        availableTotalMins: availMins,
        availableText: formatClockMinutes(availMins),
        walkMinutes: baseWalk,
        locationLabel: extractWalkContext(text)?.locationLabel ?? parsedPlan?.locationLabel,
      })

      const verdict = whatIfPlan.hasConflict
        ? `Returning at ${whatIfPlan.availableText} puts your arrival around ${whatIfPlan.estimatedArrivalText}, past your safe deadline (${whatIfPlan.safeArrivalText}). Head back by ${whatIfPlan.leaveByText} instead.`
        : `Yes, returning by ${whatIfPlan.availableText} works. Leave for Mailing Room 109 by ${whatIfPlan.leaveByText} to arrive safely before ${whatIfPlan.safeArrivalText}.`

      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [{ name: 'compute_return_plan', status: 'complete', target: targetMins ? `return ${whatIfPlan.availableText}` : `what-if +${extraMins}m` }],
        text: verdict,
        candidatePlan: whatIfPlan,
        candidateRawText: text,
      })
      return
    }

    // 4. General queue status question
    if (/\b(?:how many|ahead|status|eta|when|why|safe|current|called)\b/i.test(text) && !extractTimeMinutes(text)) {
      const planNote = parsedPlan
        ? ` Your leave-by time is ${parsedPlan.leaveByText} (safe arrival before ${parsedPlan.safeArrivalText}).`
        : ' Share where you are or when you are free so I can compute your leave-by time.'
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [
          { name: 'get_queue_state', status: 'complete', target: `#${currentCalled} called` },
        ],
        text: `Counter is at #${currentCalled}, so ${numbersAhead} numbers are ahead of #${registeredNumber}.${planNote}`,
      })
      return
    }

    // 5. Contextual Return Plan parsing
    const parsedTime = extractTimeMinutes(text)
    const parsedWalk = extractWalkContext(text)

    if (parsedTime && !parsedWalk && !parsedPlan?.walkMinutes) {
      setPendingAvailability(parsedTime)
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [{ name: 'parse_constraints', status: 'complete', target: `free ${parsedTime.label}` }],
        text: `Got it, you are free from ${parsedTime.label}. Where are you walking from (e.g. Block C, D6, Library), or how many minutes is the walk?`,
      })
      return
    }

    if (!parsedTime && parsedWalk && pendingAvailability) {
      const nextPlan = buildReturnPlanFromParts({
        availableTotalMins: pendingAvailability.mins,
        availableText: pendingAvailability.label,
        walkMinutes: parsedWalk.walkMinutes,
        locationLabel: parsedWalk.locationLabel,
      })
      setPendingAvailability(null)
      onPlanResolved(nextPlan, text)

      const locText = parsedWalk.locationLabel ? ` from ${parsedWalk.locationLabel}` : ''
      const reply = nextPlan.hasConflict
        ? `With a ${nextPlan.walkMinutes}-min walk${locText}, freeing up at ${nextPlan.availableText} puts arrival around ${nextPlan.estimatedArrivalText}, past safe arrival (${nextPlan.safeArrivalText}). Can you leave ${nextPlan.earlyMinutes} min early at ${nextPlan.leaveByText}?`
        : `Plan saved${locText} (${nextPlan.walkMinutes} min walk). Leave by ${nextPlan.leaveByText} to arrive safely before ${nextPlan.safeArrivalText}.`

      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [
          { name: 'parse_constraints', status: 'complete', target: `${parsedWalk.walkMinutes}m walk` },
          { name: 'compute_return_plan', status: 'complete', target: `leave ${nextPlan.leaveByText}` },
        ],
        text: reply,
        actionType: nextPlan.hasConflict ? 'negotiate' : undefined,
        conflictSnapshot: nextPlan.hasConflict ? nextPlan : undefined,
        planSaved: !nextPlan.hasConflict,
      })
      return
    }

    if (parsedTime || parsedWalk) {
      const finalTime = parsedTime ?? {
        mins: parsedPlan?.availableTotalMins ?? getNowTotalMins(),
        label: parsedPlan?.availableText ?? 'Now',
      }
      const finalWalk = parsedWalk?.walkMinutes ?? parsedPlan?.walkMinutes ?? 10
      const finalLoc = parsedWalk?.locationLabel ?? parsedPlan?.locationLabel ?? null

      const nextPlan = buildReturnPlanFromParts({
        availableTotalMins: finalTime.mins,
        availableText: finalTime.label,
        walkMinutes: finalWalk,
        locationLabel: finalLoc,
      })
      setPendingAvailability(null)
      onPlanResolved(nextPlan, text)

      const locPhrase = finalLoc ? ` from ${finalLoc}` : ''
      const reply = nextPlan.hasConflict
        ? `Free at ${nextPlan.availableText}${locPhrase} (${nextPlan.walkMinutes} min walk) puts arrival around ${nextPlan.estimatedArrivalText}. Safe arrival is ${nextPlan.safeArrivalText}. Can you leave ${nextPlan.earlyMinutes} min early at ${nextPlan.leaveByText}?`
        : `Plan saved${locPhrase}. With a ${nextPlan.walkMinutes}-min walk and 5-min buffer, leave by ${nextPlan.leaveByText} to arrive before ${nextPlan.safeArrivalText}.`

      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [
          { name: 'parse_constraints', status: 'complete', target: `${finalTime.label}, ${finalWalk}m` },
          { name: 'compute_return_plan', status: 'complete', target: `leave ${nextPlan.leaveByText}` },
        ],
        text: reply,
        actionType: nextPlan.hasConflict ? 'negotiate' : undefined,
        conflictSnapshot: nextPlan.hasConflict ? nextPlan : undefined,
        planSaved: !nextPlan.hasConflict,
      })
      return
    }

    appendMessage('a', {
      sender: 'assistant',
      time: nowLabel,
      text: 'Tell me your schedule or location, e.g. "Lunch at D6 until 3:20" or "What if I take 10 min?".',
    })
  }

  return (
    <VStack gap={3} width="100%" minWidth={0}>
      <ScrollableArea ref={scrollRef} label="Return Plan Assistant conversation" width="100%" height={320} padding={1}>
        <ChatMessageList density="compact" align="top">
          {messages.map((msg) => (
            <ChatMessage key={msg.id} sender={msg.sender}>
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <ChatToolCalls calls={msg.toolCalls} />
              )}
              <ChatMessageBubble
                metadata={<ChatMessageMetadata timestamp={msg.time} />}
              >
                {msg.text}
              </ChatMessageBubble>
              {msg.planSaved && (
                <HStack gap={2}>
                  <Token label="Saved to My Return Plan" color="green" size="sm" />
                </HStack>
              )}
              {msg.candidatePlan && !savedMessageIds.has(msg.id) && (
                <HStack gap={2}>
                  <Button
                    label="Save this plan"
                    variant="primary"
                    size="sm"
                    onClick={() => handleSaveCandidatePlan(msg.id, msg.candidatePlan, msg.candidateRawText)}
                  />
                </HStack>
              )}
              {msg.candidatePlan && savedMessageIds.has(msg.id) && (
                <HStack gap={2}>
                  <Token label="Saved to My Return Plan" color="green" size="sm" />
                </HStack>
              )}
              {msg.actionType === 'negotiate' && parsedPlan?.conflictState === 'negotiating' && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title="Schedule conflict detected"
                  description={`Safe arrival is ${msg.conflictSnapshot?.safeArrivalText ?? parsedPlan.safeArrivalText}. Can you leave ${msg.conflictSnapshot?.earlyMinutes ?? parsedPlan.earlyMinutes} min early at ${msg.conflictSnapshot?.leaveByText ?? parsedPlan.leaveByText}?`}
                  endContent={
                    <HStack gap={2} wrap="wrap">
                      <Button
                        label={`Yes, leave at ${msg.conflictSnapshot?.leaveByText ?? parsedPlan.leaveByText}`}
                        variant="primary"
                        size="sm"
                        onClick={() => handleSendMessage('yes')}
                      />
                      <Button
                        label="No, I cannot"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSendMessage('no')}
                      />
                    </HStack>
                  }
                />
              )}
              {msg.actionType === 'advisory' &&
                parsedPlan?.conflictState === 'advisory' &&
                !dismissedAdvisoryIds.has(msg.id) && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title="Likely to miss turn"
                  description={`Arriving at ${msg.advisorySnapshot?.estimatedArrivalText ?? parsedPlan.estimatedArrivalText} is past safe arrival (${msg.advisorySnapshot?.safeArrivalText ?? parsedPlan.safeArrivalText}).`}
                  endContent={
                    <HStack gap={2} wrap="wrap">
                      <Button
                        label="Withdraw my number"
                        variant="destructive"
                        size="sm"
                        onClick={onRequestWithdraw}
                      />
                      <Button
                        label="Keep ticket"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setDismissedAdvisoryIds((prev) => new Set(prev).add(msg.id))
                          appendMessage('a', {
                            sender: 'assistant',
                            time: 'Just now',
                            text: `Okay, keeping Ticket #${registeredNumber} active.`,
                          })
                        }}
                      />
                    </HStack>
                  }
                />
              )}
              {msg.actionType === 'withdraw' && (
                <HStack gap={2}>
                  <Button
                    label="Open withdraw guide"
                    variant="destructive"
                    size="sm"
                    onClick={onRequestWithdraw}
                  />
                </HStack>
              )}
            </ChatMessage>
          ))}
        </ChatMessageList>
      </ScrollableArea>

      <HStack gap={2} wrap="wrap" width="100%">
        {QUICK_PROMPTS.map((prompt) => (
          <Button
            key={prompt}
            label={prompt}
            variant="secondary"
            size="sm"
            onClick={() => handleSendMessage(prompt)}
          />
        ))}
      </HStack>

      <ChatComposer
        value={draft}
        onChange={setDraft}
        onSubmit={handleSendMessage}
        placeholder="e.g. Lunch at D6 until 3:20, or What if I take 10 min?"
        density="balanced"
        elevation="low"
      />

      <Text type="supporting" color="secondary">
        Do not enter personal details (name, student ID, or parcel info).
      </Text>
    </VStack>
  )
}
