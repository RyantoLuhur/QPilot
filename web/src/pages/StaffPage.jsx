import { useState } from 'react'
import { VStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { RoleHeader, PageContainer } from '../components/SharedChrome.jsx'
import { StaffView } from '../components/StaffView.jsx'

export function StaffPage({ staffToken, onSignOut, onHome }) {
  const [calledNumber, setCalledNumber] = useState(1)

  return (
    <VStack gap={0} width="100%">
      <RoleHeader
        role="staff"
        summaryLine={`Main Counter · Serving #${calledNumber}`}
        onSignOut={onSignOut}
        onHome={onHome}
      />
      <Center axis="horizontal" width="100%">
        <PageContainer>
          <StaffView
            isDemo={false}
            staffToken={staffToken}
            calledNumber={calledNumber}
            onCalledNumberChange={setCalledNumber}
            onSignOut={onSignOut}
          />
        </PageContainer>
      </Center>
    </VStack>
  )
}
