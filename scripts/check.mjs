// Every check for Boatyard in one command: node scripts/check.mjs
// GitHub runs the same file (.github/workflows/checks.yml). ORCA_CLI names Orca's command
// line when it is not `orca`. Like `orca plugin test`, this runs the plugin's code unsandboxed.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cli = process.env.ORCA_CLI || 'orca'

function orca(...args) {
  const done = spawnSync(cli, ['plugin', ...args, root], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const output = `${done.stdout ?? ''}${done.stderr ?? ''}`
  process.stdout.write(output)
  if (done.error) fail(`could not run ${cli}: ${done.error.message}`)
  if (done.status !== 0) fail(`orca plugin ${args[0]} failed`)
  return output
}

function fail(why) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${why}` : why)
  process.exit(1)
}

const ran = Number([...orca('test').matchAll(/^\W*tests (\d+)\s*$/gm)].at(-1)?.[1])
if (!(ran > 0)) fail('no tests ran')
orca('validate')
orca('check')
// The release script reads this count back from the check run.
console.log(process.env.GITHUB_ACTIONS ? `::notice title=tests-run::${ran}` : `All checks passed, ${ran} tests.`)
