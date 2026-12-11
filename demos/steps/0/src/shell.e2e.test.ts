import { expect, test } from 'bun:test'

import { handle } from './shell'

// The only way to know it works: run the whole kitchen, database and all,
// and wait for the sausages to cook.
test('a customer gets a hotdog', async () => {
  expect((await handle(JSON.stringify({ type: 'place', id: 'a', sausage: 'beef', qty: 2 }), 12)).status).toBe(200)
  expect((await handle(JSON.stringify({ type: 'grill', id: 'a' }), 12)).status).toBe(200)
  await new Promise(resolve => setTimeout(resolve, 1500)) // cooking time
  expect((await handle(JSON.stringify({ type: 'serve', id: 'a' }), 12)).status).toBe(200)
}, 10_000)
