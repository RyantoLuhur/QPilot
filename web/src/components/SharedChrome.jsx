import { HStack, VStack } from '@astryxdesign/core/Layout'
import { Token } from '@astryxdesign/core/Token'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { Section } from '@astryxdesign/core/Section'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'

export function RoleHeader({ role, sessionId, summaryLine, onSignOut, onHome }) {
  const isStaff = role === 'staff'

  const headerContent = (
    <Section variant="surface" padding={4}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
        <HStack vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>QueuePilot</Heading>
          <Token label={isStaff ? 'Staff' : 'Student'} color={isStaff ? 'teal' : 'blue'} size="sm" />
          <Token label="SIMULATED DATA" color="gray" size="sm" />
          {!isStaff && sessionId && (
            <Token label={`Session ${sessionId}`} color="default" size="sm" />
          )}
          {isStaff && summaryLine && (
            <Text type="supporting" color="secondary">
              {summaryLine}
            </Text>
          )}
        </HStack>

        <HStack gap={2} vAlign="center">
          {onHome && (
            <Button label="Home" variant="ghost" size="sm" onClick={onHome} />
          )}
          <Button
            label={isStaff ? 'Sign out' : 'End session'}
            variant="secondary"
            size="sm"
            onClick={onSignOut}
          />
        </HStack>
      </HStack>
    </Section>
  )

  return headerContent
}

const SOURCE_META = {
  0: { label: 'Source: Official feed', color: 'green' },
  1: { label: 'Source: Staff panel', color: 'blue' },
  2: { label: 'Source: Student-reported', color: 'orange' },
  3: { label: 'Source: Simulator', color: 'gray' },
}

export function SourceBadge({ level = 1 }) {
  const meta = SOURCE_META[level] ?? SOURCE_META[3]
  return <Token label={meta.label} color={meta.color} size="sm" />
}

export function FreshnessLabel({ text = 'Updated 1 min ago', state = 'fresh' }) {
  const stateLabel = state === 'stale' ? 'Stale — please refresh' : state === 'aging' ? 'Aging' : 'Fresh'
  return (
    <Text type="supporting" color={state === 'stale' ? 'accent' : 'secondary'}>
      {text} · {stateLabel}
    </Text>
  )
}

export function ConfidenceChip({ level = 'Medium' }) {
  const color = level === 'High' ? 'green' : level === 'Low' ? 'orange' : 'blue'
  return <Token label={`Confidence: ${level}`} color={color} size="sm" />
}

export function ConfirmDialog({
  isOpen,
  onOpenChange,
  title,
  description,
  actionLabel,
  onAction,
  actionVariant = 'destructive',
}) {
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      actionLabel={actionLabel}
      onAction={onAction}
      actionVariant={actionVariant}
      cancelLabel="Cancel"
    />
  )
}

export function PageContainer({ children }) {
  return (
    <VStack gap={6} padding={6} maxWidth={1120} width="100%">
      {children}
    </VStack>
  )
}
