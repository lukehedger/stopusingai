export type View = 'kitchen' | 'mutants' | 'pyramid' | 'logo' | 'tarxon' | 'mutant' | 'picture' | 'battle' | 'lifecycle' | 'architecture' | 'decider'

export type Slide = {
  /** File name in deck/, e.g. "03-the-problem.md". */
  file: string
  /** The slide's Markdown, frontmatter removed. */
  body: string
  /** Prompt put in the prompt box when the presenter presses `d`. */
  demo?: string
  /** Pane title; read from the first slide only. */
  title?: string
  /** The kitchen step (demos/steps/<n>) this slide puts the app at. */
  step?: string
  /** A live view drawn under the slide's Markdown. */
  view?: View
  /** `mutants: run` in the frontmatter: spawn the mutants on arrival, as a mutants view does. */
  runsMutants?: true
  /** `mutant: 3` with `view: mutant`: the mutant whose portrait the slide draws. */
  mutant?: number
  /** `picture: headshot` with `view: picture`: draws deck/pictures/headshot.json. */
  picture?: string
  /** `foe: pocock-battle` with `view: battle`: the far fighter; `picture` is the near one. */
  foe?: string
  /** `caption: "…"`: Markdown drawn under the slide's view. */
  caption?: string
  /** `highlight: mustard`: the slide's first highlight is mustard, not ketchup; they alternate from there. */
  highlight?: 'ketchup' | 'mustard'
  /** `kills: 5 6 7`: the mutants this slide's layer kills, named in dim type above the panel. */
  kills?: number[]
}

/** The kitchen at a step: its hygiene rating is the step itself, 0 to 5. */
export type Kitchen = { rating: number }

/** A picture made by tools/pixelate.ts: one character a pixel, `.` for none. */
export type Sprite = { palette: Record<string, string>; art: string[]; text?: Overlay[] }

/**
 * Words laid over a picture in the terminal's own type, where pixels are too
 * few to spell them: from cell `x` of row `row` (a row is two pixels), one
 * character a cell, on `background` or the pixels beneath. Spaces on a
 * background paint out what's under them.
 */
export type Overlay = { x: number; row: number; text: string; color: string; background?: string }

export type MutantRow = {
  id: number
  name: string
  status: 'waiting' | 'alive' | 'killed' | 'survived'
  killedBy?: string
}

export type MutantRun = {
  step: string
  rows: MutantRow[]
  isRunning: boolean
  ms?: number
  note?: string
}

declare module 'claude-code' {
  interface PluginState {
    talk: {
      deck: Shaped<Slide[]>
      index: number
      startedAt: number | null
      isClockOn: boolean
      step: string
      mutants: Shaped<MutantRun | null>
    }
  }
}
