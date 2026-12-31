// How a worker's model reads on screen: "claude-sonnet-5-6" is "Claude Sonnet 5.6". A name this does
// not recognise is shown as Orca gave it, after the agent.
const AGENTS = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', grok: 'Grok' }
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

export const providerName = (agent) => (agent ? AGENTS[agent] ?? cap(agent) : '')

export function friendlyModel(agent, model) {
  const from = providerName(agent)
  if (!model) return from || 'Worker'
  let m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(model)
  if (m) return `Claude ${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
  if (/^(haiku|sonnet|opus|fable)$/.test(model)) return `Claude ${cap(model)}`
  m = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(model)
  if (m) return `GPT-${m[1]} ${cap(m[2])}`
  m = /^gemini-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(model)
  if (m) return `Gemini ${m[1]} ${cap(m[2])}`
  return [from, model].filter(Boolean).join(' ')
}

/** The pills shown beside the bot's, one per project of the item. None for an item with no project. */
export const projectPills = (item) => (item.pills ?? []).map(projectPill)

/** The release a title names after its project, shown as its own tag. */
export const versionPills = (item) => {
  if (!item.version) return []
  const pill = document.createElement('span')
  pill.className = 'version-pill'
  pill.textContent = item.version
  pill.title = `Version: ${item.version}`
  return [pill]
}

/** One pill per AI provider of the item. */
export const providerPills = (item) =>
  (item.providers ?? []).map((agent) => {
    const pill = document.createElement('span')
    pill.className = 'st-pill provider-pill'
    pill.textContent = providerName(agent)
    pill.title = `AI provider: ${providerName(agent)}`
    return pill
  })

function projectPill(name) {
  const pill = document.createElement('span')
  pill.className = 'project-pill'
  pill.textContent = name
  pill.title = `Project: ${name}`
  return pill
}
