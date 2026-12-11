---
step: 2
kills: 1
---
# Types

```ts src/core.ts:79,98-99
```

```ts add refund
  | { type: 'refund'; id: string } // tsc: not assignable to 'never'
```
