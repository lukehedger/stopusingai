---
view: mutant
mutant: 9
---
# #9

Accepts an order for zero

```diff
- z.number().int().gte(1).lte(5)
+ z.number().int().gte(0).lte(5)
```
