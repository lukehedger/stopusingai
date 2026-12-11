---
view: mutant
mutant: 6
---
# #6

Stays open past 23:00

```diff
- hour >= OPENS && hour < CLOSES
+ hour >= OPENS && hour <= CLOSES
```
