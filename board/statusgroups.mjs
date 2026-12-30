// Which Status column a chat or worker belongs to. The page draws the columns by this, and the
// worker picks one column's idle chats for Close all by the same rule.
import { providerName } from './names.js'

export const NO_BOT = 'No known bot'
export const NO_PROJECT = 'No project'
export const NO_PROVIDER = 'Provider unknown'
export const GROUPS = [['bot', 'Bot'], ['project', 'Project'], ['provider', 'AI provider']]

export const keyOfRow = (row, mode) => (mode === 'bot' ? row.bot ?? NO_BOT : mode === 'project' ? row.project ?? NO_PROJECT : providerName(row.agent ?? row.provider) || NO_PROVIDER)
