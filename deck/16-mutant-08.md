---
view: mutant
mutant: 8
---
# #8

Never runs out of stock

```diff
- [order.sausage]: state.stock[order.sausage] - order.qty
+ [order.sausage]: state.stock[order.sausage]
```
