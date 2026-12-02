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
  'Having lunch at D6, free in 15 min',
  'What if I stop by Library for 10 min?',
  'How many numbers ahead?',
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
          time: '3:06 PM',
          text: `Hi, I am tracking Ticket #${registeredNumber} (${numbersAhead} numbers ahead). Your current plan gives you until ${parsedPlan.leaveByText} to leave for Mailing Room 109. Tell me where you are, when you are free, or ask a "what if" question.`,
        },
      ]
    }
    return [
      {
        id: 'm-init',
        sender: 'assistant',
        time: 'Just now',
        text: `Hi, I am tracking Ticket #${registeredNumber || '42'}. Tell me what you are doing (for example, "Having lunch at D6 until 3:20" or "Class at Block C, 10 min walk"), and I will figure out when you need to head back.`,
      },
    ]
  })

  const [draft, setDraft] = useState('')
  const [pendingAvailability, setPendingAvailability] = useState(null)
  const [dismissedAdvisoryIds, setDismissedAdvisoryIds] = useState(() => new Set())
  const scrollRef = useRef(null)
  const msgSeqRef = useRef(1)
  const liveRequestPendingRef = useRef(false)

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

  const handleSendMessage = (rawText) => {
    const text = rawText.trim()
    if (!text) return
    if (studentToken && studentSessionId && !studentToken.startsWith('stu_') && liveRequestPendingRef.current) return

    const nowLabel = 'Just now'
    appendMessage('u', {
      sender: 'user',
      time: nowLabel,
      text,
    })
    setDraft('')

    // A live student session is server-authoritative: parse, save, calculate,
    // and answer in one request. Browser-only parsing remains for the demo.
    if (studentToken && studentSessionId && !studentToken.startsWith('stu_')) {
      liveRequestPendingRef.current = true
      const clientTraceId = globalThis.crypto?.randomUUID?.() || `chat-${Date.now()}`
      console.info('[QueuePilot chat] stage=user_message_submitted', {
        clientTraceId,
        chars: text.length,
      })
      console.info('[QueuePilot chat] stage=api_request_started', {
        clientTraceId,
        endpoint: '/api/sessions/{session_id}/message',
      })
      import('../api/client.js').then(({ apiRequest }) =>
        apiRequest(`/api/sessions/${studentSessionId}/message`, {
          method: 'POST',
          token: studentToken,
          body: { text },
        }),
      )
        .then(async (res) => {
          const requestId = res?.debug?.request_id
          const logDetails = {
            clientTraceId,
            requestId,
            intent: res?.intent,
            mode: res?.mode,
            llmStatus: res?.debug?.llm_status,
            llmCalls: res?.debug?.llm_calls,
            replyChars: res?.reply?.length ?? 0,
          }
          if (res?.mode === 'Rules fallback' || (res?.debug?.llm_status && !['ok', 'not_needed'].includes(res.debug.llm_status))) {
            console.warn('[QueuePilot chat] stage=llm_fallback_or_error', logDetails)
          } else {
            console.info('[QueuePilot chat] stage=llm_response_ready', logDetails)
          }
          if (res?.intent === 'plan_update' || res?.intent === 'withdraw') {
            await onPlanResolved?.(null, null)
          }
          appendMessage('a', {
            sender: 'assistant',
            time: 'Just now',
            text: res?.reply || 'I could not process that message. Please try again.',
            toolCalls: res?.intent === 'plan_update'
              ? [
                  { name: 'parse_constraints', status: 'complete', target: 'student message' },
                  { name: 'compute_return_plan', status: 'complete', target: 'server saved plan' },
                ]
              : undefined,
          })
        })
        .catch((err) => {
          console.error('[QueuePilot chat] stage=api_request_failed', {
            clientTraceId,
            requestId: err?.requestId,
            status: err?.status ?? null,
            code: err?.code || err?.name || 'unknown_error',
          })
          appendMessage('a', {
            sender: 'assistant',
            time: nowLabel,
            text: err?.message || 'I could not reach the queue server. Your plan was not changed; please try again.',
          })
        })
        .finally(() => {
          liveRequestPendingRef.current = false
        })
      return
    }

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
        text: 'You can tell me your schedule or campus block (for example "Lunch at D6 until 3:20"), ask "what if" questions ("What if I stop by Library for 10 min?"), check queue status, or withdraw if you cannot collect today.',
      })
      return
    }

    // 1. Handle conflict negotiation reply if currently negotiating
    if (parsedPlan?.conflictState === 'negotiating') {
      if (/^(?:yes|yeah|ok|okay|sure|can|i can|leave early)/i.test(text)) {
        onAcceptEarlyLeave()
        appendMessage('a', {
          sender: 'assistant',
          time: nowLabel,
          toolCalls: [
            { name: 'compute_return_plan', status: 'complete', target: `adjusted ${parsedPlan.leaveByText}` },
          ],
          text: `Updated. I shifted your departure ${parsedPlan.earlyMinutes} min earlier to ${parsedPlan.leaveByText} so you arrive before ${parsedPlan.safeArrivalText}.`,
        })
        return
      }
      if (/^(?:no|nope|cannot|can't|cant|impossible)/i.test(text)) {
        onDeclineEarlyLeave()
        appendMessage('a', {
          sender: 'assistant',
          time: nowLabel,
          text: `Understood. Arriving around ${parsedPlan.estimatedArrivalText} is past your safe deadline (${parsedPlan.safeArrivalText}). Check with Mailing Room staff or withdraw below to return your physical slip.`,
          actionType: 'advisory',
          advisorySnapshot: parsedPlan,
        })
        return
      }
    }

    // 2. Withdraw intent
    if (/\b(?:withdraw|cancel|can't make it|cannot collect|give up|return number)\b/i.test(text)) {
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [{ name: 'get_queue_state', status: 'complete', target: `#${currentCalled} called` }],
        text: `If you cannot collect today, Mailing Room rule QR-09 requires returning physical slip #${registeredNumber} to staff. I can close your monitoring session whenever you are ready.`,
        actionType: 'withdraw',
      })
      return
    }

    // 3. What-if question
    if (/\b(?:what if|if i|can i|would i make it|grab|stop by|detour|extra)\b/i.test(text)) {
      const detourMatch = text.match(/(\d{1,2})\s*(?:min|mins|minute|minutes)/i)
      const extraMins = detourMatch ? Number.parseInt(detourMatch[1], 10) : 10
      const baseWalk = parsedPlan?.walkMinutes ?? 10
      const nowMins = getNowTotalMins()
      const whatIfPlan = buildReturnPlanFromParts({
        availableTotalMins: nowMins + extraMins,
        availableText: formatClockMinutes(nowMins + extraMins),
        walkMinutes: baseWalk,
        locationLabel: parsedPlan?.locationLabel,
      })

      const verdict = whatIfPlan.hasConflict
        ? `Adding ${extraMins} min pushes your arrival to ${whatIfPlan.estimatedArrivalText}, which is past your safe deadline (${whatIfPlan.safeArrivalText}). Better to head back by ${whatIfPlan.leaveByText} instead.`
        : `You can take ${extraMins} min and still make it, as long as you leave for Mailing Room 109 by ${whatIfPlan.leaveByText} (safe arrival ${whatIfPlan.safeArrivalText}).`

      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [
          { name: 'compute_return_plan', status: 'complete', target: `what-if +${extraMins}m` },
        ],
        text: verdict,
      })
      return
    }

    // 4. General queue status / explanation question
    if (/\b(?:how many|ahead|status|eta|when|why|safe|current|called)\b/i.test(text) && !extractTimeMinutes(text)) {
      const planNote = parsedPlan
        ? ` Your leave-by time is ${parsedPlan.leaveByText} (safe arrival before ${parsedPlan.safeArrivalText}).`
        : ' Share where you are or when you are free so I can compute your leave-by time.'
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [
          { name: 'get_queue_state', status: 'complete', target: `#${currentCalled} called` },
          { name: 'compute_eta', status: 'complete', target: '3:35-3:50 PM' },
        ],
        text: `Counter is at #${currentCalled}, so ${numbersAhead} numbers are ahead of #${registeredNumber} (estimated call 3:35-3:50 PM).${planNote}`,
      })
      return
    }

    // 5. Contextual Return Plan parsing for the simulated demo only.
    const parsedTime = extractTimeMinutes(text)
    const parsedWalk = extractWalkContext(text)

    // Case A: User gave time only (e.g. "blo 9:00" or "free at 3:20"), no walk/location yet
    if (parsedTime && !parsedWalk && !parsedPlan?.walkMinutes) {
      setPendingAvailability(parsedTime)
      appendMessage('a', {
        sender: 'assistant',
        time: nowLabel,
        toolCalls: [{ name: 'parse_constraints', status: 'complete', target: `free ${parsedTime.label}` }],
        text: `Got it, you are free from ${parsedTime.label}. Where are you walking from (for example Block C, D6, or Library), or how many minutes does the walk take?`,
      })
      return
    }

    // Case B: User answered the follow-up with location or walking minutes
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
        ? `With a ${nextPlan.walkMinutes}-minute walk${locText}, freeing up at ${nextPlan.availableText} puts you around ${nextPlan.estimatedArrivalText}, past safe arrival (${nextPlan.safeArrivalText}). Can you leave ${nextPlan.earlyMinutes} min early at ${nextPlan.leaveByText}?`
        : `Plan updated${locText} (${nextPlan.walkMinutes} min walk). Leave by ${nextPlan.leaveByText} to arrive safely before ${nextPlan.safeArrivalText}.`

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
      })
      return
    }

    // Case C: User gave time (and either walk/location or already has walkMinutes) or gave location/walk only
    if (parsedTime || parsedWalk) {
      const finalTime = parsedTime ?? {
        mins: parsedPlan?.availableTotalMins ?? 15 * 60 + 15,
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
        ? `You are free at ${nextPlan.availableText}${locPhrase} (${nextPlan.walkMinutes} min walk), which would get you there around ${nextPlan.estimatedArrivalText}. Safe arrival is ${nextPlan.safeArrivalText}. Can you leave ${nextPlan.earlyMinutes} min early at ${nextPlan.leaveByText}?`
        : `Got it${locPhrase}. With a ${nextPlan.walkMinutes}-minute walk and 5-minute buffer, leave by ${nextPlan.leaveByText} to arrive before ${nextPlan.safeArrivalText}.`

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
      })
      return
    }

    appendMessage('a', {
      sender: 'assistant',
      time: nowLabel,
      text: 'I did not quite catch your timing or location. Try something like "Lunch at D6 until 3:20", "Block C, 10 min walk", or ask "What if I take 15 min?".',
    })
  }

  return (
    <VStack gap={3} width="100%" minWidth={0}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2} width="100%">
        <Text type="supporting" color="secondary">
          Ask about your schedule, campus walk, or "what if" scenarios.
        </Text>
        <Token label="Context-aware" color="blue" size="sm" />
      </HStack>

      <ScrollableArea ref={scrollRef} label="Return Plan Assistant conversation" width="100%" height={240} padding={2}>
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
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSendMessage('yes')}
                      />
                      <Button
                        label="No, I cannot"
                        variant="ghost"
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
                        label="Cancel"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setDismissedAdvisoryIds((prev) => new Set(prev).add(msg.id))
                          appendMessage('a', {
                            sender: 'assistant',
                            time: 'Just now',
                            text: `Okay, keeping Ticket #${registeredNumber} active. You can still check with Mailing Room staff or tell me if your schedule changes.`,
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

      <HStack gap={2} wrap="wrap">
        {QUICK_PROMPTS.map((prompt) => (
          <Button
            key={prompt}
            label={prompt}
            variant="ghost"
            size="sm"
            onClick={() => handleSendMessage(prompt)}
          />
        ))}
      </HStack>

      <ChatComposer
        value={draft}
        onChange={setDraft}
        onSubmit={handleSendMessage}
        placeholder="e.g. Having lunch at D6 until 3:20, or What if I grab coffee?"
        density="compact"
        elevation="none"
      />

      <Text type="supporting" color="secondary">
        Do not enter personal details (name, student ID, or parcel info). Raw text is not stored.
      </Text>
    </VStack>
  )
}
