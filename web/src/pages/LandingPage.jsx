import { VStack, HStack } from '@astryxdesign/core/Layout'
import { Grid } from '@astryxdesign/core/Grid'
import { Center } from '@astryxdesign/core/Center'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Token } from '@astryxdesign/core/Token'
import { Divider } from '@astryxdesign/core/Divider'
import { List, ListItem } from '@astryxdesign/core/List'
import { PageContainer } from '../components/SharedChrome.jsx'

export function LandingPage({ studentToken, staffToken, onNavigate }) {
  return (
    <VStack gap={0} width="100%">
      <Center axis="horizontal" width="100%">
        <PageContainer>
          <VStack gap={10} paddingBlock={8}>
            <Grid columns={{ minWidth: 320, max: 2 }} gap={8} align="start">
              <VStack gap={6}>
                <VStack gap={3}>
                  <HStack gap={2} wrap="wrap">
                    <Token label="Mailing Room 109" color="blue" size="sm" />
                    <Token label="XMUM AI Agent Competition 2026" color="gray" size="sm" />
                  </HStack>

                  <Heading level={1} type="display-2" textWrap="balance">
                    Your queue number tells you where you stand. QueuePilot tells you when to come back.
                  </Heading>

                  <Text type="large" color="secondary" textWrap="pretty">
                    Waiting at Mailing Room 109 means watching the screen so five subsequent calls do not forfeit your turn. QueuePilot monitors queue progress and uses your schedule and walking time to tell you when to leave.
                  </Text>
                </VStack>

                <HStack gap={3} wrap="wrap" vAlign="center">
                  <Button
                    label="Try the demo"
                    variant="primary"
                    size="lg"
                    onClick={() => onNavigate('/demo')}
                  />
                  <Button
                    label={studentToken ? 'Continue as student' : "I'm a student"}
                    variant="secondary"
                    size="lg"
                    onClick={() => onNavigate(studentToken ? '/student' : '/student/login')}
                  />
                </HStack>

                <Text type="supporting" color="secondary">
                  Students enter anonymously with a queue number only — no name, student ID, or parcel details.
                </Text>
              </VStack>

              <Card padding={6}>
                <VStack gap={4}>
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                    <Text type="label" weight="semibold">
                      Sample Dispatch View
                    </Text>
                    <Token label="Simulated · #42" color="gray" size="sm" />
                  </HStack>

                  <Divider />

                  <List hasDividers density="balanced">
                    <ListItem
                      itemKey="queue-now"
                      label="Queue now: #27"
                      description="Source: Staff panel · Updated 1 min ago"
                      endContent={<Token label="Fresh" color="green" size="sm" />}
                    />
                    <ListItem
                      itemKey="eta"
                      label="Estimated call: 3:35–3:50 PM"
                      description="About 15 numbers ahead"
                      endContent={<Token label="Medium" color="blue" size="sm" />}
                    />
                    <ListItem
                      itemKey="return-plan"
                      label="Leave by 3:20 PM"
                      description="Safe arrival by 3:32 PM (five-number rule)"
                      endContent={<Token label="Return Plan" color="default" size="sm" />}
                    />
                  </List>
                </VStack>
              </Card>
            </Grid>

            <VStack gap={4}>
              <Divider />
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={4}>
                <VStack gap={1} maxWidth={560}>
                  <HStack gap={2} vAlign="center">
                    <Heading level={2}>Mailing Room staff</Heading>
                    <Token label="Access code" color="teal" size="sm" />
                  </HStack>
                  <Text type="body" color="secondary">
                    Separate console with four one-tap actions: Call next, Skip, Withdrawn, and Completed.
                  </Text>
                </VStack>

                <Button
                  label={staffToken ? 'Continue as staff' : "I'm Mailing Room staff"}
                  variant="secondary"
                  onClick={() => onNavigate(staffToken ? '/staff' : '/staff/login')}
                />
              </HStack>
            </VStack>
          </VStack>
        </PageContainer>
      </Center>
    </VStack>
  )
}
