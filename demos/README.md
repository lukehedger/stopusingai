# Noxrat Hotdogs

The demo app for the talk, small on purpose.

| Path | What it is |
| --- | --- |
| `steps/0`–`steps/5` | the kitchen at each step of the talk (0: the mess, 1: architecture, 2: types, 3: lint, 4: tests, 5: + agent docs) |
| `noxrat/` | the working copy, the step the talk is at (gitignored; `bun step.ts` writes it) |
| `mutate.ts` + `mutants.json` | 10 mutants, and which pyramid layer (types → lint → tests) kills each |
| `step.ts` | `bun step.ts <n> [--fresh]` puts `noxrat/` at a step; `--fresh` clears the last mutant run |

```sh
bun install
bun step.ts 4 && bun mutate.ts   # 9/10 killed
```

Mutants killed by step: 0 → 1, 1 → 2, 2 → 4, 3 → 4, 4 → 9,
5 → 9 until the agent kills mutant 10.
