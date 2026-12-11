// Spawns the step's mutants into a copy of the app and sees which layer of
// the pyramid kills each one: types, then lint rules,
// then tests.
//
//   bun mutate.ts          a table, as it goes
//   bun mutate.ts --json   one JSON line per event, for the talk mod
//   bun mutate.ts --strict exits 1 when a mutant survives, for `bun verify`
//
// Either way the events also go to .noxrat/mutants.log as they happen, so the
// talk shows a run that someone else started (the agent, say) live.
import { appendFile, cp, exists, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Edit = { file: string; find: string; replace: string }
type Mutant = { id: number; name: string; edits: Edit[] }
type Layer = 'types' | 'lint' | 'tests'
// What each layer is called on screen.
const LABEL: Record<Layer, string> = { types: 'types', lint: 'lint', tests: 'tests' }
type Result = { id: number; name: string; killedBy: Layer | null; ms: number }

const HERE = import.meta.dir
const APP = join(HERE, 'noxrat')
const LAB = join(HERE, 'mutant-lab')
const STATE = join(HERE, '.noxrat')
const BIN = join(HERE, 'node_modules', '.bin')
const LOG = join(STATE, 'mutants.log')
const isJson = process.argv.includes('--json')
const isStrict = process.argv.includes('--strict')

async function say(event: Record<string, unknown>, text: string) {
  await appendFile(LOG, JSON.stringify(event) + '\n')
  if (isJson) console.log(JSON.stringify(event))
  else if (text !== '') console.log(text)
}

await mkdir(STATE, { recursive: true })
await writeFile(LOG, '')

const step = (await readFile(join(APP, '.step'), 'utf8')).trim()
// The same 10 bugs, written into the tangled handler for step 0 and into the
// shell and core from step 1 on.
const mutantsFile = join(HERE, step === '0' ? 'mutants-0.json' : 'mutants.json')
const mutants: Mutant[] = JSON.parse(await readFile(mutantsFile, 'utf8'))

await rm(LAB, { recursive: true, force: true })
await cp(APP, LAB, { recursive: true })

// oxlint skips gitignored folders when it walks one, so name the files.
const sources = (await readdir(join(LAB, 'src'))).filter(f => f.endsWith('.ts')).map(f => `src/${f}`)

const layers: { name: Layer; argv: string[] }[] = [
  { name: 'types', argv: [join(BIN, 'tsc'), '-p', '.'] },
  ...((await exists(join(LAB, '.oxlintrc.json')))
    ? [{ name: 'lint' as const, argv: [join(BIN, 'oxlint'), '-c', '.oxlintrc.json', '--deny-warnings', ...sources] }]
    : []),
  { name: 'tests', argv: ['bun', 'test'] },
]

async function passes(argv: string[]): Promise<boolean> {
  const child = Bun.spawn(argv, { cwd: LAB, stdout: 'ignore', stderr: 'ignore' })
  return (await child.exited) === 0
}

async function firstKill(): Promise<Layer | null> {
  for (const layer of layers) {
    if (!(await passes(layer.argv))) return layer.name
  }
  return null
}

const started = performance.now()
await say(
  { type: 'start', step, layers: layers.map(l => l.name), mutants: mutants.map(({ id, name }) => ({ id, name })) },
  `Step ${step}: ${mutants.length} mutants · checks: ${layers.map(l => LABEL[l.name]).join(' → ')}\n`,
)

const baseline = await firstKill()
if (baseline !== null) {
  await say({ type: 'broken', layer: baseline }, `The app fails ${LABEL[baseline]} before any mutant. Fix that first.`)
  process.exit(1)
}

const results: Result[] = []
for (const mutant of mutants) {
  await say({ type: 'spawn', id: mutant.id, name: mutant.name }, '')
  const originals = new Map<string, string>()
  const t0 = performance.now()
  try {
    for (const edit of mutant.edits) {
      const path = join(LAB, edit.file)
      const text = originals.get(path) ?? (await readFile(path, 'utf8'))
      originals.set(path, text)
      const current = await readFile(path, 'utf8')
      if (current.split(edit.find).length !== 2) {
        throw new Error(`mutant ${mutant.id}: "${edit.find}" is not in ${edit.file} exactly once`)
      }
      await writeFile(path, current.replace(edit.find, () => edit.replace))
    }
    const killedBy = await firstKill()
    const result = { id: mutant.id, name: mutant.name, killedBy, ms: Math.round(performance.now() - t0) }
    results.push(result)
    await say(
      { type: 'result', ...result },
      killedBy
        ? `💀 #${mutant.id} ${mutant.name.padEnd(40)} killed by ${LABEL[killedBy]}`
        : `🧟 #${mutant.id} ${mutant.name.padEnd(40)} SURVIVED`,
    )
  } finally {
    for (const [path, text] of originals) await writeFile(path, text)
  }
}

const ms = Math.round(performance.now() - started)
const killed = results.filter(r => r.killedBy !== null).length
await writeFile(join(STATE, 'mutants.json'), JSON.stringify({ step, results, ms }, null, 2))
await rm(LAB, { recursive: true, force: true })
await say({ type: 'done', step, killed, count: results.length, ms }, `\n${killed}/${results.length} killed in ${(ms / 1000).toFixed(1)}s`)
if (isStrict && killed < results.length) process.exit(1)
