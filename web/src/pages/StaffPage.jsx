import { useState } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { Button } from '@astryxdesign/core/Button'
import { Text } from '@astryxdesign/core/Text'
import { RoleHeader, PageContainer } from '../components/SharedChrome.jsx'
import { StaffView } from '../components/StaffView.jsx'

export function StaffPage({ staffToken, demoSessionId, onSignOut, onHome }) {
  const [calledNumber, setCalledNumber] = useState(27)
  const [copied, setCopied] = useState(false)

  const studentJoinUrl = demoSessionId
    ? `${window.location.origin}/student/login?demo=${encodeURIComponent(demoSessionId)}`
    : `${window.location.origin}/student/login`

  return (
    <VStack gap={0} width="100%">
      <RoleHeader
        role="staff"
        summaryLine={`Called #${calledNumber} · Source: Staff panel`}
        onSignOut={onSignOut}
        onHome={onHome}
      />
      <Center axis="horizontal" width="100%">
        <PageContainer>
          {demoSessionId && (
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Text type="supporting" color="secondary">
                Share this link to join the same queue on another device: {studentJoinUrl}
              </Text>
              <Button
                label={copied ? 'Copied!' : 'Copy student link'}
                variant="secondary"
                size="sm"
                onClick={() => {
                  navigator.clipboard?.writeText(studentJoinUrl).catch(() => {})
                  setCopied(true)
                  setTimeout(() => setCopied(false), 2000)
                }}
              />
            </HStack>
          )}
          <StaffView
            isDemo={false}
            staffToken={staffToken}
            calledNumber={calledNumber}
            onCalledNumberChange={setCalledNumber}
          />
        </PageContainer>
      </Center>
    </VStack>
  )
}
