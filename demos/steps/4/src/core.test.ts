import { expect, test } from 'bun:test'
import fc from 'fast-check'

import { decide, evolve, grillLoad, GRILL_SPACE } from './core'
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

const id = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f')
const command: fc.Arbitrary<Command> = fc.oneof(
  fc.record({
    type: fc.constant('place' as const),
    order: fc.record({
      id,
      sausage: fc.constantFrom('beef' as const, 'veggie' as const),
      qty: fc.integer({ min: 1, max: 5 }).map(n => n as Qty),
    }),
    hour: fc.constant(12),
  }),
  fc.record({ type: fc.constant('grill' as const), id }),
  fc.record({ type: fc.constant('serve' as const), id }),
)

test('whatever happens, the kitchen keeps its rules', () => {
  fc.assert(
    fc.property(fc.array(command, { maxLength: 40 }), commands => {
      let state = opening
      for (const next of commands) {
        const result = decide(state, next)
        if ('rejected' in result) continue
        const before = state
        state = result.reduce(evolve, state)

        if (next.type === 'place') {
          const { sausage, qty } = next.order
          expect(state.stock[sausage]).toBe(before.stock[sausage] - qty)
        }
        expect(state.stock.beef).toBeGreaterThanOrEqual(0)
        expect(state.stock.veggie).toBeGreaterThanOrEqual(0)
        expect(grillLoad(state)).toBeLessThanOrEqual(GRILL_SPACE)
      }
    }),
    { numRuns: 300 },
  )
})

const one = { id: 'a', sausage: 'beef' as const, qty: 1 as Qty }

test('the decider places an order only from 11:00 until 23:00', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 23 }), hour => {
      const decided = decide(opening, { type: 'place', order: one, hour })
      expect('rejected' in decided).toBe(hour < 11 || hour >= 23)
    }),
  )
})
