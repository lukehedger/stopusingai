# Architecture

- **Shell** (`src/shell.ts`): requests, the clock and the store. Its zod schemas parse each
  request at the boundary. It never decides.
- **Core** (`src/core.ts`): a decider. Each kitchen rule is a named pure check, such as
  `fitsOnGrill`.
  - `decide(state, command)` returns events or `{ rejected }`.
  - `evolve(state, event)` returns the next state.
- A ticket moves `placed → grilling → served`, only through `grill()` and `serve()`.

Protect a rule with the lowest layer that can: a type, then a lint rule, then a property.
