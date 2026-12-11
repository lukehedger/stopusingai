---
view: mutant
mutant: 2
---
# #2

Doesn't parse hotdog quantity

```diff
- qty: Qty,
+ qty: z.number(),
```
