# Bad requests

```ts 200 OK
{ type: 'place', sausage: 'beef', qty: -3 }    // placed: stock goes up
{ type: 'place', sausage: 'beef', qty: 2.5 }   // placed: half a hotdog
{ type: 'place', sausage: 'beef', qty: '2' }   // placed: a string
{ type: 'place', sausage: 'rat', qty: 15 }     // placed: 15 hotdogs
{ type: 'place', sausage: 'chorizo', qty: 1 }  // placed: off veggie stock
{ type: 'place', sausage: 'beef', qty: 1 }     // placed: at 3am
{ type: 'grill', id: 'the-15' }                // grilled: grill holds 4
```
