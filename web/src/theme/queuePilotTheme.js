import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

export const queuePilotTheme = defineTheme({
  name: 'queuepilot',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['oklch(50% 0.16 248)', 'oklch(68% 0.14 248)'],
    '--color-accent-muted': ['oklch(91% 0.045 248)', 'oklch(30% 0.06 248)'],
    '--color-on-accent': ['oklch(98.5% 0.004 245)', 'oklch(16% 0.02 248)'],
    '--color-text-accent': ['oklch(46% 0.16 248)', 'oklch(72% 0.14 248)'],
    '--color-icon-accent': ['oklch(48% 0.16 248)', 'oklch(70% 0.14 248)'],
    '--color-background-body': ['oklch(99.6% 0.002 245)', 'oklch(17% 0.016 248)'],
    '--color-background-surface': ['oklch(98.5% 0.005 245)', 'oklch(21% 0.018 248)'],
    '--color-background-card': ['oklch(99.8% 0.001 245)', 'oklch(21% 0.018 248)'],
    '--color-background-popover': ['oklch(99.2% 0.004 245)', 'oklch(22% 0.018 248)'],
    '--color-background-muted': ['oklch(93.8% 0.012 245)', 'oklch(24% 0.02 248)'],
    '--color-text-primary': ['oklch(22% 0.028 248)', 'oklch(95% 0.008 245)'],
    '--color-text-secondary': ['oklch(44% 0.022 248)', 'oklch(74% 0.014 245)'],
    '--color-border': ['oklch(88% 0.015 245)', 'oklch(30% 0.022 248)'],
    '--color-border-emphasized': ['oklch(81% 0.022 245)', 'oklch(38% 0.026 248)'],
  },
})
