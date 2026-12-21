// Synthetic fixtures only. Every figure is labelled demo or unknown on screen.
export const LANES = [
  { id: 'planned', label: 'Planned' },
  { id: 'progress', label: 'In progress' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'needs-you', label: 'Needs you' }
]

const SHARED_TITLE = 'Review onboarding copy'

export const ITEMS = [
  {
    id: 'WB-101', lane: 'planned', kind: 'action',
    title: 'Draft the pricing page outline',
    project: 'Sample App', workspace: 'pricing-outline', owner: 'Planner Bot', origin: 'Owner request',
    workers: [],
    quota: 'Quota: unknown', tokens: 'Tokens: unknown', cost: 'Cost: unknown'
  },
  {
    id: 'WB-102', lane: 'progress', kind: 'action',
    title: SHARED_TITLE,
    project: 'Sample App', workspace: 'onboarding-v2', owner: 'Builder Bot', origin: 'Planner handoff',
    workers: [{ name: 'Worker A', model: 'Model Alpha (demo)' }, { name: 'Worker B', model: 'Model Beta (demo)' }],
    quota: 'Quota: 62% left (demo), resets in 2h (demo)', tokens: 'Tokens: 48k (demo)', cost: 'Cost: $1.20 (demo)'
  },
  {
    id: 'WB-103', lane: 'progress', kind: 'review',
    title: 'Check the empty states on small screens',
    project: 'Sample Site', workspace: 'empty-states', owner: 'QA Bot', origin: 'Release check',
    workers: [{ name: 'Worker C', model: 'Model Gamma (demo)' }],
    quota: 'Quota: 35% left (demo), resets in 5h (demo)', tokens: 'Tokens: 12k (demo)', cost: 'Cost: unknown'
  },
  {
    id: 'WB-104', lane: 'waiting', kind: 'action',
    title: 'Connect the demo mailbox once access is granted',
    project: 'Sample Site', workspace: 'mailbox-hookup', owner: 'Builder Bot', origin: 'Outside access needed',
    workers: [],
    quota: 'Quota: unknown', tokens: 'Tokens: unknown', cost: 'Cost: unknown'
  },
  {
    id: 'WB-105', lane: 'needs-you', kind: 'review',
    title: SHARED_TITLE,
    project: 'Sample Docs', workspace: 'docs-onboarding', owner: 'Writer Bot', origin: 'Draft ready',
    workers: [{ name: 'Worker D', model: 'Model Alpha (demo)' }],
    quota: 'Quota: 80% left (demo), resets in 1h (demo)', tokens: 'Tokens: 9k (demo)', cost: 'Cost: $0.30 (demo)'
  },
  {
    id: 'WB-106', lane: 'needs-you', kind: 'action',
    title: 'Decide whether the quarterly planning summary should keep the long form with the full appendix of every sample project, or switch to the short one-page version for the whole portfolio',
    project: 'Sample Portfolio', workspace: 'quarterly-planning-summary-long-workspace-name', owner: 'Planner Bot', origin: 'Owner decision needed',
    workers: [{ name: 'Worker E', model: 'Model Beta (demo)' }, { name: 'Worker F', model: 'Model Gamma (demo)' }, { name: 'Worker G', model: 'Model Alpha (demo)' }],
    quota: 'Quota: 18% left (demo), resets in 40m (demo)', tokens: 'Tokens: 210k (demo)', cost: 'Cost: $6.80 (demo)'
  }
]
