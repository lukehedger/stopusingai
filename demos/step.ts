// Puts the kitchen at a step of the talk: bun step.ts <0-5> [--fresh]
// --fresh also clears .noxrat/: the last mutant run.
import { exists, rm } from 'node:fs/promises'
import { join } from 'node:path'

const HERE = import.meta.dir
const n = process.argv[2] ?? ''
const from = join(HERE, 'steps', n)

if (!/^\d+$/.test(n) || !(await exists(from))) {
  console.error('usage: bun step.ts <0-5> [--fresh]')
  process.exit(1)
}
const rsync = Bun.spawn(['rsync', '-a', '--checksum', '--delete', `${from}/`, `${join(HERE, 'noxrat')}/`])
if ((await rsync.exited) !== 0) process.exit(1)
if (process.argv.includes('--fresh')) await rm(join(HERE, '.noxrat'), { recursive: true, force: true })
console.log(`Kitchen at step ${n}.`)
