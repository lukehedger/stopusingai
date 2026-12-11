# stop using ai

A 10-minute talk given from inside Claude Code: stop using AI to paper over your backend.
Fix the backend, bottom up through the correctness pyramid (architecture → types → lint →
tests), and then let the agent build on it.

- `mod/`: the Claude Code mod that runs the talk: full-screen slides, live views, demo cues
- `deck/`: one Markdown file per slide
- `demos/`: Noxrat Hotdogs, the demo app, and its mutants (see `demos/README.md`)

## Run it

```sh
cd stopusingai
(cd demos && bun install)
claude
```

The mod loads by itself, the way brickbank loads buck: `.claude/settings.json` registers this
folder as the `stopusingai` marketplace (`.claude-plugin/marketplace.json`, which points at
`./mod`) and enables `talk@stopusingai`. Claude Code offers to add the marketplace when you
first trust the folder. If the folder was already trusted (or `/talk` is an unknown command),
add it once by hand:

```sh
claude plugin marketplace add "$PWD"
claude plugin install talk@stopusingai --scope project
```
 It reads the plugin straight from `mod/`, so after editing the mod run
`/reload-plugins`. (For hot reload while developing the mod, use `claude --plugin-dir ./mod`
instead, with the plugin disabled in `/plugin` so it doesn't load twice.)

Then `/talk restart` (kitchen to step 0, slide 1, clock reset) and present. Nothing runs in
the background: the hygiene rating is the kitchen's step (0 to 5), so it changes only when a
slide moves the kitchen, and the mutants run only when a slide or `r` spawns them, about a
second each.

| Key or command | Does |
| --- | --- |
| `n` / `p` (on a slide) | next / previous slide |
| `d` (on a slide with a demo) | closes the slide and puts the demo prompt in the prompt box; press Enter to run it live |
| `r` (on a mutants slide) | spawn the mutants again |
| `r` (on the battle slide) | play the battle again |
| `0` | toggle: on a slide, go to the chat; in the chat, with the prompt empty, open the slides (from the session's start too) |
| `c` or `Esc` | go to the chat |
| `/next`, `/prev`, `/slide N` | move, and bring the slides back from the chat |
| `/talk restart` | step 0, slide 1, clock reset |
| `/talk step N` | move the kitchen to a step by hand |
| `/talk mutants` | run the mutants from the chat |
| `/talk reload` | re-read `deck/` after editing |
| `/talk check` | list slides that won't fit 80×24 |
| `/talk clock off` | hide the `6/18 · 4m · ★★★☆☆` status entry (the audience sees it too) |


## Writing slides

Optional frontmatter:

```md
---
step: 2              # put the kitchen at demos/steps/2 when this slide shows
view: mutants        # kitchen | mutants | pyramid | mutant | picture | battle | lifecycle | architecture | decider: a view with the Markdown
mutant: 3            # with view: mutant, whose portrait to draw beside the heading
picture: headshot    # with view: picture or battle, draws deck/pictures/headshot.json
foe: pocock-battle   # with view: battle, the far fighter
caption: "…"        # Markdown under the view
highlight: mustard   # start the slide's highlights on mustard (they alternate with ketchup)
kills: 5 6 7         # name the mutants this slide's layer kills, in dim type above the panel
demo: "the prompt"   # `d` puts it in the prompt box
title: ...           # pane title (first slide only)
---
```

A code fence can carry a label for its tab: ```` ```ts before ```` or
```` ```ts after src/core.ts:34-35 ````.

Write for about 80 columns × 24 rows (a view takes 9–17 of them). Run `/talk check`.

A picture slide draws an 8-bit picture made from any image (macOS, uses `sips`):

```sh
bun tools/pixelate.ts ~/Downloads/me.png headshot --cutout   # writes deck/pictures/headshot.json
```

It shrinks the image to 46 pixels high (23 rows) and keeps its 16 most common colours
(`--height`, `--colors` to change). `--cutout` first removes the background with macOS's
own subject cut-out (`tools/cutout.swift`, compiled once into `tools/.cache/`, about two
minutes) and crops to the subject. Then `/talk reload`.

Words too small to survive as pixels can go over the picture in the terminal's own type:
add `"text": [{ "x": 9, "row": 19, "text": "HELLO", "color": "#ffffff", "background": "#000000" }]`
to the JSON (cells, a row being two pixels). Making the picture again keeps them.

## The run sheet (10:00)

| Slides | Beat |
| --- | --- |
| 1–3 | Title. Pocock's headshot. LUKE vs POCOCK: a battle, about 25 seconds. The pyramid's layers block every attack (the script is `BEATS` in `mod/hooks/register.tsx`). |
| 4–5 | Noxrat, Tarxon. |
| 6 | Bad requests the kitchen takes with a 200: negative, half and string quantities, 15 hotdogs, chorizo and rat off the veggie stock, 3am, 15 on a grill for 4. |
| 7 | The kitchen at step 0: hygiene rating 0. |
| 8–18 | Meet the mutants, one slide each: each breaks a rule. |
| 19 | The kitchen's rules, and an order's lifecycle under them: place → grill → serve. |
| 20–22 | Architecture: functional core, imperative shell, two circles. The core's tests kill #3 and #4 (2/10). The decider: `decide(command) → events`, and the kitchen's `decide(grill) → grilled`. Then its `switch`: every transition guarded. |
| 23–24 | Types 4/10: invalid states unrepresentable (a grilled event holds only a grilling ticket), and the command `switch` ends in `assertNever`, so a new command won't compile until it's handled. The mutants run along the bottom from 23. |
| 25–26 | Lint 4/10. Then parse, don't validate: the request's `qty` is a branded `Qty` all the way into the decider. |
| 27 | Tests 9/10: one property of the decider, one of the request schema. |
| 28–29 | The correctness pyramid, built. Mutant 10 survived: nobody wrote the rule down. |
| 30–31 | Tell the agent: `d`, Enter. AGENTS.md points at `bun verify`. 10/10. |
| 32–33 | Tarxon, the close. |

## On the day

- Rehearse at the venue's resolution and font size. A slide shows a warning line when the
  pane has fewer than 90 columns.
- Slide 30's agent run is live. Start Claude Code with `claude --settings .claude/demo.json`.
  It accepts edits and allows the mutant, test and verify commands, so no prompt interrupts
  the run. Its sandbox stops the agent reading the deck, the mod, the READMEs and
  `demos/steps/`, and stops it moving the kitchen.
- The demos need `bun` and `rsync` on the PATH.
- Pin the Claude Code version you rehearsed on. The mod API is early access.
- Developing the mod: `claude plugin validate mod`, `claude plugin test mod`.
