import { expect, mock, test } from 'claude-code/testing'

import { BEATS, battleState, killsLine, markColor, parseFence } from './register'

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type Engine = Parameters<Body>[0]
type On = Parameters<Body>[1]

const DECK: Record<string, string> = {
  '01-title.md': '---\ntitle: stop using ai\n---\n# stop using ai',
  '02-demo.md': '---\ndemo: "List the files here"\n---\n# A demo\n\nBest **hotdogs** in town.',
  '03-kitchen.md': '---\nview: kitchen\n---\n# How is it doing?',
  '04-mutants.md': '---\nstep: 4\nview: mutants\n---\n# Tests',
  '05-pyramid.md': '---\nview: pyramid\ncaption: "The pyramid kills"\n---\n',
  '06-code.md': '---\nstep: 2\nmutants: run\n---\n# Types\n\n```ts src/core.ts:2-3\n```',
  '07-mutant.md': '---\nview: mutant\nmutant: 3\n---\n# #3\n\nServes raw sausages\n\n```diff\n- a\n+ b\n```',
  '08-picture.md': '---\nview: picture\npicture: headshot\n---\n',
  '09-battle.md': '---\nview: battle\npicture: headshot\nfoe: headshot\n---\n',
  '10-lifecycle.md': '---\nview: lifecycle\n---\n# Lifecycle',
  '11-later.md': '# Later',
}

const HEADSHOT = { palette: { A: '#000000', B: '#7cc35b' }, art: ['ABAB', 'BABA', 'ABAB', 'BABA'] }

// What demos/mutate.ts --json prints for a run with two mutants.
const RUNNER = [
  { type: 'start', step: '4', layers: ['types', 'tests'], mutants: [{ id: 1, name: 'serves raw' }, { id: 2, name: 'mixes grills' }] },
  { type: 'spawn', id: 1, name: 'serves raw' },
  { type: 'result', id: 1, name: 'serves raw', killedBy: 'types', ms: 300 },
  { type: 'spawn', id: 2, name: 'mixes grills' },
  { type: 'result', id: 2, name: 'mixes grills', killedBy: null, ms: 400 },
  { type: 'done', step: '4', killed: 1, count: 2, ms: 1300 },
]

const pane = (surface: 'terminal' | 'desktop', bodyColumns = 96) =>
  ({
    plugin: 'talk',
    surface,
    component: 'Pane',
    requestId: 'slide',
    props: {
      title: 'stop using ai',
      isFocused: true,
      bodyColumns,
      placement: 'full',
      scroll: { offset: 0, bodyRows: 26 },
      view: {},
    },
  }) as const

const band = (surface: 'terminal' | 'desktop') =>
  ({
    plugin: 'talk',
    surface,
    component: 'AbovePrompt',
    requestId: 'band',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns: 96,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  }) as const

const log = (events: readonly object[]) => events.map(event => JSON.stringify(event)).join('\n') + '\n'

// Hooks here stand for the engine beneath the mod: a deck and a kitchen on
// disk, panes that open, processes that answer, and a prompt box that records
// what was filled into it.
function engine(on: On) {
  const filled: string[] = []
  const opened: string[] = []
  const closed: string[] = []
  const ran: string[][] = []
  const spawned: string[][] = []
  const read: string[] = []
  const blits: string[] = []
  const statuses: string[] = []
  // Files a test writes as it goes, by the end of their path.
  const files: Record<string, string> = {}
  const clock = mock.clock(on)
  on('command.run', () => ({ text: 'engine ran it' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({
    value: Object.keys(DECK).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })),
  }))
  on('fs.read', (_, e) => {
    read.push(e.path)
    for (const [end, text] of Object.entries(files)) if (e.path.endsWith(end)) return { value: text }
    if (e.path.endsWith('/.step')) return { value: '1\n' }
    const name = e.path.split('/').pop() ?? ''

    return { value: DECK[name] ?? '' }
  })
  on('process.run', (_, e) => {
    ran.push([...e.argv])

    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('process.spawn', async function* (_, e) {
    spawned.push([...e.argv])

    if (e.argv.includes('mutate.ts')) {
      yield { stream: 'stdout' as const, text: RUNNER.map(event => JSON.stringify(event)).join('\n') + '\n' }
    }

    return { value: { code: 0, signal: null } }
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    closed.push(e.id)

    return { value: undefined }
  })
  on('ui.status', (_, e) => {
    if (e.text !== undefined) statuses.push(e.text)

    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.blit', (_, e) => {
    blits.push(e.key)

    return { value: {} }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  return { filled, opened, closed, ran, spawned, read, blits, files, statuses, clock }
}

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

// A slash command as the person types it at a fullscreen terminal.
const run = ($: Engine, command: string, args = '') =>
  $.command.run({
    command,
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 100 },
  })

test('next and prev stop at the ends of the deck', async ($, on) => {
  const seen = engine(on)
  await start($)
  // The slide number is in the status line; the slide itself shows none.
  const at = () => seen.statuses.at(-1)?.split(' ')[0]

  for (const surface of ['terminal', 'desktop'] as const) {
    await run($, 'slide', '1')
    const ui = await $.ui.mount(pane(surface))
    expect(at()).toBe('1/11')
    expect(await ui.find({ type: 'Text', text: /1\/6/ })).toBeUndefined()

    await ui.press({ key: 'prev' })
    expect(at()).toBe('1/11')

    for (let i = 0; i < 12; i++) await ui.press({ key: 'next' })
    expect(at()).toBe('11/11')
    await ui.unmount()
  }
})

test('d puts the demo prompt in the box and steps aside', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '2')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    await ui.press({ key: 'demo' })
    await ui.unmount()
  }

  expect(seen.filled).toEqual(['List the files here', 'List the files here'])
  expect(seen.closed).toContain('slide')
})

test('a heading is drawn in big type: a drifting rainbow on the terminal, text elsewhere', async ($, on) => {
  const seen = engine(on)
  await start($)

  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'heading-0' })).toBeDefined()
  await seen.clock.advance(500)
  expect(seen.blits.filter(key => key === 'heading-0').length).toBeGreaterThanOrEqual(3)
  await terminal.unmount()

  const ui = await $.ui.mount(pane('desktop'))
  // "stop using ai" in a 5×7 font: the top row of S, T, O, P...
  expect(await ui.find({ type: 'Text', text: /^▄▀▀▀▄ ▀▀█▀▀ ▄▀▀▀▄ █▀▀▀▄/ })).toBeDefined()
  await ui.unmount()
})

test('a paragraph goes in medium type while the slide fits, plain text when not', async ($, on) => {
  engine(on)
  await start($)
  await run($, 'slide', '2')

  const roomy = await $.ui.mount(pane('desktop'))
  expect(await roomy.find({ type: 'Text', text: /Best/ })).toBeUndefined()
  // "BEST" in the 3×5 font, top row: B, E, S, T.
  expect(await roomy.find({ type: 'Text', text: /^█▀▄ █▀▀ ▄▀▀ ▀█▀/ })).toBeDefined()
  await roomy.unmount()

  const cramped = await $.ui.mount({ ...pane('desktop'), props: { ...pane('desktop').props, scroll: { offset: 0, bodyRows: 6 } } })
  expect(await cramped.find({ type: 'Text', text: /Best/ })).toBeDefined()
  // **bold** is drawn in the accent, its stars gone: none left half-stripped.
  expect((await cramped.find({ type: 'Text', text: /Best/ }))?.text).not.toMatch(/\*/)
  // Highlights alternate ketchup and mustard across the slide.
  expect(markColor(0)).not.toBe(markColor(1))
  expect(markColor(2)).toBe(markColor(0))
  await cramped.unmount()
})

test('a slide with no demo has no demo button', async ($, on) => {
  engine(on)
  await start($)

  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.find({ key: 'demo' })).toBeUndefined()
  expect(await ui.find({ key: 'next' })).toBeDefined()
  await ui.unmount()
})

test('nothing runs in the background: /talk spawns nothing until a slide asks for the mutants', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'talk')
  await seen.clock.advance(5000)

  expect(seen.spawned).toEqual([])
})

test('deck/ and demos/ are found beside the real mod folder, through a link', async ($, on) => {
  const seen = engine(on)
  on('fs.stat', () => ({
    value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: true, version: 0, realPath: '/talk/mod' },
  }))
  await start($)
  await seen.clock.settle()

  expect(seen.read).toContain('/talk/demos/noxrat/.step')
  expect(seen.read.some(path => path.startsWith('/talk/deck/'))).toBe(true)
})

test("the kitchen view is its hygiene sticker, at the kitchen's step", async ($, on) => {
  engine(on)
  await start($)
  await run($, 'slide', '3')

  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'hygiene' })).toBeDefined()
  await terminal.unmount()

  // The kitchen is at step 1: a 1.
  const ui = await $.ui.mount(pane('desktop'))
  expect(await ui.find({ type: 'Text', text: /^FOOD HYGIENE RATING$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: / 0 \[1\] 2 / })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^MAJOR IMPROVEMENT NECESSARY$/ })).toBeDefined()
  await ui.unmount()

  // Moving the kitchen to step 4 moves the sticker, and nothing else does.
  await run($, 'slide', '4')
  await run($, 'slide', '3')
  const later = await $.ui.mount(pane('desktop'))
  expect(await later.find({ type: 'Text', text: / 3 \[4\] 5 / })).toBeDefined()
  expect(await later.find({ type: 'Text', text: /^GOOD$/ })).toBeDefined()
  await later.unmount()
})

test('0 toggles the slides: closes them, and from an empty prompt opens them again', async ($, on) => {
  const seen = engine(on)
  await start($)

  // From the session's start, 0 opens the talk.
  const fresh = await $.ui.mount(band('terminal'))
  await fresh.press({ key: 'slides' })
  await fresh.unmount()
  expect(seen.opened).toContain('slide')

  const slides = await $.ui.mount(pane('terminal'))
  expect((await slides.find({ key: 'toggle' }))?.props).toMatchObject({ hotkey: '0' })
  await slides.press({ key: 'toggle' })
  await slides.unmount()
  expect(seen.closed).toContain('slide')

  const chat = await $.ui.mount(band('terminal'))
  expect((await chat.find({ key: 'slides' }))?.props).toMatchObject({ hotkey: '0' })
  const opens = seen.opened.length
  await chat.press({ key: 'slides' })
  await chat.unmount()
  expect(seen.opened.length).toBe(opens + 1)
})

test('a mutant slide draws its monster walking beside its number, its edit below', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '7')

  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'portrait' })).toBeDefined()
  expect(await terminal.find({ key: 'heading-0' })).toBeDefined()
  // A diff's removed lines in red, its added lines in green.
  expect((await terminal.find({ type: 'Text', text: /^- a$/ }))?.props).toMatchObject({ color: 'error' })
  expect((await terminal.find({ type: 'Text', text: /^\+ b$/ }))?.props).toMatchObject({ color: 'success' })
  await seen.clock.advance(1000)
  expect(seen.blits.filter(key => key === 'portrait').length).toBeGreaterThanOrEqual(2)
  // No hygiene sticker under it: the slide is the mutant's.
  expect(await terminal.find({ key: 'strip-hygiene' })).toBeUndefined()
  await terminal.unmount()
})

test('a picture slide draws deck/pictures/<name>.json, and says when it is missing', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '8')

  const missing = await $.ui.mount(pane('terminal'))
  expect(await missing.find({ type: 'Text', text: /No deck\/pictures\/headshot\.json yet/ })).toBeDefined()
  await missing.unmount()

  seen.files['/deck/pictures/headshot.json'] = JSON.stringify(HEADSHOT)
  await run($, 'talk', 'reload')
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.find({ key: 'picture' }))?.props).toMatchObject({ columns: 4, rows: 2 })
  await ui.unmount()
})

test("a code card takes its lines from the demo app at the slide's step, numbered", async ($, on) => {
  const seen = engine(on)
  seen.files['/steps/2/src/core.ts'] = 'one\nconst serve = (t: Grilling): Served =>\n  ({ status: "served" })\nfour'
  await start($)
  await run($, 'slide', '6')
  await seen.clock.settle()

  // The slide says `mutants: run`: it spawns them, as a mutants view does.
  expect(seen.spawned).toContainEqual(['bun', 'mutate.ts', '--json'])
  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.find({ type: 'Text', text: /^ src\/core\.ts $/ })).toBeDefined()
  const code = await ui.find({ type: 'Code' })
  expect(code?.props).toMatchObject({ startLine: 2, source: 'const serve = (t: Grilling): Served =>\n  ({ status: "served" })' })
  await ui.unmount()
})

test('a code card says so when its lines are not in the demo app', async ($, on) => {
  const seen = engine(on)
  seen.files['/steps/2/src/core.ts'] = 'only one line'
  await start($)
  await run($, 'slide', '6')

  const ui = await $.ui.mount(pane('desktop'))
  expect(await ui.find({ type: 'Text', text: /has no line 3 in step 2/ })).toBeDefined()
  await ui.unmount()
})

test('a mutants slide moves the kitchen to its step and kills mutants', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '4')
  await seen.clock.settle()

  expect(seen.ran).toContainEqual(['bun', 'step.ts', '4'])
  expect(seen.spawned).toContainEqual(['bun', 'mutate.ts', '--json'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect((await ui.find({ type: 'Text', text: /^killed ·/ }))?.text).toBe('killed · 1 survived · 1.3s')
    expect(await ui.find({ type: 'Text', text: /mixes grills · SURVIVED/ })).toBeDefined()

    if (surface === 'terminal') {
      // The terminal draws the mutants as monsters in an arena.
      expect(await ui.find({ key: 'arena' })).toBeDefined()
    } else {
      expect(await ui.find({ type: 'Text', text: /^\s*types\s*$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^\s*ALIVE\s*$/ })).toBeDefined()
    }
    await ui.unmount()
  }
})

test('the pyramid lights the layers up to the step, with their kills', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '4')
  await seen.clock.settle()
  await run($, 'slide', '5')

  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'pyramid' })).toBeDefined()
  await terminal.unmount()

  const ui = await $.ui.mount(pane('desktop'))
  expect(await ui.find({ type: 'Text', text: /TYPES {2}· {2}1 💀/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /TESTS {2}· {2}0 💀/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ARCHITECTURE {2}· {2}all checks: 1\.3s/ })).toBeDefined()
  await ui.unmount()

  // The caption goes under the pyramid (in plain type, where the pane is short).
  const short = await $.ui.mount({ ...pane('desktop'), props: { ...pane('desktop').props, scroll: { offset: 0, bodyRows: 6 } } })
  expect(await short.find({ type: 'Text', text: /The pyramid kills/ })).toBeDefined()
  await short.unmount()
})

test('the mutants run about the arena, a frame every 125ms', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '4')
  await seen.clock.settle()

  const ui = await $.ui.mount(pane('terminal'))
  await seen.clock.advance(500)
  expect(seen.blits.filter(key => key === 'arena').length).toBeGreaterThanOrEqual(3)
  await ui.unmount()
})

test('after their slides, the mutants run along the bottom beside the hygiene sticker', async ($, on) => {
  const seen = engine(on)
  await start($)
  await seen.clock.advance(1000)
  await run($, 'slide', '4')
  await seen.clock.settle()

  // Before the kitchen's slide: no panel.
  await run($, 'slide', '2')
  const before = await $.ui.mount(pane('desktop'))
  expect(await before.find({ type: 'Text', text: /HYGIENE/ })).toBeUndefined()
  await before.unmount()

  await run($, 'slide', '11')
  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'strip' })).toBeDefined()
  expect(await terminal.find({ key: 'strip-hygiene' })).toBeDefined()
  await seen.clock.advance(500)
  expect(seen.blits.filter(key => key === 'strip').length).toBeGreaterThanOrEqual(3)
  await terminal.unmount()

  const desktop = await $.ui.mount(pane('desktop'))
  expect(await desktop.find({ type: 'Text', text: /^💀 🧟$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^FOOD HYGIENE RATING$/ })).toBeDefined()
  await desktop.unmount()
})

test('in the chat, the panel sits above the prompt once the talk reaches it', async ($, on) => {
  const seen = engine(on)
  await start($)
  await seen.clock.advance(1000)

  const early = await $.ui.mount(band('terminal'))
  expect(await early.find({ key: 'band-hygiene' })).toBeUndefined()
  await early.unmount()

  await run($, 'slide', '4')
  await seen.clock.settle()
  const ui = await $.ui.mount(band('terminal'))
  expect(await ui.find({ key: 'band' })).toBeDefined()
  expect(await ui.find({ key: 'band-hygiene' })).toBeDefined()
  await seen.clock.advance(500)
  expect(seen.blits.filter(key => key === 'band').length).toBeGreaterThanOrEqual(3)
  await ui.unmount()
})

test("a run someone else starts (the agent's) plays out live from the log", async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '11')

  seen.files['/.noxrat/mutants.log'] = log(RUNNER.slice(0, 3))
  await seen.clock.advance(250)
  const running = await $.ui.mount(pane('desktop'))
  expect(await running.find({ type: 'Text', text: /^💀 ·$/ })).toBeDefined()
  expect(await running.find({ type: 'Text', text: /^killing…$/ })).toBeDefined()
  await running.unmount()

  seen.files['/.noxrat/mutants.log'] = log(RUNNER)
  await seen.clock.advance(250)
  const done = await $.ui.mount(pane('desktop'))
  expect(await done.find({ type: 'Text', text: /^1 alive$/ })).toBeDefined()
  expect(await done.find({ type: 'Text', text: /^💀 🧟$/ })).toBeDefined()
  await done.unmount()
})

test("the battle: both slide in, LUKE's layers block every attack, and POCOCK goes down", async ($, on) => {
  const seen = engine(on)
  seen.files['/deck/pictures/headshot.json'] = JSON.stringify(HEADSHOT)
  await start($)
  await run($, 'slide', '9')

  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.find({ key: 'battle' })).toBeDefined()
  await seen.clock.advance(500)
  expect(seen.blits.filter(key => key === 'battle').length).toBeGreaterThanOrEqual(3)
  expect((await ui.find({ key: 'replay' }))?.props).toMatchObject({ hotkey: 'r' })
  await ui.unmount()

  // A flash first, then the fighters slide in to their places.
  expect(battleState(0).isFlash).toBe(true)
  expect(battleState(18)).toMatchObject({ isFlash: false, meX: 6, foeX: 52, hasPanels: true })
  // Every attack is blocked: LUKE never loses HP, and a shield is up as each shot lands.
  for (let t = 0; t < 400; t++) expect(battleState(t).meHp).toBe(100)
  expect(Array.from({ length: 400 }, (_, t) => battleState(t).shield).filter(Boolean).length).toBeGreaterThan(0)
  // At the end POCOCK is out of HP and the last line holds.
  const end = battleState(10_000)
  expect(end).toMatchObject({ foeHp: 0, meHp: 100, say: BEATS[BEATS.length - 1]!.say })
})

test('the lifecycle: each command above its arrow, then the state it moves to', async ($, on) => {
  engine(on)
  await start($)
  await run($, 'slide', '10')

  const ui = await $.ui.mount(pane('desktop'))
  for (const text of ['place', 'placed', 'grill', 'grilling', 'serve', 'served']) {
    expect(await ui.find({ type: 'Text', text: new RegExp(`^${text}$`) })).toBeDefined()
  }
  // No events: the talk isn't about event sourcing.
  expect(await ui.find({ type: 'Text', text: /^grilled$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^─+▶$/ })).toBeDefined()
  await ui.unmount()
})

test('a pyramid slide runs the mutants itself when no run at its step has finished', async ($, on) => {
  const seen = engine(on)
  await start($)
  await run($, 'slide', '5')
  await seen.clock.settle()

  expect(seen.spawned).toContainEqual(['bun', 'mutate.ts', '--json'])
})

test("a fence's label goes on the card's tab, before its file", () => {
  expect(parseFence('before')).toEqual({ label: 'before' })
  expect(parseFence('after src/core.ts:34-35')).toEqual({ label: 'after', source: { file: 'src/core.ts', ranges: [[34, 35]] } })
  expect(parseFence('src/core.ts:8-11')).toEqual({ source: { file: 'src/core.ts', ranges: [[8, 11]] } })
  expect(parseFence('')).toEqual({})
})

test('a slide names the mutants it kills, or numbers them when the names are too long', () => {
  const names = new Map([[3, 'serves raw sausages'], [5, 'checks the wrong stock'], [6, 'stays open past 23:00']])
  expect(killsLine([3], names, 80)).toBe('Kills #3 serves raw sausages')
  expect(killsLine([3, 5], names, 80)).toBe('Kills #3 serves raw sausages · #5 checks the wrong stock')
  expect(killsLine([3, 5, 6], names, 40)).toBe('Kills #3, #5 and #6')
})

test('the architecture: the core inside the shell, each named; then the decider, pattern above example', async ($, on) => {
  DECK['12-architecture.md'] = '---\nview: architecture\n---\n# Architecture'
  DECK['13-decider.md'] = '---\nview: decider\n---\n# Decider'
  try {
    engine(on)
    await start($)
    await run($, 'slide', '12')

    const terminal = await $.ui.mount(pane('terminal'))
    expect((await terminal.find({ key: 'architecture' }))?.props).toMatchObject({ columns: 64, rows: 12 })
    await terminal.unmount()
    // No pixels on the desktop: the shell's box, the core's box inside it.
    const desktop = await $.ui.mount(pane('desktop'))
    expect(await desktop.find({ type: 'Text', text: /^imperative shell/ })).toBeDefined()
    expect(await desktop.find({ type: 'Text', text: /^functional core/ })).toBeDefined()
    await desktop.unmount()

    await run($, 'slide', '13')
    const ui = await $.ui.mount(pane('terminal'))
    for (const text of ['command', 'events', 'grill', 'grilled']) {
      expect(await ui.find({ type: 'Text', text: new RegExp(`^${text}$`) })).toBeDefined()
    }
    expect(await ui.find({ type: 'Text', text: /^decide\($/ })).toBeDefined()
    await ui.unmount()
  } finally {
    delete DECK['12-architecture.md']
    delete DECK['13-decider.md']
  }
})
