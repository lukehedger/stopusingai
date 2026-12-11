---
step: 2
mutants: run
kills: 3
---
# Types

```ts before
type Ticket = { order: Order; grilled: boolean; served: boolean }
decide(state, grill) // → a grilled event holding a served ticket: compiles
```

```ts after src/core.ts:12,23
```
