---
view: mutant
mutant: 4
---
# #4

Reads the wall clock

```diff
- const { order, hour } = command
+ const { order } = command, hour = new Date().getHours()
```
