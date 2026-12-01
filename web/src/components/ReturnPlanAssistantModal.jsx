import { IconButton } from '@astryxdesign/core/IconButton'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { VStack } from '@astryxdesign/core/Layout'
import { ReturnPlanChat } from './ReturnPlanChat.jsx'

function AssistantIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M9.5 9h.01" />
      <path d="M14.5 9h.01" />
    </svg>
  )
}

export function ReturnPlanAssistantModal({
  isOpen,
  onOpenChange,
  isDemo,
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
  return (
    <>
      <IconButton
        label="Open QueuePilot AI Assistant"
        icon={<AssistantIcon />}
        variant="primary"
        size="lg"
        onClick={() => onOpenChange(true)}
        style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          zIndex: 40,
          borderRadius: '9999px',
        }}
      />

      <Dialog
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        width={480}
        maxHeight="85dvh"
        purpose="info"
        padding={4}
      >
        <VStack gap={3} width="100%" minWidth={0}>
          <DialogHeader
            title="QueuePilot AI Assistant"
            subtitle="Context-aware return planning and queue Q&A"
            onOpenChange={onOpenChange}
          />
          <ReturnPlanChat
            isDemo={isDemo}
            currentCalled={currentCalled}
            registeredNumber={registeredNumber}
            numbersAhead={numbersAhead}
            parsedPlan={parsedPlan}
            studentToken={studentToken}
            studentSessionId={studentSessionId}
            onPlanResolved={onPlanResolved}
            onAcceptEarlyLeave={onAcceptEarlyLeave}
            onDeclineEarlyLeave={onDeclineEarlyLeave}
            onRequestWithdraw={() => {
              onOpenChange(false)
              onRequestWithdraw()
            }}
          />
        </VStack>
      </Dialog>
    </>
  )
}
