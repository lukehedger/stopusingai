// The shell: talks to the world (requests, the clock, the store) and hands
// the core only data it has parsed.
import { z } from 'zod'

import { decide, evolve } from './core'
import type { Command, State } from './core'

let state: State = { stock: { beef: 20, veggie: 20 }, tickets: {} }

// The boundary: what a request must be before the core sees it.
export const Qty = z.number().int().gte(1).lte(5).brand<'Qty'>()
const Id = z.string().min(1)
const Place = z.object({
  type: z.literal('place'),
  id: Id,
  sausage: z.enum(['beef', 'veggie']),
  qty: Qty,
})
const Move = z.object({ type: z.enum(['grill', 'serve']), id: Id })
const Request = z.union([Place, Move])

export type Response = { status: 200 | 400; body: string }

export function handle(body: unknown, hour: number): Response {
  const request = Request.safeParse(body)
  if (!request.success) return { status: 400, body: 'bad request' }

  const result = decide(state, toCommand(request.data, hour))
  if ('rejected' in result) return { status: 400, body: result.rejected }

  for (const event of result) state = evolve(state, event)
  return { status: 200, body: result.map(event => event.type).join(', ') }
}

/** What's in the kitchen right now, for the dashboard. */
export const kitchen = (): State => state

/** A parsed request as the core's command. */
function toCommand(request: z.infer<typeof Request>, hour: number): Command {
  if (request.type !== 'place') return { type: request.type, id: request.id }
  const { id, sausage, qty } = request
  return { type: 'place', order: { id, sausage, qty }, hour }
}
