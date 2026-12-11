import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register } from 'claude-code'

import type { Kitchen, MutantRow, MutantRun, Slide, Sprite, View } from '../types'

// The talk engine. Slides are deck/*.md beside this mod, in filename order.
// A slide fills the screen; `d` puts its demo prompt in the prompt box and
// steps aside so the demo runs live; /next brings the slides back.
//
// A slide can also move the demo app to a step (`step: 2`, which runs
// demos/step.ts) and draw a live view under its body (`view: kitchen`,
// `mutants` or `pyramid`). The kitchen's hygiene rating is its step, so it
// moves only when a slide moves the kitchen; the mutants view runs
// demos/mutate.ts, which exits when its run is done. Nothing runs between.

const PANE = 'slide'
// What a slide is written for: a TV across a room, the terminal's font turned
// up until the pane is about this big.
const FIT = { columns: 80, rows: 24 }
const NARROW = 64
const VIEW_ROWS: Record<View, number> = {
  kitchen: 14,
  mutants: 15,
  pyramid: 14,
  logo: 17,
  tarxon: 17,
  mutant: 12,
  picture: 23,
  battle: 22,
  // Three rows, and a second blank one above it.
  lifecycle: 4,
  architecture: 12,
  // Two rows of boxes three rows tall, a blank row between.
  decider: 7,
}
// The key that swaps the slides and the chat: a digit, since only a digit in
// an empty prompt reaches a mod's Button from the chat.
const TOGGLE = '0'

// Shape tags: change one when its type's fields change, so a value an
// earlier version stored is declined after a reload.
const deck = atom({ plugin: 'talk', key: 'deck' } as const, [] as Slide[], { shape: 'deck-3' })
const index = atom({ plugin: 'talk', key: 'index' } as const, 0)
const startedAt = atom({ plugin: 'talk', key: 'startedAt' } as const, null as number | null)
const isClockOn = atom({ plugin: 'talk', key: 'isClockOn' } as const, true)
const step = atom({ plugin: 'talk', key: 'step' } as const, '')
const mutants = atom({ plugin: 'talk', key: 'mutants' } as const, null as MutantRun | null, {
  shape: 'mutants-1',
})

// The pyramid, bottom first, in the colours of the slide it comes from.
const LAYERS = [
  { name: 'Architecture', kills: null, step: 1, color: '#a8d5fa' },
  { name: 'Types', kills: 'types', step: 2, color: '#b5f5c8' },
  { name: 'Lint', kills: 'lint', step: 3, color: '#fbe3a1' },
  { name: 'Tests', kills: 'tests', step: 4, color: '#f0a6ca' },
] as const

type $ = EngineInterface
type UI = ReturnType<$['ui']['resolve']>
type RasterElement = Elements['terminal']['Raster']

// The module's own: these start over on a reload, as the children do.
let project = ''
let isMutating = false
let lastLog = ''
// What the arenas animate: the run last drawn, and each Raster on screen now
// that shows it (the mutants slide's, the strip under a slide, the chat band).
let lastRun: MutantRun | null = null
type Arena = { requestId: string; key: string; columns: number; rows: number }
const arenas = new Map<string, Arena>()
// The slide's headings on screen now, by key: their rainbow repaints each frame.
type Heading = { key: string; text: string; columns: number }
const headings = new Map<string, Heading>()
let rainbowTick = 0

// The talk's folder, which holds deck/ and demos/: the parent of this mod's
// real folder, so it holds when the mod is loaded through a link such as
// .claude/skills/talk -> ../../mod.
async function findProject($: $): Promise<string> {
  if (project !== '') return project
  let real = $.plugin.root

  try {
    real = (await $.fs.stat($.plugin.root, { resolve: true })).realPath ?? real
  } catch {
    // Can't resolve it: read the folder as it was given.
  }
  project = real.replace(/\/[^/]+\/?$/, '')

  return project
}

const demosDir = ($: $) => `${project || `${$.plugin.root}/..`}/demos`

export function parseSlide(file: string, text: string): Slide {
  const front = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  const meta: Record<string, string> = {}

  for (const line of front?.[1]?.split(/\r?\n/) ?? []) {
    const [, name, value] = /^(\w+):\s*(.*)$/.exec(line) ?? []

    if (name !== undefined && value !== undefined) {
      meta[name] = value.trim().replace(/^(["'])(.*)\1$/, '$2')
    }
  }
  const body = (front ? text.slice(front[0].length) : text).trim()
  const VIEWS: readonly string[] = ['kitchen', 'mutants', 'pyramid', 'logo', 'tarxon', 'mutant', 'picture', 'battle', 'lifecycle', 'architecture', 'decider']
  const view = meta.view !== undefined && VIEWS.includes(meta.view) ? (meta.view as View) : undefined
  const mutant = Number.parseInt(meta.mutant ?? '', 10)
  const kills = (meta.kills ?? '').match(/\d+/g)?.map(Number) ?? []

  return {
    file,
    body,
    ...(meta.demo ? { demo: meta.demo } : {}),
    ...(meta.title ? { title: meta.title } : {}),
    ...(meta.step ? { step: meta.step } : {}),
    ...(view ? { view } : {}),
    ...(meta.mutants === 'run' ? { runsMutants: true as const } : {}),
    ...(Number.isInteger(mutant) && mutant > 0 ? { mutant } : {}),
    ...(meta.picture ? { picture: meta.picture } : {}),
    ...(meta.foe ? { foe: meta.foe } : {}),
    ...(meta.caption ? { caption: meta.caption } : {}),
    ...(meta.highlight === 'mustard' || meta.highlight === 'ketchup' ? { highlight: meta.highlight } : {}),
    ...(kills.length > 0 ? { kills } : {}),
  }
}

export const stars = (rating: number): string => {
  const whole = Math.max(0, Math.min(5, Math.round(rating)))

  return '★'.repeat(whole) + '☆'.repeat(5 - whole)
}

// ---- the deck ----------------------------------------------------------

async function loadDeck($: $): Promise<Slide[]> {
  const dir = `${await findProject($)}/deck`
  const entries = await $.fs.list(dir)
  const files = entries
    .filter(entry => entry.kind === 'file' && entry.name.endsWith('.md'))
    .map(entry => entry.name)
    .sort()
  const slides = await Promise.all(
    files.map(async file => parseSlide(file, await $.fs.read(`${dir}/${file}`))),
  )
  await update($, deck, () => slides)
  await update($, index, i => Math.max(0, Math.min(i, slides.length - 1)))

  return slides
}

async function showStatus($: $): Promise<void> {
  const t0 = await read($, startedAt)

  if (!(await read($, isClockOn)) || t0 === null) {
    $.ui.status(undefined)

    return
  }
  const slides = await read($, deck)
  const i = await read($, index)
  const minutes = Math.floor(((await $.clock.now()) - t0) / 60_000)
  const k = kitchenAt(await read($, step))
  const rating = k ? ` · ${stars(k.rating)}` : ''
  $.ui.status(`${i + 1}/${slides.length} · ${minutes}m${rating}`)
}

async function openSlides($: $): Promise<void> {
  const slides = await read($, deck)

  if ((await read($, startedAt)) === null) {
    const now = await $.clock.now()
    await update($, startedAt, () => now)
  }
  await $.ui.open({
    id: PANE,
    title: slides[0]?.title ?? 'talk',
    placement: 'full',
    focus: true,
    closeOnEscape: true,
  })
  await showStatus($)
}

async function go($: $, to: number): Promise<void> {
  const slides = await read($, deck)
  const i = Math.max(0, Math.min(to, slides.length - 1))
  await update($, index, () => i)
  await openSlides($)
  const slide = slides[i]

  if (slide?.step !== undefined) {
    await moveToStep($, slide.step)
  }
  if (slide?.view === 'mutants' || slide?.runsMutants === true) {
    void runMutants($)
  }
  if (slide?.view === 'battle') battleStart = rainbowTick
  // The pyramid counts the kills of a finished run at the kitchen's step: run one if there's none.
  if (slide?.view === 'pyramid') {
    const run = await read($, mutants)
    if (run === null || run.step !== (await read($, step))) void runMutants($)
  }
}

async function runDemo($: $, demo: string): Promise<void> {
  await $.ui.close({ id: PANE })
  const filled = await $.prompt.fill({ text: demo })

  if (!filled.isFilled) {
    $.ui.toast(`Couldn't fill the prompt box. Type it: ${demo}`)
  }
}

/** The rows slide `i` takes at `columns`: its words, its view, the row under it, its demo key. */
export function slideRows(slides: readonly Slide[], i: number, columns: number, isMedium = false): number {
  const slide = slides[i]
  if (slide === undefined) return 0
  const isPast = (view: View) => isPastIntro(slides, view, i) && !OWN_VIEW.has(slide.view)
  const panelRows = isPast('kitchen') ? STICKER_SIZE.small.rows : isPast('mutants') ? PANEL_ROWS : 0
  const content =
    slide.view === 'mutant'
        ? mutantSlideRows(slide.body, columns, isMedium)
        : bodyRows(slide.body, columns, isMedium) + (slide.view ? VIEW_ROWS[slide.view] + (slide.body === '' ? 0 : 1) : 0)

  const caption = slide.caption === undefined ? 0 : 1 + bodyRows(slide.caption, columns, isMedium)

  // The line naming the mutants it kills, right under the slide's content.
  const kills = slide.kills !== undefined ? 1 : 0

  return content + caption + kills + (panelRows > 0 ? panelRows + 1 : 0) + (slide.demo !== undefined ? 1 : 0)
}

async function fitReport($: $, slides: readonly Slide[]): Promise<string> {
  const over: string[] = []

  for (const [i, slide] of slides.entries()) {
    const step = stepAt(slides, i)
    const files = await loadCode($, slide, step)
    const problems: string[] = []

    for (const block of blocks(slide.body)) {
      if (block.kind !== 'code') continue
      const lines = block.source ? files.get(codePath(demosDir($), step, block.source.file)) : undefined
      const { pieces, problem } = codePieces(block, lines)
      const longest = Math.max(0, ...pieces.flatMap(piece => piece.text.split('\n').map(line => line.length)))
      if (problem !== undefined) problems.push(`${block.source?.file} ${problem} in step ${step}`)
      if (longest + 4 > FIT.columns) problems.push(`a code line of ${longest} columns`)
    }
    const big = slideRows(slides, i, FIT.columns, true)
    const rows = big <= FIT.rows ? big : slideRows(slides, i, FIT.columns)
    if (rows > FIT.rows) problems.push(`${rows} rows`)
    if (problems.length > 0) over.push(`${slide.file}: ${problems.join(', ')}`)
  }

  return over.length === 0
    ? `All ${slides.length} slides fit ${FIT.columns}×${FIT.rows}, and their code is in the demo app.`
    : `Over ${FIT.columns}×${FIT.rows}, or code not found:\n${over.join('\n')}`
}

// ---- the demo app --------------------------------------------------------

async function readStep($: $): Promise<string> {
  try {
    return (await $.fs.read(`${demosDir($)}/noxrat/.step`)).trim()
  } catch {
    return ''
  }
}

async function moveToStep($: $, n: string, isFresh = false): Promise<void> {
  if (!isFresh && (await readStep($)) === n) {
    await update($, step, () => n)

    return
  }
  const argv = ['bun', 'step.ts', n, ...(isFresh ? ['--fresh'] : [])]
  const ran = await $.process.run(argv, { cwd: demosDir($) })

  if (ran.exitCode !== 0) {
    $.ui.toast(`talk: couldn't move the kitchen to step ${n}: ${ran.stderr.trim()}`)

    return
  }
  await update($, step, () => n)
}

/** The kitchen at a step: its hygiene rating is the step, 0 to 5. None before any step. */
export function kitchenAt(at: string): Kitchen | null {
  if (!/^\d+$/.test(at)) return null

  return { rating: Math.min(5, Number(at)) }
}

type RunnerEvent =
  | { type: 'start'; step: string; mutants: { id: number; name: string }[] }
  | { type: 'spawn'; id: number; name: string }
  | { type: 'result'; id: number; killedBy: string | null }
  | { type: 'done'; ms: number }
  | { type: 'none'; step: string }
  | { type: 'broken'; layer: string }

export function applyRunnerEvent(run: MutantRun, event: RunnerEvent): MutantRun {
  const setRow = (id: number, change: Partial<MutantRow>) => ({
    ...run,
    rows: run.rows.map(row => (row.id === id ? { ...row, ...change } : row)),
  })

  switch (event.type) {
    case 'start':
      return {
        ...run,
        step: event.step,
        rows: event.mutants.map(({ id, name }) => ({ id, name, status: 'waiting' as const })),
      }
    case 'spawn':
      return setRow(event.id, { status: 'alive' })
    case 'result':
      return setRow(
        event.id,
        event.killedBy === null
          ? { status: 'survived' }
          : { status: 'killed', killedBy: event.killedBy },
      )
    case 'done':
      return { ...run, ms: event.ms }
    case 'none':
      return { ...run, step: event.step, note: 'No mutants yet: every rule is tangled into one handler.' }
    case 'broken':
      return { ...run, note: `The kitchen fails ${layerName(event.layer)} before any mutant. Fix that first.` }
  }
}

/** One frame of every arena on screen, painted straight into its Raster. */
async function animate($: $): Promise<void> {
  rainbowTick++
  for (const [key, heading] of headings) {
    const frame = headingPicture(heading.text, heading.columns, rainbowTick)
    const painted = await $.ui.blit({ requestId: PANE, key, ...frame })

    if (painted.deny !== undefined) headings.delete(key)
  }
  if (battle !== null) {
    const painted = await $.ui.blit({ requestId: PANE, key: 'battle', ...battlePicture(battle, rainbowTick - battleStart) })

    if (painted.deny !== undefined) battle = null
  }
  if (portrait !== null && rainbowTick % 4 === 0) {
    const painted = await $.ui.blit({ requestId: PANE, key: 'portrait', ...portraitPicture(portrait, portraitFrame()) })

    if (painted.deny !== undefined) portrait = null
  }
  const run = lastRun
  if (arenas.size === 0 || run === null || run.rows.length === 0) return
  stepArena(run)

  for (const [id, at] of arenas) {
    const frame = arenaPicture(run, at.columns, at.rows)
    const painted = await $.ui.blit({ requestId: at.requestId, key: at.key, ...frame })

    if (painted.deny !== undefined) arenas.delete(id)
  }
}

/** A run replayed from the runner's events, as it has got so far. */
export function replay(log: string): MutantRun | null {
  const events = log
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as RunnerEvent)

  if (events[0]?.type !== 'start') return null
  const isOver = events.some(event => event.type === 'done' || event.type === 'broken')

  return {
    ...events.reduce(applyRunnerEvent, { step: '', rows: [], isRunning: true } as MutantRun),
    isRunning: !isOver,
  }
}

// mutate.ts logs its events to .noxrat/mutants.log as it goes, whoever ran it:
// so a run the agent starts with `bun run mutants` plays out on screen too.
async function pollMutants($: $): Promise<void> {
  if (isMutating) return
  try {
    const text = await $.fs.read(`${demosDir($)}/.noxrat/mutants.log`)

    if (text === lastLog) return
    lastLog = text
    const run = replay(text)
    if (run !== null) await update($, mutants, () => run)
  } catch {
    // No run yet, or caught mid-line: the next poll gets it.
  }
}

async function runMutants($: $): Promise<void> {
  if (isMutating) return
  isMutating = true
  const current = await readStep($)
  runners.clear()
  await update($, mutants, () => ({ step: current, rows: [], isRunning: true }))
  let buffer = ''

  try {
    const runner = $.process.spawn({ argv: ['bun', 'mutate.ts', '--json'], cwd: demosDir($) })

    for await (const chunk of runner) {
      if (chunk.stream !== 'stdout') continue
      buffer += chunk.text
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (line.trim() === '') continue
        const event = JSON.parse(line) as RunnerEvent
        await update($, mutants, run => (run ? applyRunnerEvent(run, event) : run))
      }
    }
  } catch (error) {
    $.ui.toast(`talk: the mutant run failed (${String(error)})`)
  } finally {
    isMutating = false
    await update($, mutants, run => (run ? { ...run, isRunning: false } : run))
    // The log now holds this same run; read it next poll as already seen.
    lastLog = await $.fs.read(`${demosDir($)}/.noxrat/mutants.log`).catch(() => lastLog)
  }
}

// ---- big type ------------------------------------------------------------
// The terminal has one text size, so headings are drawn: a 5×7 pixel font,
// two pixels to a cell with half blocks, so each line of big type is 4 rows.

const GLYPHS: Record<string, string> = {
  A: '.###.,#...#,#...#,#####,#...#,#...#,#...#',
  B: '####.,#...#,#...#,####.,#...#,#...#,####.',
  C: '.###.,#...#,#....,#....,#....,#...#,.###.',
  D: '####.,#...#,#...#,#...#,#...#,#...#,####.',
  E: '#####,#....,#....,####.,#....,#....,#####',
  F: '#####,#....,#....,####.,#....,#....,#....',
  G: '.###.,#...#,#....,#.###,#...#,#...#,.####',
  H: '#...#,#...#,#...#,#####,#...#,#...#,#...#',
  I: '###,.#.,.#.,.#.,.#.,.#.,###',
  J: '..###,...#.,...#.,...#.,...#.,#..#.,.##..',
  K: '#...#,#..#.,#.#..,##...,#.#..,#..#.,#...#',
  L: '#....,#....,#....,#....,#....,#....,#####',
  M: '#...#,##.##,#.#.#,#.#.#,#...#,#...#,#...#',
  N: '#...#,#...#,##..#,#.#.#,#..##,#...#,#...#',
  O: '.###.,#...#,#...#,#...#,#...#,#...#,.###.',
  P: '####.,#...#,#...#,####.,#....,#....,#....',
  Q: '.###.,#...#,#...#,#...#,#.#.#,#..#.,.##.#',
  R: '####.,#...#,#...#,####.,#.#..,#..#.,#...#',
  S: '.###.,#...#,#....,.###.,....#,#...#,.###.',
  T: '#####,..#..,..#..,..#..,..#..,..#..,..#..',
  U: '#...#,#...#,#...#,#...#,#...#,#...#,.###.',
  V: '#...#,#...#,#...#,#...#,#...#,.#.#.,..#..',
  W: '#...#,#...#,#...#,#.#.#,#.#.#,#.#.#,.#.#.',
  X: '#...#,#...#,.#.#.,..#..,.#.#.,#...#,#...#',
  Y: '#...#,#...#,.#.#.,..#..,..#..,..#..,..#..',
  Z: '#####,....#,...#.,..#..,.#...,#....,#####',
  '0': '.###.,#...#,#..##,#.#.#,##..#,#...#,.###.',
  '1': '..#..,.##..,..#..,..#..,..#..,..#..,.###.',
  '2': '.###.,#...#,....#,...#.,..#..,.#...,#####',
  '3': '#####,...#.,..#..,...#.,....#,#...#,.###.',
  '4': '...#.,..##.,.#.#.,#..#.,#####,...#.,...#.',
  '5': '#####,#....,####.,....#,....#,#...#,.###.',
  '6': '..##.,.#...,#....,####.,#...#,#...#,.###.',
  '7': '#####,....#,...#.,..#..,.#...,.#...,.#...',
  '8': '.###.,#...#,#...#,.###.,#...#,#...#,.###.',
  '9': '.###.,#...#,#...#,.####,....#,...#.,.##..',
  '.': '..,..,..,..,..,##,##',
  ',': '..,..,..,..,##,.#,#.',
  ':': '..,##,##,..,##,##,..',
  '!': '#,#,#,#,#,.,#',
  '?': '.###.,#...#,....#,...#.,..#..,.....,..#..',
  "'": '#,#,.,.,.,.,.',
  '"': '#.#,#.#,...,...,...,...,...',
  '-': '....,....,....,####,....,....,....',
  '/': '....#,...#.,...#.,..#..,.#...,.#...,#....',
  '#': '.#.#.,.#.#.,#####,.#.#.,#####,.#.#.,.#.#.',
  '(': '..#,.#.,#..,#..,#..,.#.,..#',
  ')': '#..,.#.,..#,..#,..#,.#.,#..',
  '…': '.....,.....,.....,.....,.....,.....,#.#.#',
  '→': '.....,..#..,...#.,#####,...#.,..#..,.....',
  '+': '.....,..#..,..#..,#####,..#..,..#..,.....',
  '=': '.....,.....,#####,.....,#####,.....,.....',
  '&': '.##..,#..#.,#.#..,.#...,#.#.#,#..#.,.##.#',
  '★': '..#..,.###.,#####,.###.,##.##,#...#,.....',
  ' ': '...,...,...,...,...,...,...',
}

/** The 7 pixel rows of `text`, glyphs a pixel apart; unknown characters dropped. */
function pixels(text: string): string[] {
  const rows = ['', '', '', '', '', '', '']
  const glyphs = [...text.toUpperCase()].flatMap(ch => GLYPHS[ch]?.split(',') ?? []).length
  let first = true

  for (const ch of text.toUpperCase()) {
    const glyph = GLYPHS[ch]?.split(',')

    if (glyph === undefined) continue
    for (let r = 0; r < 7; r++) rows[r] += (first ? '' : '.') + (glyph[r] ?? '')
    first = false
  }

  return glyphs === 0 ? [] : rows
}

/** Cells `text` takes as big type. */
export const bigWidth = (text: string): number => pixels(text)[0]?.length ?? 0

/** `text` as big type: 4 rows of half blocks. */
export function bigLine(text: string): string[] {
  const rows = pixels(text)

  if (rows.length === 0) return []
  const out: string[] = []

  for (let r = 0; r < 8; r += 2) {
    const top = rows[r] ?? ''
    const bottom = rows[r + 1] ?? ''
    out.push(
      [...top]
        .map((cell, i) => {
          const isTop = cell === '#'
          const isBottom = bottom[i] === '#'

          return isTop && isBottom ? '█' : isTop ? '▀' : isBottom ? '▄' : ' '
        })
        .join(''),
    )
  }

  return out
}

/** `text` wrapped into lines of big type that fit `columns`. */
export function bigLines(text: string, columns: number): string[] {
  const lines: string[] = []
  let line = ''

  for (const word of text.trim().split(/\s+/)) {
    const tried = line === '' ? word : `${line} ${word}`

    if (line !== '' && bigWidth(tried) > columns) {
      lines.push(line)
      line = word
    } else {
      line = tried
    }
  }
  if (line !== '') lines.push(line)

  return lines
}

// ---- the slide's own Markdown --------------------------------------------
// A small reading of Markdown, drawn for a room: headings and short quotes in
// big type, the rest bold, everything centred.

type Block =
  | { kind: 'heading' | 'quote' | 'cite' | 'bullet' | 'para'; text: string }
  | { kind: 'code'; text: string; language: string; source?: CodeSource; label?: string }

/**
 * Code read from the demo app itself, as a fence names it: ```ts src/core.ts:31-33,44-45
 * takes those lines from demos/steps/<the slide's step>/src/core.ts.
 */
type CodeSource = { file: string; ranges: [number, number][] }

export function parseSource(info: string): CodeSource | undefined {
  const [, file, spans] = /^(\S+?):([\d,-]+)$/.exec(info.trim()) ?? []
  if (file === undefined || spans === undefined) return undefined
  const ranges = spans.split(',').map(span => {
    const [a, b = a] = span.split('-').map(Number)
    return [a ?? 1, b ?? a ?? 1] as [number, number]
  })

  return ranges.every(([a, b]) => a >= 1 && b >= a) ? { file, ranges } : undefined
}

/**
 * A fence's info after its language: an optional label for the card's tab, then
 * an optional file reference. ```ts before, ```ts after src/core.ts:34-35
 */
export function parseFence(info: string): { label?: string; source?: CodeSource } {
  const words = info.trim().split(/\s+/).filter(Boolean)
  const source = words.length > 0 ? parseSource(words[words.length - 1] ?? '') : undefined
  const label = (source ? words.slice(0, -1) : words).join(' ')

  return { ...(label ? { label } : {}), ...(source ? { source } : {}) }
}

/** Quotes up to this long are drawn in big type. */
const BIG_QUOTE = 44

export function blocks(body: string): Block[] {
  const out: Block[] = []
  const lines = body.split('\n')
  let quote: string[] = []
  let para: string[] = []

  const flushPara = () => {
    if (para.length > 0) out.push({ kind: 'para', text: para.join(' ') })
    para = []
  }
  const flushQuote = () => {
    const paragraphs = quote
      .join('\n')
      .split(/\n\s*\n/)
      .map(p => p.replace(/\s*\n\s*/g, ' ').trim())
      .filter(Boolean)
    paragraphs.forEach((text, i) => out.push({ kind: i === 0 ? 'quote' : 'cite', text }))
    quote = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const fence = /^```(\w*)\s*(.*)$/.exec(line)

    if (fence) {
      flushPara()
      flushQuote()
      const code: string[] = []
      for (i++; i < lines.length && !(lines[i] ?? '').startsWith('```'); i++) code.push(lines[i] ?? '')
      out.push({ kind: 'code', text: code.join('\n'), language: fence[1] || 'text', ...parseFence(fence[2] ?? '') })
      continue
    }
    if (line.startsWith('>')) {
      flushPara()
      quote.push(line.replace(/^>\s?/, ''))
      continue
    }
    flushQuote()
    if (/^#+\s/.test(line)) {
      flushPara()
      out.push({ kind: 'heading', text: line.replace(/^#+\s+/, '') })
    } else if (/^[-*]\s/.test(line)) {
      flushPara()
      out.push({ kind: 'bullet', text: line.replace(/^[-*]\s+/, '') })
    } else if (line.trim() === '') {
      flushPara()
    } else {
      para.push(line.trim())
    }
  }
  flushPara()
  flushQuote()

  return out
}

const plain = (text: string) => text.replace(/\*\*|[*`]/g, '')
const isBigQuote = (text: string) => plain(text).length <= BIG_QUOTE

/** Rows a slide's body takes at `columns`, as drawn. */
/** A code card's rows: its tab, the frame, and the lines with a ⋮ between ranges. */
export function codeRows(block: Extract<Block, { kind: 'code' }>): number {
  if (block.source === undefined) return block.text.split('\n').length + 2 + (block.label ? 1 : 0)
  const lines = block.source.ranges.reduce((sum, [a, b]) => sum + b - a + 1, 0)

  return 1 + 2 + lines + block.source.ranges.length - 1
}

// The demo app's files, as code cards read them: path → lines, or null when missing.
type CodeFiles = ReadonlyMap<string, readonly string[] | null>
const codeFiles = new Map<string, readonly string[] | null>()

/** The step the kitchen is at on slide `i`: the last one a slide up to it moved to. */
export function stepAt(slides: readonly Slide[], i: number): string {
  for (let j = i; j >= 0; j--) {
    const at = slides[j]?.step
    if (at !== undefined) return at
  }

  return '0'
}

// The mutants' names, from demos/mutants.json: id → name. Read once, again on /talk reload.
let mutantNames: ReadonlyMap<number, string> | null = null

async function loadMutantNames($: $): Promise<ReadonlyMap<number, string>> {
  if (mutantNames !== null) return mutantNames
  try {
    const list = JSON.parse(await $.fs.read(`${demosDir($)}/mutants.json`)) as { id: number; name: string }[]
    mutantNames = new Map(list.map(({ id, name }) => [id, name]))
  } catch {
    mutantNames = new Map()
  }

  return mutantNames
}

/** The line naming the mutants a slide kills: their names when they fit `columns`, else their numbers. */
export function killsLine(kills: readonly number[], names: ReadonlyMap<number, string>, columns: number): string {
  const named = `Kills ${kills.map(id => `#${id} ${names.get(id) ?? ''}`.trim()).join(' · ')}`
  if (named.length <= columns) return named
  const ids = kills.map(id => `#${id}`)

  return `Kills ${ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}` : ids[0]}`
}

const codePath = (demos: string, step: string, file: string) => `${demos}/steps/${step}/${file}`

/** Reads every file the slide's code cards take lines from. */
async function loadCode($: $, slide: Slide, step: string): Promise<CodeFiles> {
  for (const block of blocks(slide.body)) {
    if (block.kind !== 'code' || block.source === undefined) continue
    const path = codePath(demosDir($), step, block.source.file)
    if (codeFiles.has(path)) continue
    try {
      codeFiles.set(path, (await $.fs.read(path)).split('\n'))
    } catch {
      codeFiles.set(path, null)
    }
  }

  return codeFiles
}

// The deck's pictures, as `picture:` names them: name → sprite, or null when missing.
const pictures = new Map<string, Sprite | null>()

async function loadPicture($: $, name: string): Promise<Sprite | null> {
  if (!pictures.has(name)) {
    try {
      pictures.set(name, JSON.parse(await $.fs.read(`${await findProject($)}/deck/pictures/${name}.json`)) as Sprite)
    } catch {
      pictures.set(name, null)
    }
  }

  return pictures.get(name) ?? null
}

/** The pieces of a card: each range's lines and first line number, or why there are none. */
export function codePieces(
  block: Extract<Block, { kind: 'code' }>,
  lines: readonly string[] | null | undefined,
): { pieces: { start?: number; text: string }[]; problem?: string } {
  const source = block.source
  if (source === undefined) return { pieces: [{ text: block.text }] }
  if (lines === undefined || lines === null) return { pieces: [{ text: block.text }], problem: 'not found' }
  const past = source.ranges.find(([, b]) => b > lines.length)
  if (past !== undefined) return { pieces: [{ text: block.text }], problem: `has no line ${past[1]}` }

  return { pieces: source.ranges.map(([a, b]) => ({ start: a, text: lines.slice(a - 1, b).join('\n') })) }
}

export function bodyRows(body: string, columns: number, isMedium = false): number {
  return blocks(body).reduce((sum, block, i) => {
    const gap = i === 0 ? 0 : 1
    const wrapped = (text: string) => Math.max(1, Math.ceil(plain(text).length / columns))

    switch (block.kind) {
      case 'heading':
        return sum + gap + 4 * bigLines(plain(block.text), columns).length
      case 'quote':
        return sum + gap + (isBigQuote(block.text) ? 4 * bigLines(plain(block.text), columns).length : wrapped(block.text))
      case 'code':
        return sum + gap + codeRows(block)
      default:
        return sum + gap + (block.kind === 'para' && isMedium ? mediumRows(block.text, columns) : wrapped(block.text))
    }
  }, 0)
}

const ACCENT = 'claude'

function bigType(ui: UI, text: string, columns: number, color: string) {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column" alignItems="center">
      {bigLines(plain(text), columns).map(line => (
        <Box flexDirection="column">
          {bigLine(line).map(row => (
            <Text color={color}>{row}</Text>
          ))}
        </Box>
      ))}
    </Box>
  )
}

/** A colour of the rainbow, `hue` in degrees: bright, a little soft, for a dark room. */
function rainbow(hue: number): number {
  const h = (((hue % 360) + 360) % 360) / 60
  const c = 0.9 * 0.7
  const x = c * (1 - Math.abs((h % 2) - 1))
  const m = 0.9 - c
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]
  const byte = (v: number) => Math.round((v + m) * 255)

  return (byte(r) << 16) | (byte(g) << 8) | byte(b)
}

/** Degrees the rainbow moves each frame (eight a second), and spreads across a pixel. */
const RAINBOW = { drift: 4, spread: 3 }

/**
 * A heading in big type as a picture, each column of pixels its own colour:
 * a rainbow across the words that drifts slowly as `tick` counts frames.
 */
export function headingPicture(text: string, columns: number, tick: number): Picture {
  const lines = bigLines(plain(text), columns)
  const width = Math.max(1, ...lines.map(line => bigWidth(line)))
  const canvas = new Canvas(width, lines.length * 4)

  lines.forEach((line, n) => {
    const rows = pixels(line)
    const left = Math.floor((width - bigWidth(line)) / 2)

    rows.forEach((row, y) => {
      ;[...row].forEach((ch, x) => {
        if (ch === '#') canvas.px(left + x, n * 8 + y, rainbow((left + x) * RAINBOW.spread - tick * RAINBOW.drift))
      })
    })
  })

  return picture(canvas)
}

// ---- medium type ---------------------------------------------------------
// Prose a room can read: a 3×5 font in half blocks, three rows a line, so a
// sentence fits on a slide where the 5×7 headings would take it all.

const MEDIUM: Record<string, string> = {
  A: '.#.,#.#,###,#.#,#.#',
  B: '##.,#.#,##.,#.#,##.',
  C: '.##,#..,#..,#..,.##',
  D: '##.,#.#,#.#,#.#,##.',
  E: '###,#..,##.,#..,###',
  F: '###,#..,##.,#..,#..',
  G: '.##,#..,#.#,#.#,.##',
  H: '#.#,#.#,###,#.#,#.#',
  I: '###,.#.,.#.,.#.,###',
  J: '..#,..#,..#,#.#,.#.',
  K: '#.#,#.#,##.,#.#,#.#',
  L: '#..,#..,#..,#..,###',
  M: '#.#,###,###,#.#,#.#',
  N: '###,#.#,#.#,#.#,#.#',
  O: '.#.,#.#,#.#,#.#,.#.',
  P: '##.,#.#,##.,#..,#..',
  Q: '.#.,#.#,#.#,###,.##',
  R: '##.,#.#,##.,#.#,#.#',
  S: '.##,#..,.#.,..#,##.',
  T: '###,.#.,.#.,.#.,.#.',
  U: '#.#,#.#,#.#,#.#,###',
  V: '#.#,#.#,#.#,#.#,.#.',
  W: '#.#,#.#,###,###,#.#',
  X: '#.#,#.#,.#.,#.#,#.#',
  Y: '#.#,#.#,.#.,.#.,.#.',
  Z: '###,..#,.#.,#..,###',
  0: '###,#.#,#.#,#.#,###',
  1: '.#.,##.,.#.,.#.,###',
  2: '##.,..#,.#.,#..,###',
  3: '##.,..#,.#.,..#,##.',
  4: '#.#,#.#,###,..#,..#',
  5: '###,#..,##.,..#,##.',
  6: '.##,#..,###,#.#,###',
  7: '###,..#,.#.,.#.,.#.',
  8: '###,#.#,###,#.#,###',
  9: '###,#.#,###,..#,##.',
  '.': '...,...,...,...,.#.',
  ',': '...,...,...,.#.,#..',
  '!': '.#.,.#.,.#.,...,.#.',
  '?': '##.,..#,.#.,...,.#.',
  "'": '.#.,.#.,...,...,...',
  '"': '#.#,#.#,...,...,...',
  '-': '...,...,###,...,...',
  ':': '...,.#.,...,.#.,...',
  ';': '...,.#.,...,.#.,#..',
  '(': '..#,.#.,.#.,.#.,..#',
  ')': '#..,.#.,.#.,.#.,#..',
  '/': '..#,..#,.#.,#..,#..',
  '…': '...,...,...,...,#.#',
  '→': '...,..#,###,..#,...',
  '=': '...,###,...,###,...',
  '+': '...,.#.,###,.#.,...',
  '>': '#..,.#.,..#,.#.,#..',
  '<': '..#,.#.,#..,.#.,..#',
  '*': '...,#.#,.#.,#.#,...',
  '%': '#.#,..#,.#.,#..,#.#',
  '&': '.#.,#.#,.#.,#.#,.##',
  '·': '...,...,.#.,...,...',
  '—': '...,...,###,...,...',
  '#': '#.#,###,#.#,###,#.#',
}
const MEDIUM_ALIAS: Record<string, string> = { '“': '"', '”': '"', '‘': "'", '’': "'", '–': '-', '≥': '>', '≤': '<' }

type Styled = { ch: string; isStrong: boolean; mark: number }

// Highlights, as on a hotdog: ketchup, then mustard, then ketchup again,
// counted across the slide so its second highlight is never the first's colour.
const KETCHUP = '#e03a2f'
const MUSTARD = '#ffc61a'
export const markColor = (n: number) => (n % 2 === 0 ? KETCHUP : MUSTARD)

/** The `**…**` parts of `text`, split out: odd parts are strong. */
const strongParts = (text: string) => text.replace(/(?<![*])[*](?![*])|`/g, '').split('**')

/** How many highlights `text` has. */
const markCount = (text: string) => Math.floor((strongParts(text).length - 1) / 2)

/** Prose as characters, each marked if it sat inside `**…**`, with which highlight it was. */
function styledChars(text: string): Styled[] {
  return strongParts(text).flatMap((part, i) =>
    [...part].map(ch => ({ ch, isStrong: i % 2 === 1, mark: Math.floor(i / 2) })),
  )
}

const advance = (ch: string) => (ch === ' ' ? 2 : 4)

/** Prose broken into medium-type lines of at most `columns`. */
export function mediumWrap(text: string, columns: number): Styled[][] {
  const words: Styled[][] = []
  let word: Styled[] = []
  for (const c of styledChars(text)) {
    if (c.ch === ' ') {
      if (word.length > 0) words.push(word)
      word = []
    } else word.push(c)
  }
  if (word.length > 0) words.push(word)
  const width = (line: Styled[]) => line.reduce((sum, c) => sum + advance(c.ch), 0) - 1
  const lines: Styled[][] = []
  let line: Styled[] = []

  for (const w of words) {
    const next = line.length === 0 ? w : [...line, { ch: ' ', isStrong: false, mark: 0 }, ...w]
    if (line.length > 0 && width(next) > columns) {
      lines.push(line)
      line = w
    } else line = next
  }
  if (line.length > 0) lines.push(line)

  return lines
}

export const mediumRows = (text: string, columns: number) => mediumWrap(text, columns).length * 3

const glyphOf = (ch: string) => {
  const key = (MEDIUM_ALIAS[ch] ?? ch).toUpperCase()

  return (MEDIUM[key] ?? '...,...,...,...,...').split(',')
}

/** Prose in medium type: each line three rows of half blocks, strong parts in ketchup or mustard. */
function mediumType(ui: UI, text: string, columns: number, first = 0) {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column" alignItems="center">
      {mediumWrap(text, columns).map(line =>
        [0, 1, 2].map(r => {
          const runs: { color?: string; text: string }[] = []
          for (const c of line) {
            const glyph = glyphOf(c.ch)
            const cells =
              c.ch === ' '
                ? '  '
                : [0, 1, 2]
                    .map(x => {
                      const top = glyph[2 * r]?.[x] === '#'
                      const bottom = glyph[2 * r + 1]?.[x] === '#'
                      return top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' '
                    })
                    .join('') + ' '
            const color = c.isStrong ? markColor(first + c.mark) : undefined
            const last = runs[runs.length - 1]
            if (last !== undefined && last.color === color) last.text += cells
            else runs.push({ ...(color ? { color } : {}), text: cells })
          }

          return (
            <Text>{runs.map(run => (run.color !== undefined ? <Text color={run.color}>{run.text}</Text> : run.text))}</Text>
          )
        }),
      )}
    </Box>
  )
}

/** One line of prose, `**strong**` parts in ketchup or mustard, from highlight `first` of the slide. */
function prose(ui: UI, text: string, extra: { dimColor?: boolean; italic?: boolean } = {}, first = 0) {
  const { Text } = ui

  return (
    <Text weight="bold" wrap="wrap" {...extra}>
      {strongParts(text).map((part, i) =>
        i % 2 === 1 ? <Text color={markColor(first + Math.floor(i / 2))}>{part}</Text> : part,
      )}
    </Text>
  )
}

/**
 * Code as a first-class element: a card framed in the accent colour, its
 * label and file's name on a tab, its lines numbered as they are in that file.
 */
function codeCard(ui: UI, block: Extract<Block, { kind: 'code' }>, top: number, columns: number, code: CodeContext) {
  const { Box, Code, Text } = ui
  const { step } = code
  const lines = block.source ? code.files.get(codePath(code.demos, step, block.source.file)) : undefined
  const { pieces, problem } = codePieces(block, lines)
  const widest = Math.max(1, ...pieces.flatMap(piece => piece.text.split('\n').map(line => line.length)))
  const last = block.source ? Math.max(...block.source.ranges.map(([, b]) => b)) : 0
  const gutter = problem === undefined && block.source ? String(last).length + 3 : 0
  const width = Math.min(columns, widest + gutter + 4)

  return (
    <Box marginTop={top} flexDirection="column" width={width}>
      {(block.source !== undefined || block.label !== undefined) && (
        <Text wrap="truncate-end">
          <Text weight="bold" color="#111111" backgroundColor={ACCENT}>
            {` ${[block.label, block.source?.file].filter(Boolean).join(' · ')} `}
          </Text>
          {problem !== undefined && <Text color="error">{`  ${problem} in step ${step}`}</Text>}
        </Text>
      )}
      <Box borderStyle="round" borderColor={ACCENT} flexDirection="column" paddingX={1}>
        {pieces.map((piece, j) => (
          <Box flexDirection="column">
            {j > 0 && <Text dimColor>{' '.repeat(Math.max(0, gutter - 2))}⋮</Text>}
            {block.language === 'diff' ? (
              // A diff reads at a glance: what goes in red, what comes in green.
              piece.text.split('\n').map(line => (
                <Text
                  wrap="truncate-end"
                  {...(line.startsWith('-') ? { color: 'error' } : line.startsWith('+') ? { color: 'success' } : {})}
                >
                  {line}
                </Text>
              ))
            ) : (
              <Code
                source={piece.text}
                language={block.language}
                wrap="truncate-end"
                {...(piece.start !== undefined && problem === undefined ? { startLine: piece.start } : {})}
              />
            )}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

/** What a code card reads: the files loaded, the slide's step, and where demos/ is. */
type CodeContext = { files: CodeFiles; step: string; demos: string; Raster?: RasterElement; isMedium?: boolean }

/** The key of a slide's `n`th heading picture, which the rainbow repaints. */
const headingKey = (n: number) => `heading-${n}`

function drawBlock(ui: UI, block: Block, top: number, columns: number, code?: CodeContext, n = 0, first = 0) {
  const { Box, Code } = ui

  switch (block.kind) {
    case 'heading': {
      const Raster = code?.Raster

      return (
        <Box marginTop={top} flexDirection="column" alignItems="center">
          {Raster !== undefined ? (
            <Raster key={headingKey(n)} {...headingPicture(block.text, columns, rainbowTick)} />
          ) : (
            bigType(ui, block.text, columns, ACCENT)
          )}
        </Box>
      )
    }
    case 'quote':
      return (
        <Box marginTop={top} flexDirection="column" alignItems="center">
          {isBigQuote(block.text) ? bigType(ui, block.text, columns, 'text') : prose(ui, `“${block.text}”`, {}, first)}
        </Box>
      )
    case 'cite':
      return (
        <Box marginTop={top} flexDirection="column" alignItems="center">
          {prose(ui, block.text, { dimColor: true, italic: true }, first)}
        </Box>
      )
    case 'code':
      return code !== undefined ? (
        codeCard(ui, block, top, columns, code)
      ) : (
        <Box marginTop={top} flexDirection="column">
          <Code source={block.text} language={block.language} />
        </Box>
      )
    default:
      return (
        <Box marginTop={top} flexDirection="column" alignItems="center">
          {block.kind === 'para' && code?.isMedium === true
            ? mediumType(ui, block.text, columns, first)
            : prose(ui, block.text, {}, first)}
        </Box>
      )
  }
}

function slideBody(ui: UI, body: string, columns: number, code?: CodeContext, firstMark = 0) {
  const { Box, Text } = ui
  const all = blocks(body)
  const out = []
  // The slide's highlights so far: each takes the next of ketchup and mustard.
  let marks = firstMark
  const counted = (block: Block) => (block.kind === 'code' || block.kind === 'heading' ? 0 : markCount(block.text))

  for (let i = 0; i < all.length; i++) {
    const block = all[i]
    const top = i === 0 ? 0 : 1

    if (block === undefined) continue
    if (block.kind !== 'bullet') {
      const n = all.slice(0, i).filter(b => b.kind === 'heading').length
      out.push(drawBlock(ui, block, top, columns, code, n, marks))
      marks += counted(block)
      continue
    }
    // A run of bullets reads as one left-aligned list, centred as a whole.
    const list: Block[] = []
    while (all[i]?.kind === 'bullet') list.push(all[i++] as Block)
    i--
    out.push(
      <Box marginTop={top} flexDirection="column">
        {list.map((item, j) => {
          const first = marks
          marks += counted(item)

          return (
            <Box marginTop={j === 0 ? 0 : 1} flexDirection="row">
              <Text weight="bold" color={ACCENT}>
                {'▸ '}
              </Text>
              {prose(ui, item.text, {}, first)}
            </Box>
          )
        })}
      </Box>,
    )
  }

  return out
}

// ---- the views -----------------------------------------------------------

/** The hygiene sticker as text, for surfaces that draw no pictures. */
function stickerText(ui: UI, k: Kitchen, isDim = false) {
  const { Box, Text } = ui
  const now = score(k.rating)
  const digits = [0, 1, 2, 3, 4, 5].map(d => (d === now ? `[${d}]` : ` ${d} `)).join('')

  return (
    <Box flexDirection="column" alignItems="center">
      <Text weight="bold">FOOD HYGIENE RATING</Text>
      <Text weight="bold">{digits}</Text>
      <Text dimColor={isDim}>{HYGIENE_WORDS[now] ?? ''}</Text>
    </Box>
  )
}

/** The kitchen's slide view: its hygiene rating, as the sticker in its window. */
function kitchenView(ui: UI, k: Kitchen | null, Raster?: RasterElement) {
  const { Text } = ui

  if (k === null) {
    return <Text weight="bold">The kitchen is closed. Open it with /talk restart</Text>
  }

  return Raster !== undefined ? <Raster key="hygiene" {...stickerPicture(k.rating, 'big')} /> : stickerText(ui, k)
}

/** What the audience calls the layer that killed a mutant. */
const layerName = (killedBy: string | undefined) =>
  LAYERS.find(layer => layer.kills === killedBy)?.name.toLowerCase() ?? killedBy ?? ''

const layerColor = (killedBy: string | undefined) =>
  LAYERS.find(layer => layer.kills === killedBy)?.color

function mutantTile(ui: UI, row: MutantRow, width: number) {
  const { Box, Text } = ui
  const look =
    row.status === 'killed'
      ? { bg: layerColor(row.killedBy) ?? '#cccccc', fg: '#111111', label: layerName(row.killedBy).split(' ')[0] ?? '' }
      : row.status === 'survived'
        ? { bg: '#d94848', fg: '#ffffff', label: 'ALIVE' }
        : row.status === 'alive'
          ? { bg: '#555555', fg: '#ffffff', label: '…' }
          : { bg: '#2a2a2a', fg: '#777777', label: '' }
  const cell = (text: string) => center(text, width)

  return (
    <Box flexDirection="column">
      <Text backgroundColor={look.bg}>{cell('')}</Text>
      <Text weight="bold" color={look.fg} backgroundColor={look.bg}>
        {cell(`#${row.id}`)}
      </Text>
      <Text weight="bold" color={look.fg} backgroundColor={look.bg}>
        {cell(look.label)}
      </Text>
      <Text backgroundColor={look.bg}>{cell('')}</Text>
    </Box>
  )
}

function mutantsView(ui: UI, run: MutantRun | null, columns: number, Raster?: RasterElement) {
  const { Box, Text } = ui

  if (run === null) {
    return <Text weight="bold">Press r to spawn the mutants.</Text>
  }
  if (run.note !== undefined) {
    return <Text weight="bold">{run.note}</Text>
  }
  const killed = run.rows.filter(row => row.status === 'killed').length
  const survivors = run.rows.filter(row => row.status === 'survived').length
  const latest = [...run.rows].reverse().find(row => row.status !== 'waiting')
  const tile = Math.max(5, Math.min(10, Math.floor((columns - (run.rows.length - 1)) / Math.max(1, run.rows.length))))
  const caption = latest
    ? `${latest.status === 'killed' ? '💀' : '🧟'} #${latest.id} ${latest.name}${
        latest.status === 'killed' ? ` · ${layerName(latest.killedBy)}` : latest.status === 'survived' ? ' · SURVIVED' : ''
      }`
    : 'spawning mutants…'
  const summary = `${killed}/${run.rows.length}`
  const detail = run.isRunning
    ? 'killed so far'
    : `killed${survivors > 0 ? ` · ${survivors} survived` : ''}${run.ms !== undefined ? ` · ${(run.ms / 1000).toFixed(1)}s` : ''}`

  return (
    <Box flexDirection="column" alignItems="center">
      {Raster !== undefined && run.rows.length > 0 ? (
        <Raster key="arena" {...arenaPicture(run, arenaColumns(columns))} />
      ) : (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} justifyContent="center">
          {run.rows.map(row => mutantTile(ui, row, tile))}
        </Box>
      )}
      <Box marginTop={1}>
        <Text weight="bold" wrap="truncate-end">
          {caption}
        </Text>
      </Box>
      <Box marginTop={1} flexDirection="row" alignItems="flex-end" gap={2}>
        {bigType(ui, summary, columns, survivors > 0 && !run.isRunning ? 'warning' : 'success')}
        <Text weight="bold">{detail}</Text>
      </Box>
    </Box>
  )
}

// Once introduced, the hygiene rating and the mutants stay on screen: a row
// under every later slide, and a band above the prompt in the chat.
const PANEL_ROWS = 5
/** Slides whose own view is big enough that they go without the panel. */
const OWN_VIEW: ReadonlySet<View | undefined> = new Set([
  'kitchen',
  'mutants',
  'logo',
  'tarxon',
  'mutant',
  'picture',
  'battle',
  'lifecycle',
  'pyramid',
])

/** Index of the first slide with this view, or -1. A slide that runs the mutants introduces them too. */
const introducedAt = (slides: readonly Slide[], view: View) =>
  slides.findIndex(slide => slide.view === view || (view === 'mutants' && slide.runsMutants === true))

/**
 * Whether slide `i` comes after the slide that introduced `view`. In the chat,
 * from that slide on; and a slide that runs the mutants without their view
 * shows them along its own bottom.
 */
function isPastIntro(slides: readonly Slide[], view: View, i: number, isChat = false): boolean {
  const first = introducedAt(slides, view)
  if (first < 0) return false

  return i > first || (i === first && (isChat || (view === 'mutants' && slides[i]?.view !== 'mutants')))
}

function tallyOf(run: MutantRun) {
  const killed = run.rows.filter(row => row.status === 'killed').length
  const survivors = run.rows.filter(row => row.status === 'survived').length

  return {
    tally: `${killed}/${run.rows.length}`,
    label: run.isRunning ? 'killing…' : survivors > 0 ? `${survivors} alive` : 'all dead',
    color: survivors > 0 && !run.isRunning ? 'warning' : 'success',
  }
}

const tallySides = (run: MutantRun) => {
  const { tally, label } = tallyOf(run)
  const words = Math.max(label.length, 'mutants'.length)

  return { big: bigWidth(tally) + words + 4, small: Math.max(words, tally.length) + 2 }
}

/** Room enough for a skull apiece, and the living above them. */
const arenaNeeds = (run: MutantRun) => GRAVE_STEP * run.rows.length + 2

/** The tally goes in big type only when the arena still has room for every skull. */
const isBigTally = (run: MutantRun, room: number) => room - tallySides(run).big >= arenaNeeds(run)

/** How wide the mutants' arena is, beside its tally, in `room` columns. */
export function stripColumns(run: MutantRun, room: number): number {
  const side = isBigTally(run, room) ? tallySides(run).big : tallySides(run).small

  return Math.max(20, Math.min(WORLD.columns, room - side))
}

function mutantStrip(ui: UI, run: MutantRun, room: number, Raster: RasterElement | undefined, key: string) {
  const { Box, Text } = ui
  const { tally, label, color } = tallyOf(run)
  const words = (
    <Box flexDirection="column" justifyContent="flex-end">
      {!isBigTally(run, room) && (
        <Text weight="bold" color={color}>
          {tally}
        </Text>
      )}
      <Text dimColor>mutants</Text>
      <Text weight="bold" color={color}>
        {label}
      </Text>
    </Box>
  )
  const big = isBigTally(run, room) && (
    <Box flexDirection="column">
      {bigLine(tally).map(row => (
        <Text color={color}>{row}</Text>
      ))}
    </Box>
  )

  if (Raster === undefined) {
    const marks = run.rows
      .map(row => (row.status === 'killed' ? '💀' : row.status === 'survived' ? '🧟' : row.status === 'alive' ? '👾' : '·'))
      .join(' ')

    return (
      <Box flexDirection="row" gap={2} alignItems="flex-end">
        <Text>{marks}</Text>
        {big}
        {words}
      </Box>
    )
  }

  return (
    <Box flexDirection="row" gap={2} alignItems="flex-end">
      <Raster key={key} {...arenaPicture(run, stripColumns(run, room), PANEL_ROWS)} />
      {big}
      {words}
    </Box>
  )
}

/** Room left for the mutants beside the corner's hygiene sticker. */
export const mutantsRoom = (hasKitchen: boolean, columns: number) =>
  hasKitchen ? Math.max(30, columns - STICKER_SIZE.small.columns - 3) : columns

/** The mutants along the bottom, the hygiene sticker in the corner. */
function panel(
  ui: UI,
  k: Kitchen | null,
  run: MutantRun | null,
  columns: number,
  Raster: RasterElement | undefined,
  key: string,
) {
  const { Box } = ui

  return (
    <Box flexDirection="row" gap={3} justifyContent="center" alignItems="flex-end">
      {run !== null && mutantStrip(ui, run, mutantsRoom(k !== null, columns), Raster, key)}
      {k !== null &&
        (Raster !== undefined ? (
          <Raster key={`${key}-hygiene`} {...stickerPicture(k.rating, 'small')} />
        ) : (
          stickerText(ui, k, true)
        ))}
    </Box>
  )
}

/** What the panel shows at slide `i`: each part once its slide has been. */
async function panelParts($: $, i: number, isChat: boolean) {
  const slides = await read($, deck)
  const k = kitchenAt(await read($, step))
  const run = await read($, mutants)
  const isPast = (view: View) => isPastIntro(slides, view, i, isChat)

  return {
    k: k !== null && isPast('kitchen') ? k : null,
    run: run !== null && run.rows.length > 0 && isPast('mutants') ? run : null,
  }
}

const center = (text: string, width: number) => {
  const left = Math.max(0, Math.floor((width - text.length) / 2))

  return ' '.repeat(left) + text + ' '.repeat(Math.max(0, width - text.length - left))
}

// An order's life, as the core has it: the command above each arrow moves
// the ticket on to the state it points at.
const LIFECYCLE = [
  { command: 'place', state: 'placed' },
  { command: 'grill', state: 'grilling' },
  { command: 'serve', state: 'served' },
] as const

function lifecycleView(ui: UI) {
  const { Box, Text } = ui
  // Three rows, as tall as a state's box, so the arrow meets its middle.
  const arrow = (command: string) => (
    <Box flexDirection="column" alignItems="center">
      <Text weight="bold" color={MUSTARD}>
        {command}
      </Text>
      <Text>{`${'─'.repeat(command.length + 3)}▶`}</Text>
      <Text> </Text>
    </Box>
  )

  return (
    <Box flexDirection="row" alignItems="center" justifyContent="center">
      {LIFECYCLE.map(step => (
        <Box flexDirection="row" alignItems="center">
          {arrow(step.command)}
          <Box borderStyle="round" borderColor={MUSTARD} paddingX={1}>
            <Text weight="bold">{step.state}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

// The decider: a command in, the events it decides out. The top row is the
// pattern, the row under it the kitchen's own.
const DECIDER = [
  { command: 'command', events: 'events', color: undefined },
  { command: 'grill', events: 'grilled', color: MUSTARD },
] as const

function deciderView(ui: UI) {
  const { Box, Text } = ui
  const widest = (key: 'command' | 'events') => Math.max(...DECIDER.map(row => row[key].length))
  // A word in a round box, every row's box as wide, so the arrows line up.
  const box = (word: string, width: number, color: string | undefined) => (
    <Box borderStyle="round" borderColor={color} paddingX={1} width={width + 4} justifyContent="center">
      <Text weight="bold" color={color}>
        {word}
      </Text>
    </Box>
  )

  return (
    <Box flexDirection="column" alignItems="center" gap={1}>
      {DECIDER.map(row => (
        <Box flexDirection="row" alignItems="center">
          <Text weight="bold">decide(</Text>
          {box(row.command, widest('command'), row.color)}
          <Text weight="bold">{') ───▶ '}</Text>
          {box(row.events, widest('events'), row.color)}
        </Box>
      ))}
    </Box>
  )
}

// Functional core, imperative shell: two discs, one inside the other, each
// with a line out to its name and what lives there.
const ONION = {
  shell: { name: 'imperative shell', says: 'shell.ts · requests, clock, store', color: '#3f6f9a' },
  core: { name: 'functional core', says: 'core.ts · the rules: pure, no I/O', color: LAYERS[0].color },
  line: MUSTARD,
  says: '#8f8f8f',
} as const

export function architecturePicture(): Picture {
  const canvas = new Canvas(64, VIEW_ROWS.architecture)
  // Pixels are about square (two to a cell, one above the other).
  const [cx, cy, outer, inner] = [12, 11.5, 11.6, 5.6]
  for (let y = 0; y < canvas.rows * 2; y++) {
    for (let x = 0; x < 25; x++) {
      const d = Math.hypot(x - cx, y - cy)
      if (d <= outer) canvas.px(x, y, hex(d <= inner ? ONION.core.color : ONION.shell.color))
    }
  }
  // A dot in each disc, a line out to the right, the name, and under it what's there.
  const label = (row: number, from: number, { name, says }: { name: string; says: string }) => {
    canvas.write(from, row, '●', hex(ONION.line))
    canvas.write(from + 1, row, '─'.repeat(28 - from), hex(ONION.line))
    canvas.write(30, row, name, DEFAULT)
    canvas.write(30, row + 1, says, hex(ONION.says))
  }
  label(3, 18, ONION.shell)
  label(7, 12, ONION.core)

  return picture(canvas)
}

/** The architecture where there are no pixels: the shell, the core inside it. */
function architectureText(ui: UI) {
  const { Box, Text } = ui

  return (
    <Box borderStyle="round" borderColor={ONION.shell.color} flexDirection="column" paddingX={2} paddingY={1}>
      <Text weight="bold">{`${ONION.shell.name}  ·  ${ONION.shell.says}`}</Text>
      <Box borderStyle="round" borderColor={ONION.core.color} marginTop={1} paddingX={2}>
        <Text weight="bold">{`${ONION.core.name}  ·  ${ONION.core.says}`}</Text>
      </Box>
    </Box>
  )
}

function pyramidView(ui: UI, current: string, run: MutantRun | null, columns: number, Raster?: RasterElement) {
  const { Box, Text } = ui
  const at = Number.parseInt(current, 10) || 0
  const counted = run !== null && !run.isRunning && run.step === current ? run : null

  if (Raster !== undefined) {
    return <Raster key="pyramid" {...pyramidPicture(at, counted, columns)} />
  }
  const label = (layer: (typeof LAYERS)[number]) => {
    const name = layer.name.toUpperCase()

    if (at < layer.step) return name
    if (layer.kills === null) {
      return counted?.ms !== undefined ? `${name}  ·  all checks: ${(counted.ms / 1000).toFixed(1)}s` : name
    }
    const kills = counted?.rows.filter(row => row.killedBy === layer.kills).length

    return kills === undefined ? name : `${name}  ·  ${kills} 💀`
  }
  const bottom = Math.max(40, Math.min(columns - 2, 110))
  const top = Math.round(bottom * 0.4)

  return (
    <Box flexDirection="column" alignItems="center">
      {[...LAYERS].reverse().map((layer, i) => {
        const width = Math.round(top + ((bottom - top) * i) / (LAYERS.length - 1))
        const isLit = at >= layer.step
        const bg = isLit ? layer.color : '#2a2a2a'
        const fg = isLit ? '#111111' : '#777777'

        return (
          <Box flexDirection="column" alignItems="center" marginBottom={i < LAYERS.length - 1 ? 1 : 0}>
            <Text backgroundColor={bg}>{center('', width)}</Text>
            <Text weight="bold" color={fg} backgroundColor={bg}>
              {center(label(layer), width)}
            </Text>
            <Text backgroundColor={bg}>{center('', width)}</Text>
          </Box>
        )
      })}
    </Box>
  )
}

// ---- pixels ----------------------------------------------------------------
// The terminal's Raster: a grid of cells, each drawn here as two pixels with
// half blocks, so pictures are 8-bit and twice as tall as they are rows.

const NONE = -1
const DEFAULT = 0x01000000
const hex = (color: string) => Number.parseInt(color.replace('#', ''), 16)
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(bytes: Uint8Array): string {
  let out = ''

  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const n = (a << 16) | (b << 8) | c
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '='
    out += i + 2 < bytes.length ? B64[n & 63]! : '='
  }

  return out
}

type Glyph = { code: number; fg: number; bg: number }

class Canvas {
  readonly pixels: Int32Array
  readonly glyphs = new Map<number, Glyph>()

  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    this.pixels = new Int32Array(columns * rows * 2).fill(NONE)
  }

  px(x: number, y: number, color: number): void {
    const cx = Math.round(x)
    const cy = Math.round(y)

    if (cx >= 0 && cx < this.columns && cy >= 0 && cy < this.rows * 2) {
      this.pixels[cy * this.columns + cx] = color
    }
  }

  /** Pixel art: one character a pixel, `.` for none, `palette` for the rest. */
  sprite(x: number, y: number, art: readonly string[], palette: Record<string, number>): void {
    art.forEach((line, dy) => {
      ;[...line].forEach((ch, dx) => {
        const color = palette[ch]
        if (color !== undefined) this.px(x + dx, y + dy, color)
      })
    })
  }

  /** ASCII text over the pixels, on the colour of the pixels beneath it. */
  write(x: number, row: number, text: string, fg: number, bg?: number): void {
    ;[...text].forEach((ch, i) => {
      const cx = Math.round(x) + i
      if (cx < 0 || cx >= this.columns || row < 0 || row >= this.rows) return
      const under = this.pixels[row * 2 * this.columns + cx] ?? NONE
      this.glyphs.set(row * this.columns + cx, {
        code: ch.codePointAt(0) ?? 32,
        fg,
        bg: bg ?? (under === NONE ? DEFAULT : under),
      })
    })
  }

  cells(): string {
    const words = new Uint32Array(this.columns * this.rows * 3)

    for (let row = 0; row < this.rows; row++) {
      for (let x = 0; x < this.columns; x++) {
        const i = row * this.columns + x
        const glyph = this.glyphs.get(i)
        const top = this.pixels[row * 2 * this.columns + x] ?? NONE
        const bottom = this.pixels[(row * 2 + 1) * this.columns + x] ?? NONE
        const [code, fg, bg] = glyph
          ? [glyph.code, glyph.fg, glyph.bg]
          : top === NONE && bottom === NONE
            ? [32, DEFAULT, DEFAULT]
            : top === bottom
              ? [0x2588, top, DEFAULT]
              : top === NONE
                ? [0x2584, bottom, DEFAULT]
                : bottom === NONE
                  ? [0x2580, top, DEFAULT]
                  : [0x2580, top, bottom]
        words.set([code, fg, bg], i * 3)
      }
    }

    return toBase64(new Uint8Array(words.buffer))
  }
}

type Picture = { columns: number; rows: number; cells: string }
const picture = (canvas: Canvas): Picture => ({ columns: canvas.columns, rows: canvas.rows, cells: canvas.cells() })

// The Noxrat Hotdogs logo, 36×34 pixels.
const LOGO = [
  '...........KKKWKKKKWKKK.............',
  '......KKK..KWWWWWWWWWWK..KKK........',
  '....KKYYYKKKWWWWWWWWWWKKKYYYKK......',
  '...KYYYYYYYKWWWWWWWWWWKYYYYYYYK.....',
  '..KYYYPPPYYKWWWWWWWWWWKYYPPPYYYK....',
  '..KYYPPPPPYKWWWWWWWWWWKYPPPPPYYK....',
  '.KYYPPPPPPPKGGGGGGGGGGKPPPPPPPYYK...',
  '.KYYPPPPPPKKKKKKKKKKKKKKPPPPPPYYK...',
  '.KYYPPPPPKYYYYYYYYYYYYYYKPPPPPYYK...',
  '..KYYPPPKYYYYYYYYYYYYYYYYKPPPYYK.K..',
  '..KYYYPPKYYYYWKYYYYWKYYYYKPPYYYKKPK.',
  '...KYYYKKYYYYKKYYYYKKYYYYYKYYYK..KPK',
  '....KKYKYYYYYKKYYYYKKYYYYYYYYKK..KPK',
  '......KKKYYYYYYYYYYYYYYYYYYYYPPK.KPK',
  '.KKKKKKKKYYYYYYYYYYYYYYYYYYYYPPKKPK.',
  'KBBBBBBBBBBYYYYYYYYYYYYKYYYYYYK.KPK.',
  'SSMSSMSSMSSYYYYYYYYYYYYYKKKKYK...KPK',
  'SMSSMSSMSSYYYYYYYYYYYYyYYYK.K....KPK',
  'SSSSSSSSSSYYYWWRWWRWWWWWWK......KPK.',
  'KBBBBBBBBBBYWWWWRRWRWWWWWK.......K..',
  '.KKKKKKKKKWWWWWRWWRWWWWWWK..........',
  '.KKKKKKKKKWWWWWWWWWWWWWWWKKKKKKKKKK.',
  'KccccccccccccccccccccccccccccccccccK',
  'KCCKCCKCCKKCCKCCKCKKKCCCKKCCKKKKCCCK',
  'KCCKKCKCKCCKCKCCKCKCCKCKCCKCCKKCCCCK',
  'KCCKCKKCKCCKCCKKCCKKKCCKKKKCCKKCCCCK',
  'KCCKCCKCKCCKCKCCKCKCKCCKCCKCCKKCCCCK',
  'KCCKCCKCCKKCCKCCKCKCCKCKCCKCCKKCCCCK',
  'KCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCK',
  'KccccccccccccccccccccccccccccccccccK',
  '.KKKKKDDDKKKKKKKKKKKKKKKKKKDDDKKKKK.',
  '....KDDGDDK..............KDDGDDK....',
  '.....KDDDK................KDDDK.....',
  '......KDK..................KDK......',
]
const LOGO_PALETTE: Record<string, number> = {
  K: hex('#1a1a1a'),
  Y: hex('#f5c518'),
  y: hex('#d2a00a'),
  P: hex('#f28ca0'),
  W: hex('#ffffff'),
  R: hex('#d62828'),
  B: hex('#e9a23b'),
  S: hex('#b03c14'),
  M: hex('#ffd60a'),
  C: hex('#f7b801'),
  c: hex('#c88c00'),
  G: hex('#8d99ae'),
  D: hex('#2b2d42'),
}

export function logoPicture(): Picture {
  const canvas = new Canvas(LOGO[0]?.length ?? 0, Math.ceil(LOGO.length / 2))
  canvas.sprite(0, 0, LOGO, LOGO_PALETTE)

  return picture(canvas)
}

// Tarxon Hotdogs, the competition: a devil of a sausage, 36×34 pixels.
const TARXON = [
  '.........KK..............KK.........',
  '........KHHK............KHHK........',
  '.........KHHK...KKKK...KHHK.........',
  '.........KHHK.KKSSSSKK.KHHK.........',
  '..........KHHKSSSSSSSSKHHK..........',
  '..........KHHssssSSSSSSHHK..........',
  '...........KKssssSSSSSSKK...........',
  '...........KSSSSSSSSSSSSK...........',
  '........KKKKKKSSSSSSSSKKKKKKK.......',
  '.......KBBBSKKKKSSSSKKKKSBBBBK......',
  '......KBBBBSSSKKKSSKKKSSSBBBBBK.....',
  '.....KBBBBBSSEEEKSSKEEESSBBBBBBK....',
  '.....KBBBbbSSERESSSSERESSBbbBBBK....',
  '....KBBBbbbSSSSSSSSSSSSSSbbbbBBBK...',
  '....KBBbbbSSSSSSSSSSSSSSSSbbbbBBK...',
  '....KBBbbbbSSSSSSSSSSSSSSbbbbbBBK...',
  '....KBBbbbbSSKKKKKKKKKKSSbbbbbBBK...',
  '...KBBBbbbbSKKWKKWWKKWKKSbbbbbBBBK..',
  '....KBbbbbbSSKWKKKKKKWKSSbbbbbbBK...',
  '....KBBbbbbSSSSKKKKKKSSSSbbbbbBBK...',
  '....KBBbbbbbSSSSSSSSSSSSbbbbbbBBK...',
  '....KBBbbbbbSSSSSSSSSSSSbbbbbbBBK...',
  '.....KBbbbbbMSMSMSMSMSMBMbbbbbBK....',
  '.....KBBbbbMBMSMSMSMSMSMBbbbbBBK....',
  '......KBBbbBBKSSSSSSSSKKBBbbBBK.....',
  '.......KBBBBK.KKSSSSKK..KBBBBK......',
  'KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK',
  'KDDDDDKKDDDKKDDDDKKDKKKDKKDDDKKDKKKD',
  'KKKDKKKDKKKDKDKKKDKDKKKDKDKKKDKDDKKD',
  'KKKDKKKDKKKDKDKKKDKKDKDKKDKKKDKDKDKD',
  'KKKDKKKDDDDDKDDDDKKKKDKKKDKKKDKDKKDD',
  'KKKDKKKDKKKDKDKDKKKKDKDKKDKKKDKDKKKD',
  'KKKDKKKDKKKDKDKKDKKDKKKDKDKKKDKDKKKD',
  'KKKDKKKDKKKDKDKKKDKDKKKDKKDDDKKDKKKD',
]
const TARXON_PALETTE: Record<string, number> = {
  K: hex('#140e12'),
  H: hex('#e01e37'),
  S: hex('#9b1b30'),
  s: hex('#c9415a'),
  B: hex('#7a5230'),
  b: hex('#543822'),
  E: hex('#ffe600'),
  R: hex('#ff2020'),
  W: hex('#ffffff'),
  M: hex('#9acd32'),
  D: hex('#e01e37'),
}


export function tarxonPicture(): Picture {
  const canvas = new Canvas(TARXON[0]?.length ?? 0, Math.ceil(TARXON.length / 2))
  canvas.sprite(0, 0, TARXON, TARXON_PALETTE)

  return picture(canvas)
}

/** A picture from deck/pictures/, as tools/pixelate.ts wrote it. */
export function spritePicture(sprite: Sprite): Picture {
  const canvas = new Canvas(sprite.art[0]?.length ?? 0, Math.ceil(sprite.art.length / 2))
  const palette = Object.fromEntries(Object.entries(sprite.palette).map(([ch, color]) => [ch, hex(color)]))
  canvas.sprite(0, 0, sprite.art, palette)
  for (const { x, row, text, color, background } of sprite.text ?? []) {
    canvas.write(x, row, text, hex(color), background === undefined ? undefined : hex(background))
  }

  return picture(canvas)
}

// ---- the battle ------------------------------------------------------------
// A turn-based monster battle, eight frames a second: a flash, the two
// fighters slide in on their platforms, then take turns, the text box typing
// what happens. Each of POCOCK's attacks flies at LUKE and stops on a shield
// in the colour of the pyramid layer that blocks it; the layer hits back.

export const BATTLE = { me: 'LUKE', foe: 'POCOCK', level: 99 }

type Beat = {
  say: string
  ticks: number
  by?: 'me' | 'foe'
  hit?: number
  /** An attack's colour: a shot flies from the foe at LUKE. */
  shot?: string
  /** The blocking layer's colour: its shield goes up in front of LUKE. */
  shield?: string
  isFaint?: true
}

const layer = (name: string) => LAYERS.find(l => l.name === name)!.color
const attack = (move: string, shot: string, blocker: string): Beat => ({
  say: `${BATTLE.foe} used ${move}!`,
  ticks: 16,
  by: 'foe',
  hit: 0,
  shot,
  shield: layer(blocker),
})
const block = (defence: string, blocker: string): Beat => ({
  say: `${BATTLE.me}'s ${defence} blocks it!`,
  ticks: 18,
  by: 'me',
  hit: 25,
  shield: layer(blocker),
})

export const BEATS: readonly Beat[] = [
  { say: `${BATTLE.foe} challenges ${BATTLE.me} to a battle!`, ticks: 18 },
  attack('SKILLS', '#b07cff', 'Architecture'),
  block('ARCHITECTURE', 'Architecture'),
  attack('MARKDOWN', '#f4f4f4', 'Types'),
  block('TYPES', 'Types'),
  attack('KOOL-AID', '#e8344f', 'Lint'),
  block('LINT', 'Lint'),
  attack('VOICE', '#ffd23f', 'Tests'),
  block('TESTS', 'Tests'),
  { say: `${BATTLE.foe} ran out of tokens!`, ticks: 20, isFaint: true },
  { say: `${BATTLE.me} wins. Fix the backend. Don't drink the Pocock Kool-Aid.`, ticks: Infinity },
]

const FIELD = { columns: 76, rows: 22 }
const FLASH_TICKS = 6
const SLIDE_TICKS = 12
const INTRO = FLASH_TICKS + SLIDE_TICKS
const ARENA = {
  sky: hex('#e8f0d8'),
  ground: hex('#bcd89a'),
  pad: hex('#8fb870'),
  padEdge: hex('#6c9550'),
  panel: hex('#f8f8ec'),
  ink: hex('#202020'),
  track: hex('#505050'),
  box: hex('#283040'),
  boxEdge: hex('#d0d8e8'),
  text: hex('#ffffff'),
}
const FOE_AT = { x: 52, padX: 60, padY: 25 }
const ME_AT = { x: 6, padX: 18, padY: 36 }
/** Where an attack lands: the shield, just in front of LUKE. */
const SHIELD_X = 35
const SHOT_TICKS = { from: 3, to: 10 }

/** The battle at frame `t`: where everyone is, their HP, what the box says. */
export function battleState(t: number) {
  const intro = Math.max(0, Math.min(1, (t - FLASH_TICKS) / SLIDE_TICKS))
  const state = {
    isFlash: t < FLASH_TICKS,
    meX: Math.round(FIELD.columns + (ME_AT.x - FIELD.columns) * intro),
    foeX: Math.round(-20 + (FOE_AT.x + 20) * intro),
    meDx: 0,
    foeDx: 0,
    isMeHidden: false,
    isFoeHidden: false,
    foeSink: 0,
    meHp: 100,
    foeHp: 100,
    hasPanels: t >= INTRO,
    say: '',
    shot: null as { x: number; y: number; color: string } | null,
    shield: null as string | null,
  }
  let at = t - INTRO

  for (const beat of BEATS) {
    if (at < 0) break
    const isNow = at < beat.ticks
    const into = isNow ? at : beat.ticks
    const drain = beat.hit === undefined ? 0 : (beat.hit * Math.max(0, Math.min(8, into - 4))) / 8
    if (beat.by === 'me') state.foeHp = Math.max(0, state.foeHp - drain)
    if (beat.by === 'foe') state.meHp = Math.max(0, state.meHp - drain)
    if (beat.isFaint) state.foeSink = Math.min(30, into * 3)

    if (isNow) {
      state.say = beat.say.slice(0, (into + 1) * 3)
      const isLunge = into >= 1 && into <= 2
      const isHurt = (beat.hit ?? 0) > 0 && into >= 4 && into < 10 && into % 2 === 0
      if (beat.by === 'me') {
        state.meDx = isLunge ? 3 : 0
        state.isFoeHidden = isHurt
      }
      if (beat.by === 'foe') {
        state.foeDx = isLunge ? -3 : 0
        state.isMeHidden = isHurt
      }
      if (beat.shot !== undefined && into >= SHOT_TICKS.from && into <= SHOT_TICKS.to) {
        const p = (into - SHOT_TICKS.from) / (SHOT_TICKS.to - SHOT_TICKS.from)
        state.shot = { x: Math.round(FOE_AT.x - 2 + (SHIELD_X + 3 - FOE_AT.x + 2) * p), y: Math.round(14 + 10 * p), color: beat.shot }
      }
      // The shield goes up as the shot arrives, and stays while the layer hits back.
      const isShieldUp = beat.shot !== undefined ? into >= SHOT_TICKS.to - 1 : into < 8
      if (beat.shield !== undefined && isShieldUp) state.shield = beat.shield
      break
    }
    at -= beat.ticks
  }

  return { ...state, meHp: Math.round(state.meHp), foeHp: Math.round(state.foeHp) }
}

function fighter(canvas: Canvas, sprite: Sprite, x: number, bottom: number, { isMirrored = false, sink = 0 } = {}): void {
  const top = bottom - sprite.art.length + sink

  sprite.art.forEach((line, y) => {
    if (top + y > bottom) return
    ;[...line].forEach((ch, dx) => {
      const color = sprite.palette[ch]
      if (color !== undefined) canvas.px(x + (isMirrored ? line.length - 1 - dx : dx), top + y, hex(color))
    })
  })
}

function pad(canvas: Canvas, cx: number, cy: number): void {
  for (let y = -2; y <= 2; y++) {
    for (let x = -15; x <= 15; x++) {
      const d = (x / 15) ** 2 + (y / 2.5) ** 2
      if (d <= 1) canvas.px(cx + x, cy + y, d > 0.7 ? ARENA.padEdge : ARENA.pad)
    }
  }
}

function fill(canvas: Canvas, x0: number, y0: number, x1: number, y1: number, color: number): void {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) canvas.px(x, y, color)
}

/** A shield in front of LUKE: an arc bulging toward the foe, two pixels thick. */
function shield(canvas: Canvas, color: number): void {
  const top = 12
  const bottom = 35
  const mid = (top + bottom) / 2
  const half = (bottom - top) / 2
  // A darker rim either side, so a pale layer colour still shows against the sky.
  const dark = (shift: number) => Math.round(((color >> shift) & 0xff) * 0.55) << shift
  const edge = dark(16) | dark(8) | dark(0)

  for (let y = top; y <= bottom; y++) {
    const x = SHIELD_X + Math.round(3 * (1 - ((y - mid) / half) ** 2))
    canvas.px(x - 1, y, edge)
    canvas.px(x, y, color)
    canvas.px(x + 1, y, color)
    canvas.px(x + 2, y, edge)
  }
}

/** A name, a level and an HP bar, framed; with `numbers`, the HP as numbers too. */
function hpPanel(canvas: Canvas, x: number, row: number, name: string, hp: number, numbers: boolean): void {
  const width = 32
  const rows = numbers ? 5 : 4
  fill(canvas, x, row * 2 + 1, x + width, (row + rows - 1) * 2, ARENA.panel)
  fill(canvas, x, row * 2 + 1, x + width, row * 2 + 1, ARENA.ink)
  fill(canvas, x, row * 2 + 1, x, (row + rows - 1) * 2, ARENA.ink)
  fill(canvas, x, (row + rows - 1) * 2, x + width, (row + rows - 1) * 2, ARENA.ink)
  const level = `Lv${BATTLE.level}`
  canvas.write(x + 2, row + 1, name, ARENA.ink, ARENA.panel)
  canvas.write(x + width - 1 - level.length, row + 1, level, ARENA.ink, ARENA.panel)
  canvas.write(x + 2, row + 2, 'HP', ARENA.ink, ARENA.panel)
  const barX = x + 5
  const barWidth = width - 7
  const filled = Math.round((barWidth * hp) / 100)
  const color = hp > 50 ? hex('#48c048') : hp > 20 ? hex('#e8c030') : hex('#e04838')
  fill(canvas, barX, (row + 2) * 2, barX + barWidth - 1, (row + 2) * 2 + 1, ARENA.track)
  if (filled > 0) fill(canvas, barX, (row + 2) * 2, barX + filled - 1, (row + 2) * 2 + 1, color)
  if (numbers) {
    const text = `${hp}/100`
    canvas.write(x + width - 1 - text.length, row + 3, text, ARENA.ink, ARENA.panel)
  }
}

/** The fighters: LUKE near, bottom left; POCOCK far, top right, facing him. */
export type Fighters = { me: Sprite; foe: Sprite }

export function battlePicture({ me, foe }: Fighters, t: number): Picture {
  const canvas = new Canvas(FIELD.columns, FIELD.rows)
  const s = battleState(t)
  const height = FIELD.rows * 2

  if (s.isFlash) {
    // The battle's opening flash: bands sweeping the screen, dark and light.
    for (let y = 0; y < height; y++) fill(canvas, 0, y, FIELD.columns - 1, y, (y + t * 3) % 6 < 3 ? ARENA.ink : ARENA.panel)

    return picture(canvas)
  }
  fill(canvas, 0, 0, FIELD.columns - 1, 25, ARENA.sky)
  fill(canvas, 0, 26, FIELD.columns - 1, height - 1, ARENA.ground)
  pad(canvas, s.foeX + (FOE_AT.padX - FOE_AT.x), FOE_AT.padY)
  pad(canvas, s.meX + (ME_AT.padX - ME_AT.x), ME_AT.padY)
  if (!s.isFoeHidden) fighter(canvas, foe, s.foeX + s.foeDx, FOE_AT.padY, { isMirrored: true, sink: s.foeSink })
  if (!s.isMeHidden) fighter(canvas, me, s.meX + s.meDx, ME_AT.padY)
  if (s.shield !== null) shield(canvas, hex(s.shield))
  if (s.shot !== null) fill(canvas, s.shot.x - 1, s.shot.y - 1, s.shot.x + 1, s.shot.y + 1, hex(s.shot.color))

  if (s.hasPanels) {
    hpPanel(canvas, 1, 0, BATTLE.foe, s.foeHp, false)
    hpPanel(canvas, 42, 14, BATTLE.me, s.meHp, true)
  }
  // The text box along the bottom.
  fill(canvas, 0, 38, FIELD.columns - 1, height - 1, ARENA.box)
  fill(canvas, 0, 38, FIELD.columns - 1, 38, ARENA.boxEdge)
  fill(canvas, 0, height - 1, FIELD.columns - 1, height - 1, ARENA.boxEdge)
  fill(canvas, 0, 38, 0, height - 1, ARENA.boxEdge)
  fill(canvas, FIELD.columns - 1, 38, FIELD.columns - 1, height - 1, ARENA.boxEdge)
  canvas.write(2, 20, s.say, ARENA.text, ARENA.box)

  return picture(canvas)
}

/** The battle on screen now, if any, and the frame it started on. */
let battle: Fighters | null = null
let battleStart = 0

// A mutant's own slide: its monster, four times the size, walking on the
// spot beside its number and name; what it changes in the code below.
const PORTRAIT = { scale: 4, columns: 32, rows: 12 }
const SIDE_GAP = 4
const besidePortrait = (columns: number) => Math.max(24, columns - PORTRAIT.columns - SIDE_GAP)

/** A mutant slide's body: what goes beside the portrait, and the code under both. */
export function splitAtCode(body: string): { head: string; tail: string } {
  const cut = body.search(/^```/m)

  return cut < 0 ? { head: body, tail: '' } : { head: body.slice(0, cut).trim(), tail: body.slice(cut).trim() }
}

function mutantSlideRows(body: string, columns: number, isMedium: boolean): number {
  const { head, tail } = splitAtCode(body)
  const top = Math.max(PORTRAIT.rows, bodyRows(head, besidePortrait(columns), isMedium))

  return top + (tail === '' ? 0 : 1 + bodyRows(tail, columns, isMedium))
}

export function portraitPicture(id: number, frame: number): Picture {
  const canvas = new Canvas(PORTRAIT.columns, PORTRAIT.rows)
  const frames = KINDS[id % KINDS.length]!
  const art = frames[frame % frames.length] ?? frames[0]!
  const body = MONSTER_COLORS[(id - 1) % MONSTER_COLORS.length] ?? hex('#ffffff')
  const palette: Record<string, number> = { '#': body, o: hex('#ffffff'), p: hex('#111111') }
  const left = Math.floor((PORTRAIT.columns - SPRITE.width * PORTRAIT.scale) / 2)
  const top = PORTRAIT.rows * 2 - SPRITE.height * PORTRAIT.scale

  art.forEach((line, y) => {
    ;[...line].forEach((ch, x) => {
      const color = palette[ch]
      if (color === undefined) return
      for (let dy = 0; dy < PORTRAIT.scale; dy++) {
        for (let dx = 0; dx < PORTRAIT.scale; dx++) {
          canvas.px(left + x * PORTRAIT.scale + dx, top + y * PORTRAIT.scale + dy, color)
        }
      }
    })
  })

  return picture(canvas)
}

/** The portrait on screen now, if any: it walks a frame every half second. */
let portrait: number | null = null
const portraitFrame = () => Math.floor(rainbowTick / 4) % 2

// The food hygiene rating sticker in the kitchen window: 0 to 5, the
// current one black. In two sizes: the slide's, and the corner's.
export const HYGIENE_WORDS = [
  'URGENT IMPROVEMENT NECESSARY',
  'MAJOR IMPROVEMENT NECESSARY',
  'IMPROVEMENT NECESSARY',
  'GENERALLY SATISFACTORY',
  'GOOD',
  'VERY GOOD',
]
const STICKER = {
  card: hex('#111111'),
  band: hex('#b5d334'),
  pale: hex('#e3f0c0'),
  digit: hex('#5a6e1c'),
  white: hex('#ffffff'),
}
export const STICKER_SIZE = { small: { columns: 32, rows: 5 }, big: { columns: 76, rows: 14 } }

/** A whole hygiene score, 0 to 5. */
export const score = (rating: number) => Math.max(0, Math.min(5, Math.round(rating)))

// A 3×5 font for the sticker's heading, as the real one is all capitals.
const SMALL_GLYPHS: Record<string, string> = {
  A: '.#.,#.#,###,#.#,#.#',
  D: '##.,#.#,#.#,#.#,##.',
  E: '###,#..,##.,#..,###',
  F: '###,#..,##.,#..,#..',
  G: '.##,#..,#.#,#.#,.##',
  H: '#.#,#.#,###,#.#,#.#',
  I: '###,.#.,.#.,.#.,###',
  N: '#.#,###,###,###,#.#',
  O: '.#.,#.#,#.#,#.#,.#.',
  R: '##.,#.#,##.,#.#,#.#',
  T: '###,.#.,.#.,.#.,.#.',
  Y: '#.#,#.#,.#.,.#.,.#.',
}

function smallText(canvas: Canvas, x: number, y: number, text: string, color: number): void {
  for (const ch of text) {
    const glyph = SMALL_GLYPHS[ch]?.split(',')
    if (glyph !== undefined) canvas.sprite(x, y, glyph, { '#': color })
    x += ch === ' ' ? 2 : 4
  }
}

const smallTextWidth = (text: string) => [...text].reduce((w, ch) => w + (ch === ' ' ? 2 : 4), 0) - 1

export function stickerPicture(rating: number, size: 'small' | 'big'): Picture {
  const { columns, rows } = STICKER_SIZE[size]
  const canvas = new Canvas(columns, rows)
  const now = score(rating)
  const word = HYGIENE_WORDS[now] ?? ''
  const fill = (x0: number, y0: number, x1: number, y1: number, color: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) canvas.px(x, y, color)
  }
  fill(0, 0, columns - 1, rows * 2 - 1, STICKER.card)

  if (size === 'small') {
    fill(1, 1, columns - 2, rows * 2 - 2, STICKER.band)
    const title = 'FOOD HYGIENE RATING'
    canvas.write(Math.floor((columns - title.length) / 2), 1, title, STICKER.card, STICKER.band)
    const left = Math.floor((columns - (6 * 4 - 1)) / 2)

    for (let d = 0; d <= 5; d++) {
      const x = left + d * 4
      const disc = d === now ? STICKER.card : STICKER.pale
      canvas.write(x, 2, '▐', disc, STICKER.band)
      canvas.write(x + 1, 2, String(d), d === now ? STICKER.white : STICKER.digit, disc)
      canvas.write(x + 2, 2, '▌', disc, STICKER.band)
    }
    canvas.write(columns - 2 - word.length, 3, word, STICKER.card, STICKER.band)

    return picture(canvas)
  }
  fill(1, 2, columns - 2, rows * 2 - 3, STICKER.band)
  const title = 'FOOD HYGIENE RATING'
  smallText(canvas, Math.floor((columns - smallTextWidth(title)) / 2), 4, title, STICKER.card)
  const DISC = 9
  const GAP = 3
  const left = Math.floor((columns - (6 * DISC + 5 * GAP)) / 2)
  const top = 11

  for (let d = 0; d <= 5; d++) {
    const x0 = left + d * (DISC + GAP)
    const isNow = d === now
    const r = DISC / 2

    for (let y = 0; y < DISC; y++) {
      for (let x = 0; x < DISC; x++) {
        const dx = x + 0.5 - r
        const dy = y + 0.5 - r
        if (dx * dx + dy * dy <= r * r) canvas.px(x0 + x, top + y, isNow ? STICKER.card : STICKER.pale)
      }
    }
    canvas.sprite(x0 + 2, top + 1, pixels(String(d)), { '#': isNow ? STICKER.white : STICKER.digit })
  }
  canvas.write(columns - 3 - word.length, 11, word, STICKER.card, STICKER.band)

  return picture(canvas)
}


// The pyramid as a picture: four bands of an 8-bit triangle, with the two
// axes of the slide it comes from.
const BANDS = [
  { layer: 3, from: 0, to: 6, nameRow: 1, countRow: 2 },
  { layer: 2, from: 8, to: 13, nameRow: 5, countRow: 6 },
  { layer: 1, from: 15, to: 20, nameRow: 8, countRow: 9 },
  { layer: 0, from: 22, to: 27, nameRow: 12, countRow: 13 },
] as const
const DIM_BAND = hex('#3a3a3a')

export function pyramidPicture(at: number, counted: MutantRun | null, room: number): Picture {
  const height = 28
  const rows = height / 2
  const hasAxes = room >= 64
  const margin = hasAxes ? 10 : 1
  const baseHalf = Math.max(12, Math.min(29, Math.floor((room - 2 * margin - 1) / 2)))
  const columns = margin * 2 + baseHalf * 2 + 1
  const cx = margin + baseHalf
  const half = (y: number) => 0.6 + (y * (baseHalf - 0.6)) / (height - 1)
  const canvas = new Canvas(columns, rows)

  for (const band of BANDS) {
    const layer = LAYERS[band.layer]!
    const isLit = at >= layer.step
    const color = isLit ? hex(layer.color) : DIM_BAND

    for (let y = band.from; y <= band.to; y++) {
      const reach = half(y)
      for (let x = Math.floor(cx - reach); x <= Math.ceil(cx + reach); x++) {
        if (Math.abs(x - cx) <= reach) canvas.px(x, y, color)
      }
    }
    const name = layer.name.toUpperCase()
    const fg = isLit ? hex('#111111') : hex('#9a9a9a')
    canvas.write(cx - Math.floor(name.length / 2), band.nameRow, name, fg)

    if (isLit && counted !== null) {
      const kills = counted.rows.filter(row => row.killedBy === layer.kills).length
      const count =
        layer.kills === null
          ? counted.ms !== undefined
            ? `all checks: ${(counted.ms / 1000).toFixed(1)}s`
            : ''
          : `${kills} killed`
      canvas.write(cx - Math.floor(count.length / 2), band.countRow, count, fg)
    }
  }
  if (hasAxes) {
    const fast = hex('#b9a7f5')
    const checks = hex('#f5b993')
    const left = 4
    const right = columns - 5
    canvas.write(left - 2, 0, 'FAST', fast)
    canvas.write(left, 1, '▲', fast)
    canvas.write(left - 3, rows - 1, 'INSTANT', fast)
    canvas.write(right - 3, 0, 'CHECKS', checks)
    canvas.write(right, rows - 2, '▼', checks)
    canvas.write(right - 3, rows - 1, 'PRODUCT', checks)

    for (let row = 2; row < rows - 1; row++) canvas.write(left, row, '│', fast)
    for (let row = 1; row < rows - 2; row++) canvas.write(right, row, '│', checks)
  }

  return picture(canvas)
}

// The mutants: little monsters running about, until a layer kills them.
const MONSTER_COLORS = [
  '#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff',
  '#ff9f1c', '#2ec4b6', '#f15bb5', '#9b5de5', '#00f5d4',
].map(hex)
// Three kinds, two walking frames each; `o` an eye, `p` its pupil.
const KINDS = [
  [
    ['..####..', '.######.', '#op##op#', '########', '########', '#.#..#.#'],
    ['..####..', '.######.', '#op##op#', '########', '########', '.#.##.#.'],
  ],
  [
    ['.#....#.', '..#..#..', '.######.', '#op##op#', '.######.', '#.#..#.#'],
    ['#......#', '.#....#.', '.######.', '#op##op#', '.######.', '.#.##.#.'],
  ],
  [
    ['...##...', '.######.', '###op###', '########', '.######.', '##....##'],
    ['...##...', '.######.', '###op###', '########', '.######.', '.##..##.'],
  ],
]
const SKULL = ['.######.', '#..##..#', '#..##..#', '########', '.##..##.', '.######.']
// In a small arena the dead lie in a row of little skulls along the bottom,
// a lane of their own under the living, so neither hides the other.
const GRAVE = ['.###.', '#.#.#', '#####', '.#.#.']
const GRAVE_STEP = GRAVE[0]!.length + 1
const SPRITE = { width: 8, height: 6 }
const ARENA_ROWS = 8
const FLOOR = hex('#3a3a3a')

type Runner = { x: number; y: number; vx: number; vy: number }
const runners = new Map<number, Runner>()
let arenaTick = 0

// The monsters live in one world, drawn scaled into each arena that shows
// them: the mutants slide's, the strip under every later slide, the chat band.
const WORLD = { columns: 76, rows: ARENA_ROWS }
const floorOf = (rows: number) => Math.max(0, rows * 2 - SPRITE.height - 1)

const arenaColumns = (room: number) => Math.max(30, Math.min(room, WORLD.columns))

function runnerFor(id: number): Runner {
  let runner = runners.get(id)

  if (runner === undefined) {
    const seed = (id * 2654435761) % 1000
    runner = {
      x: (seed * 7) % (WORLD.columns - SPRITE.width),
      y: id % floorOf(WORLD.rows),
      vx: (seed % 2 === 0 ? 1 : -1) * (0.6 + (seed % 7) / 10),
      vy: (seed % 3 === 0 ? 1 : -1) * 0.35,
    }
    runners.set(id, runner)
  }

  return runner
}

/** Moves every runner on a step: the living wander, the dead fall to the floor. */
function stepArena(run: MutantRun): void {
  arenaTick++
  const right = WORLD.columns - SPRITE.width
  const floor = floorOf(WORLD.rows)

  for (const row of run.rows) {
    const runner = runnerFor(row.id)

    if (row.status === 'killed') {
      runner.y = Math.min(floor, runner.y + 1)
      continue
    }
    const speed = row.status === 'survived' && !run.isRunning ? 1.6 : 1
    runner.x += runner.vx * speed
    runner.y += runner.vy * speed
    if (runner.x < 0 || runner.x > right) {
      runner.vx = -runner.vx
      runner.x = Math.max(0, Math.min(right, runner.x))
    }
    if (runner.y < 0 || runner.y > floor) {
      runner.vy = -runner.vy
      runner.y = Math.max(0, Math.min(floor, runner.y))
    }
    if ((arenaTick + row.id) % 9 === 0) runner.vy = -runner.vy
  }
}

/** The world drawn into `columns` × `rows` cells. */
export function arenaPicture(run: MutantRun, columns: number, rows: number = ARENA_ROWS): Picture {
  const canvas = new Canvas(columns, rows)
  const sx = (columns - SPRITE.width) / (WORLD.columns - SPRITE.width)
  const sy = floorOf(rows) / floorOf(WORLD.rows)

  const isSmall = rows < ARENA_ROWS
  if (!isSmall) for (let x = 0; x < columns; x++) canvas.px(x, rows * 2 - 1, FLOOR)
  // The dead first, so the living run over them.
  const order = [...run.rows].sort((a, b) => Number(b.status === 'killed') - Number(a.status === 'killed'))
  const dead = run.rows.filter(row => row.status === 'killed').length
  // Skulls a pixel apart while they fit; closer, touching at worst, when not.
  const graveGap = Math.max(GRAVE[0]!.length, Math.min(GRAVE_STEP, Math.floor((columns - 1) / Math.max(1, dead))))
  let graves = 0

  for (const row of order) {
    const runner = runnerFor(row.id)
    const x = Math.round(runner.x * sx)
    // Small, the living keep to the top lane: the bottom is the skulls'.
    const y = isSmall ? 0 : Math.round(runner.y * sy)
    const body = MONSTER_COLORS[(row.id - 1) % MONSTER_COLORS.length] ?? hex('#ffffff')

    if (row.status === 'killed') {
      const bone = { '#': hex(layerColor(row.killedBy) ?? '#cccccc') }
      if (isSmall) canvas.sprite(1 + graveGap * graves++, rows * 2 - GRAVE.length, GRAVE, bone)
      else canvas.sprite(x, y, SKULL, bone)
      continue
    }
    const frames = KINDS[row.id % KINDS.length]!
    const frame = frames[(arenaTick + row.id) % 2] ?? frames[0]!
    const isTested = row.status === 'alive' && arenaTick % 2 === 0
    const isSurvivor = row.status === 'survived' && !run.isRunning
    canvas.sprite(x, y, frame, {
      '#': isTested ? hex('#ffffff') : body,
      o: hex('#ffffff'),
      p: isSurvivor ? hex('#ff2020') : hex('#111111'),
    })
  }

  return picture(canvas)
}

// ---- hooks ---------------------------------------------------------------

const COMMANDS = [
  {
    name: 'talk',
    description: 'Open the talk (talk reload | check | restart | step N | mutants | clock on|off)',
    argumentHint: '[reload|check|restart|step N|mutants|clock on|off]',
  },
  { name: 'next', description: 'Talk: next slide' },
  { name: 'prev', description: 'Talk: previous slide' },
  { name: 'slide', description: 'Talk: go to slide N', argumentHint: '<n>' },
] as const

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    for (const command of COMMANDS) {
      await $.command.register(command)
    }
    try {
      await loadDeck($)
    } catch (error) {
      $.ui.toast(`talk: couldn't read deck/ (${String(error)})`)
    }
    await findProject($)
    const current = await readStep($)
    await update($, step, () => current)
    $.clock.every(250, () => void pollMutants($))
    $.clock.every(125, () => void animate($))
    $.clock.every(15_000, () => void showStatus($))
    await showStatus($)

    return next(e)
  })

  on('command.run', { command: 'talk' }, async ($, e) => {
    const [verb, arg] = e.args.trim().split(/\s+/)

    switch (verb) {
      case 'reload': {
        const slides = await loadDeck($)
        codeFiles.clear()
        pictures.clear()
        mutantNames = null

        return { text: `Loaded ${slides.length} slides.`, isTextDisplayOnly: true }
      }
      case 'check':
        return { text: await fitReport($, await read($, deck)), isTextDisplayOnly: true }
      case 'restart': {
        await moveToStep($, '0', true)
        lastLog = ''
        runners.clear()
        await update($, mutants, () => null)
        const now = await $.clock.now()
        await update($, startedAt, () => now)
        await go($, 0)

        return {}
      }
      case 'step':
        if (arg === undefined || !/^\d+$/.test(arg)) {
          return { text: 'Usage: /talk step <n>', isTextDisplayOnly: true }
        }
        await moveToStep($, arg)

        return { text: `Kitchen at step ${arg}.`, isTextDisplayOnly: true }
      case 'mutants':
        await runMutants($)

        return {}
      case 'clock':
        await update($, isClockOn, () => arg !== 'off')
        await showStatus($)

        return {}
      default:
        await openSlides($)

        return {}
    }
  })

  on('command.run', { command: 'next' }, async $ => {
    await go($, (await read($, index)) + 1)

    return {}
  })

  on('command.run', { command: 'prev' }, async $ => {
    await go($, (await read($, index)) - 1)

    return {}
  })

  on('command.run', { command: 'slide' }, async ($, e) => {
    const n = Number.parseInt(e.args.trim(), 10)

    if (Number.isNaN(n)) {
      return { text: 'Usage: /slide <n>', isTextDisplayOnly: true }
    }
    await go($, n - 1)

    return {}
  })

  // In the chat, the panel sits above the prompt: so the kitchen and the
  // agent's run of `bun run mutants` play out where the audience is looking.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { k, run } = await panelParts($, await read($, index), true)
    // The toggle is there from the session's start, so 0 opens the talk too.
    const isTalking = (await read($, deck)).length > 0

    if (e.props.hasSurvey || (k === null && run === null && !isTalking)) {
      arenas.delete('band')

      return next(e)
    }
    const ui = $.ui.resolve(e)
    const { Box, Button } = ui
    // With the prompt empty, the toggle key brings the slides back.
    const toggle = isTalking && (
      <Box flexDirection="row" justifyContent="flex-end">
        <Button key="slides" hotkey={TOGGLE} plain dimColor onPress={() => openSlides($)}>
          slides
        </Button>
      </Box>
    )

    if (k === null && run === null) {
      arenas.delete('band')

      return toggle || next(e)
    }
    const Raster =
      e.surface === 'terminal' && e.props.maxRows >= STICKER_SIZE.small.rows ? $.ui.resolve(e).Raster : undefined
    const columns = e.props.bodyColumns
    lastRun = run ?? lastRun
    if (Raster !== undefined && run !== null) {
      const room = mutantsRoom(k !== null, columns)
      arenas.set('band', { requestId: e.requestId, key: 'band', columns: stripColumns(run, room), rows: PANEL_ROWS })
    } else {
      arenas.delete('band')
    }

    return (
      <Box flexDirection="column">
        {panel(ui, k, run, columns, Raster, 'band')}
        {toggle}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const slides = await read($, deck)
    const columns = Math.max(20, e.props.bodyColumns - 4)
    const height = Math.max(8, e.props.scroll.bodyRows)

    if (slides.length === 0) {
      return (
        <Box flexDirection="column" height={height} justifyContent="center" alignItems="center">
          <Text weight="bold">No slides yet. Add deck/01-title.md, then run /talk reload.</Text>
        </Box>
      )
    }
    const i = Math.min(await read($, index), slides.length - 1)
    const slide = slides[i]

    if (slide === undefined) {
      return <Text>No slide {i + 1}.</Text>
    }
    const demo = slide.demo
    // Pictures are the terminal's alone; other surfaces draw the same views in text.
    const Raster = e.surface === 'terminal' ? $.ui.resolve(e).Raster : undefined
    const run = await read($, mutants)
    const parts = OWN_VIEW.has(slide.view) ? { k: null, run: null } : await panelParts($, i, false)
    const kills = slide.kills === undefined ? undefined : killsLine(slide.kills, await loadMutantNames($), columns)
    lastRun = run
    arenas.delete(PANE)
    if (Raster !== undefined && run !== null) {
      if (slide.view === 'mutants') {
        arenas.set(PANE, { requestId: PANE, key: 'arena', columns: arenaColumns(columns), rows: ARENA_ROWS })
      } else if (parts.run !== null) {
        const room = mutantsRoom(parts.k !== null, columns)
        arenas.set(PANE, { requestId: PANE, key: 'strip', columns: stripColumns(run, room), rows: PANEL_ROWS })
      }
    }

    const at = stepAt(slides, i)
    // Paragraphs go in medium type when the slide still fits the pane that way.
    const isMedium = slideRows(slides, i, columns, true) <= height
    const code = { files: await loadCode($, slide, at), step: at, demos: demosDir($), isMedium, ...(Raster ? { Raster } : {}) }
    headings.clear()
    if (Raster !== undefined) {
      const width =
        slide.view === 'mutant' ? besidePortrait(columns) : columns
      blocks(slide.view === 'mutant' ? splitAtCode(slide.body).head : slide.body)
        .filter(block => block.kind === 'heading')
        .forEach((block, n) => headings.set(headingKey(n), { key: headingKey(n), text: block.text, columns: width }))
    }

    // `highlight: mustard` starts the slide's highlights on mustard; they alternate from there.
    const mark = slide.highlight === 'mustard' ? 1 : 0
    portrait = Raster !== undefined && slide.view === 'mutant' && slide.mutant !== undefined ? slide.mutant : null
    battle = null
    let view = null
    if (slide.view === 'kitchen') view = kitchenView(ui, kitchenAt(await read($, step)), Raster)
    if (slide.view === 'mutants') view = mutantsView(ui, run, columns, Raster)
    if (slide.view === 'pyramid') view = pyramidView(ui, await read($, step), run, columns, Raster)
    if (slide.view === 'lifecycle') view = lifecycleView(ui)
    if (slide.view === 'decider') view = deciderView(ui)
    if (slide.view === 'architecture') {
      view = Raster !== undefined ? <Raster key="architecture" {...architecturePicture()} /> : architectureText(ui)
    }
    if (slide.view === 'logo') {
      view = Raster !== undefined ? <Raster key="logo" {...logoPicture()} /> : bigType(ui, 'Noxrat', columns, '#f7b801')
    }
    if (slide.view === 'tarxon') {
      view = Raster !== undefined ? <Raster key="tarxon" {...tarxonPicture()} /> : bigType(ui, 'Tarxon', columns, '#e01e37')
    }
    if (slide.view === 'mutant' && slide.mutant !== undefined) {
      view =
        Raster !== undefined ? (
          <Raster key="portrait" {...portraitPicture(slide.mutant, portraitFrame())} />
        ) : (
          <Text weight="bold">👾</Text>
        )
    }
    if (slide.view === 'battle') {
      const me = slide.picture === undefined ? null : await loadPicture($, slide.picture)
      const foe = slide.foe === undefined ? null : await loadPicture($, slide.foe)
      const fighters = me !== null && foe !== null ? { me, foe } : null
      battle = Raster !== undefined ? fighters : null
      view =
        fighters === null ? (
          <Text weight="bold">{`The battle needs deck/pictures/${slide.picture ?? '?'}.json and ${slide.foe ?? '?'}.json: run bun tools/pixelate.ts`}</Text>
        ) : Raster !== undefined ? (
          <Raster key="battle" {...battlePicture(fighters, rainbowTick - battleStart)} />
        ) : (
          <Text weight="bold">{battleState(rainbowTick - battleStart).say || 'A battle!'}</Text>
        )
    }
    if (slide.view === 'picture' && slide.picture !== undefined) {
      const sprite = await loadPicture($, slide.picture)
      view =
        sprite === null ? (
          <Text weight="bold">{`No deck/pictures/${slide.picture}.json yet: run bun tools/pixelate.ts`}</Text>
        ) : Raster !== undefined ? (
          <Raster key="picture" {...spritePicture(sprite)} />
        ) : null
    }

    return (
      <Box flexDirection="column" height={height} paddingX={2}>
        {e.props.bodyColumns < NARROW && (
          <Text dimColor>
            {`Only ${e.props.bodyColumns} columns here; slides are written for ${FIT.columns}.`}
          </Text>
        )}
        {slide.view === 'mutant' ? (
          // A mutant's slide: its portrait, its number and name beside it, its edit below.
          <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
            <Box flexDirection="row" justifyContent="center" alignItems="center" gap={SIDE_GAP}>
              {view}
              <Box flexDirection="column" width={besidePortrait(columns)}>
                {slideBody(ui, splitAtCode(slide.body).head, besidePortrait(columns), code, mark)}
              </Box>
            </Box>
            {splitAtCode(slide.body).tail !== '' && (
              <Box marginTop={1} flexDirection="column" alignItems="center">
                {slideBody(ui, splitAtCode(slide.body).tail, columns, code, mark)}
              </Box>
            )}
          </Box>
        ) : (
        <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
          {slideBody(ui, slide.body, columns, code, mark)}
          {view !== null && (
            <Box
              marginTop={slide.body === '' ? 0 : slide.view === 'lifecycle' ? 2 : 1}
              flexDirection="column"
              alignItems="center"
            >
              {view}
            </Box>
          )}
          {slide.caption !== undefined && (
            <Box marginTop={1} flexDirection="column" alignItems="center">
              {slideBody(ui, slide.caption, columns, code, mark + markCount(slide.body))}
            </Box>
          )}
          {/* Under what the slide shows: a blank row above it when the pane has one to spare. */}
          {kills !== undefined && (
            <Box marginTop={slideRows(slides, i, columns) < height ? 1 : 0} flexDirection="row" justifyContent="center">
              <Text color="#ffffff" wrap="truncate-end">
                {kills}
              </Text>
            </Box>
          )}
        </Box>
        )}
        {(parts.k !== null || parts.run !== null) && (
          <Box marginTop={1} flexDirection="column" alignItems="center">
            {panel(ui, parts.k, parts.run, columns, Raster, 'strip')}
          </Box>
        )}
        {demo !== undefined && (
          <Box flexDirection="row" justifyContent="flex-end">
            <Button key="demo" hotkey="d" plain onPress={() => runDemo($, demo)}>
              demo
            </Button>
          </Box>
        )}
        {/* The presenter's keys, mounted so their hotkeys work, drawn nowhere. */}
        <Box height={0} overflow="hidden" flexDirection="row">
          <Button key="prev" hotkey="p" plain onPress={() => go($, i - 1)}>
            prev
          </Button>
          <Button key="next" hotkey="n" plain onPress={() => go($, i + 1)}>
            next
          </Button>
          {slide.view === 'mutants' && (
            <Button key="rerun" hotkey="r" plain onPress={() => runMutants($)}>
              rerun
            </Button>
          )}
          {slide.view === 'battle' && (
            <Button key="replay" hotkey="r" plain onPress={() => void (battleStart = rainbowTick)}>
              replay
            </Button>
          )}
          <Button key="chat" hotkey="c" plain onPress={() => $.ui.close({ id: PANE })}>
            chat
          </Button>
          <Button key="toggle" hotkey={TOGGLE} plain onPress={() => $.ui.close({ id: PANE })}>
            toggle
          </Button>
        </Box>
      </Box>
    )
  })
}
