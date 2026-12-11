---
view: mutant
mutant: 5
---
# #5

Checks the wrong stock

```diff
- state.stock[order.sausage] >= order.qty
+ state.stock.beef >= order.qty
```
