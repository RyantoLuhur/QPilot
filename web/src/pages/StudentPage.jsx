import { VStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { RoleHeader, PageContainer } from '../components/SharedChrome.jsx'
import { StudentView } from '../components/StudentView.jsx'

export function StudentPage({ studentToken, studentSessionId, demoSessionId, onSignOut, onHome }) {
  const queueNumber = Number(localStorage.getItem('qp_queue_number')) || null
  return (
    <VStack gap={0} width="100%">
      <RoleHeader
        role="student"
        sessionId={demoSessionId}
        onSignOut={onSignOut}
        onHome={onHome}
      />
      <Center axis="horizontal" width="100%">
        <PageContainer>
          <StudentView
            isDemo={false}
            queueNumber={queueNumber}
            studentToken={studentToken}
            studentSessionId={studentSessionId}
          />
        </PageContainer>
      </Center>
    </VStack>
  )
}
