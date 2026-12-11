---
view: mutant
mutant: 7
---
# #7

Squeezes one more on the grill

```diff
- grillLoad(state) + ticket.order.qty <= GRILL_SPACE
+ grillLoad(state) + ticket.order.qty <= GRILL_SPACE + 1
```
