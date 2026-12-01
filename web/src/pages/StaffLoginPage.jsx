import { useState } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { Card } from '@astryxdesign/core/Card'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Banner } from '@astryxdesign/core/Banner'

export function StaffLoginPage({ reason, onLogin, onBack }) {
  const [accessCode, setAccessCode] = useState('')
  const [errorMsg, setErrorMsg] = useState(null)

  const handleSignIn = async () => {
    const res = await onLogin(accessCode)
    if (!res.ok) {
      setErrorMsg(res.error)
    }
  }

  return (
    <VStack gap={0} width="100%">
      <Center axis="horizontal" width="100%">
        <VStack gap={4} padding={6} paddingBlock={8} maxWidth={480} width="100%">
          {reason === 'staff-only' && (
            <Banner
              status="warning"
              collapsible={false}
              title="Staff access only"
              description="Sign in with a staff access code to open the Mailing Room console."
            />
          )}
          {reason === 'expired' && (
            <Banner
              status="warning"
              collapsible={false}
              title="Session expired. Please sign in again."
            />
          )}

          <Card padding={6}>
            <VStack gap={5}>
              <VStack gap={2}>
                <HStack hAlign="between" vAlign="center" gap={2}>
                  <Heading level={1}>Staff sign-in · Mailing Room</Heading>
                  <Token label="SIMULATED DATA" color="gray" size="sm" />
                </HStack>
                <Text type="body" color="secondary">
                  Enter the staff access code to manage queue calls and completions.
                </Text>
              </VStack>

              <VStack gap={3}>
                <TextInput
                  type="password"
                  label="Access code"
                  value={accessCode}
                  onChange={(val) => {
                    setAccessCode(val)
                    if (errorMsg) setErrorMsg(null)
                  }}
                  placeholder="Enter access code"
                  status={errorMsg ? { type: 'error', message: errorMsg } : undefined}
                  onEnter={handleSignIn}
                  width="100%"
                />
                <Button
                  label="Sign in"
                  variant="primary"
                  width="100%"
                  isDisabled={!accessCode.trim()}
                  onClick={handleSignIn}
                />
              </VStack>

              <Banner
                status="info"
                collapsible={false}
                title="Demo build only"
                description="Demo access code: STAFF-DEMO (actions affect only your private simulation)."
              />

              <Button
                label="Back to home"
                variant="ghost"
                size="sm"
                onClick={onBack}
              />
            </VStack>
          </Card>
        </VStack>
      </Center>
    </VStack>
  )
}
