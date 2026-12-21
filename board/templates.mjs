// A short, hand-picked list of bot templates published by pstack-orca (MIT, Lauren Tan and Asuma
// Yamada). Only a name, our own one-line description and two links are kept here: no upstream
// Soul, memory or skill text is copied. Each entry was read upstream (SOUL.md, template.json and
// every skill it bundles) at the commit below before it was listed. No network at runtime.
export const UPSTREAM = 'https://github.com/posaune0423/pstack-orca'
export const PINNED_COMMIT = 'e3516875f9dcb4de817c81fe65b7d7c9569e344e'

export const TEMPLATES = [
  {
    id: 'engineering-lead',
    name: 'Engineering Lead',
    purpose: 'Splits a request into worker tasks, then checks on their CI and reviews on a weekday schedule and only pings you when it is blocked, ready to merge or done.',
    note: 'Needs a GitHub connection. On first use it asks about your repos and sets up a weekday check about every 30 minutes, which costs tokens; you can change it.',
    share: 'https://share.orca.dev/bots/share/38f4ad337b404064a5ea295b9880d841',
    source: `${UPSTREAM}/tree/${PINNED_COMMIT}/bots/engineering-lead`
  }
]

// The only addresses the Bots tab will hand to the host's openExternal, on a click.
const SHARE_RE = /^https:\/\/share\.orca\.dev\/bots\/share\/[0-9a-f]{32}$/
const SOURCE_RE = /^https:\/\/github\.com\/posaune0423\/pstack-orca\/tree\/[0-9a-f]{40}\/bots\/[a-z0-9-]{1,40}$/
export const isTemplateLink = (url) => typeof url === 'string' && (SHARE_RE.test(url) || SOURCE_RE.test(url))

// Orca's own built-in bot template ids, as `orca bot create --template` lists them (Orca 1.4.x). Orca
// fills in the purpose and the rest when a field is left empty, so only an id and a plain name are kept.
export const BUILTIN_TEMPLATES = [
  ['pr-review', 'PR review'], ['bug-investigation', 'Bug investigation'], ['dependency-updates', 'Dependency updates'], ['unreviewed-work', 'Unreviewed work'],
  ['workspace-cleanup', 'Workspace cleanup'], ['security-check', 'Security check'], ['release', 'Release'], ['release-notes', 'Release notes'],
  ['ci-failures', 'CI failures'], ['deploy-watch', 'Deploy watch'], ['support', 'Support'], ['feedback', 'Feedback'], ['bug-intake', 'Bug intake'],
  ['issue-triage', 'Issue triage'], ['briefing', 'Briefing'], ['docs-upkeep', 'Docs upkeep'], ['spec-drafts', 'Spec drafts'], ['backlog-cleanup', 'Backlog cleanup'],
  ['incident-notes', 'Incident notes'], ['oncall-handoff', 'On-call handoff'], ['followup', 'Follow-up'], ['standup', 'Standup'], ['email-digest', 'Email digest'], ['meeting-prep', 'Meeting prep']
].map(([id, name]) => ({ id, name }))
