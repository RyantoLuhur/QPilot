import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { VStack } from '@astryxdesign/core/Layout'
import { ReturnPlanChat } from './ReturnPlanChat.jsx'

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
    <Drawer
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      side="end"
      width={440}
      hasScrim={false}
      purpose="info"
      padding={4}
      label="Return Plan Assistant"
    >
      <VStack gap={3} width="100%" minWidth={0}>
        <DrawerHeader
          title="Return Plan Assistant"
          subtitle="Share your schedule or campus location while keeping queue ETA visible."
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
    </Drawer>
  )
}
