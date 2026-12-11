import { expect, test } from 'bun:test'

import { decide, evolve } from './core'
import type { Command, Qty, State } from './core'

const opening: State = { stock: { beef: 6, veggie: 6 }, tickets: {} }

function run(state: State, commands: Command[]): State {
  for (const command of commands) {
    const result = decide(state, command)
    if ('rejected' in result) throw new Error(result.rejected)
    state = result.reduce(evolve, state)
  }
  return state
}

test('an order is placed, grilled and served', () => {
  const order = { id: 'a', sausage: 'beef' as const, qty: 2 as Qty }
  const end = run(opening, [
    { type: 'place', order, hour: 12 },
    { type: 'grill', id: 'a' },
    { type: 'serve', id: 'a' },
  ])
  expect(end.tickets.a?.status).toBe('served')
})
