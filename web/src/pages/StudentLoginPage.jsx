import { useState } from 'react'
import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Center } from '@astryxdesign/core/Center'
import { Card } from '@astryxdesign/core/Card'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Divider } from '@astryxdesign/core/Divider'
import { Banner } from '@astryxdesign/core/Banner'

export function StudentLoginPage({ reason, onClaim, onResume, onBack }) {
  const [ticketCode, setTicketCode] = useState('')
  const [errorMsg, setErrorMsg] = useState(null)
  const [mode, setMode] = useState('claim') // 'claim' | 'resume'

  const handleClaim = async () => {
    const res = await onClaim(ticketCode)
    if (!res.ok) setErrorMsg(res.error)
  }

  const handleResume = async () => {
    const res = await onResume(ticketCode)
    if (!res.ok) setErrorMsg(res.error)
  }

  const handleSubmit = mode === 'claim' ? handleClaim : handleResume

  return (
    <VStack gap={0} width="100%">
      <Center axis="horizontal" width="100%">
        <VStack gap={4} padding={6} paddingBlock={8} maxWidth={480} width="100%">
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
                  <Heading level={1}>Student access</Heading>
                  <Token label="SIMULATED DATA" color="gray" size="sm" />
                </HStack>
                <Text type="body" color="secondary">
                  Enter the ticket code printed on your physical queue slip.
                </Text>
              </VStack>

              <HStack gap={2} vAlign="center">
                <Button
                  label="Claim ticket"
                  variant={mode === 'claim' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => { setMode('claim'); setErrorMsg(null) }}
                />
                <Button
                  label="Resume session"
                  variant={mode === 'resume' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => { setMode('resume'); setErrorMsg(null) }}
                />
              </HStack>

              <Divider />

              <VStack gap={3}>
                {mode === 'claim' ? (
                  <VStack gap={1}>
                    <Text type="label" color="secondary">Ticket code</Text>
                    <Text type="supporting" color="secondary">
                      6-character code on your queue slip (e.g. K7P2QX). One code per ticket — cannot be claimed twice.
                    </Text>
                  </VStack>
                ) : (
                  <VStack gap={1}>
                    <Text type="label" color="secondary">Session code</Text>
                    <Text type="supporting" color="secondary">
                      The same 6-character code you used when you first claimed your ticket.
                    </Text>
                  </VStack>
                )}

                <TextInput
                  label={mode === 'claim' ? 'Ticket code' : 'Session code'}
                  value={ticketCode}
                  onChange={(val) => {
                    setTicketCode(val)
                    if (errorMsg) setErrorMsg(null)
                  }}
                  placeholder="e.g. K7P2QX"
                  status={errorMsg ? { type: 'error', message: errorMsg } : undefined}
                  onEnter={handleSubmit}
                  width="100%"
                />

                <Button
                  label={mode === 'claim' ? 'Claim & start monitoring' : 'Resume session'}
                  variant="primary"
                  width="100%"
                  isDisabled={!ticketCode.trim()}
                  onClick={handleSubmit}
                />
              </VStack>

              <Text type="supporting" color="secondary">
                No name, student ID or password needed. Your ticket code is your only identity.
              </Text>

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
