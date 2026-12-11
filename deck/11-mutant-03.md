---
view: mutant
mutant: 3
---
# #3

Serves raw sausages

```diff
- if (ticket?.status !== 'grilling') return reject('not grilled')
+ if (ticket?.status !== 'placed') return reject('not grilled')
```
