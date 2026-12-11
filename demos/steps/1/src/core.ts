// The kitchen's rules. Pure: no I/O, no clock, no shell.

export type Order = { id: string; sausage: string; qty: number }
export type Ticket = { status: string; order: Order }

export type State = { stock: Record<string, number>; tickets: Record<string, Ticket> }

export type Command =
  | { type: 'place'; order: Order; hour: number }
  | { type: 'grill'; id: string }
  | { type: 'serve'; id: string }

export type Event = { type: string; ticket: Ticket }

export type Rejected = { rejected: string }
const reject = (why: string): Rejected => ({ rejected: why })

export const GRILL_SPACE = 4
export const OPENS = 11
export const CLOSES = 23

// The only ways a ticket moves on.
const grill = (ticket: Ticket): Ticket => ({ status: 'grilling', order: ticket.order })
const serve = (ticket: Ticket): Ticket => ({ status: 'served', order: ticket.order })

/** How many sausages a ticket has on the grill. */
export function onGrill(ticket: Ticket): number {
  switch (ticket.status) {
    case 'placed':
      return 0
    case 'grilling':
      return ticket.order.qty
    case 'served':
      return 0
    default:
      return 0
  }
}

export const grillLoad = (state: State): number =>
  Object.values(state.tickets).reduce((sum, ticket) => sum + onGrill(ticket), 0)

// Each kitchen rule, as a pure check on the state.
export const isOpen = (hour: number) => hour >= OPENS && hour < CLOSES
export const isInStock = (state: State, order: Order) =>
  state.stock[order.sausage] >= order.qty
export const fitsOnGrill = (state: State, ticket: Ticket) =>
  grillLoad(state) + ticket.order.qty <= GRILL_SPACE
/** Never grill veggie next to beef. */
export const matchesGrill = (state: State, ticket: Ticket) =>
  Object.values(state.tickets)
    .filter(other => onGrill(other) > 0)
    .every(other => other.order.sausage === ticket.order.sausage)

/** The decider: a command becomes events only when it keeps every rule. */
export function decide(state: State, command: Command): Event[] | Rejected {
  switch (command.type) {
    case 'place': {
      const { order, hour } = command
      if (!isOpen(hour)) return reject('closed')
      if (!isInStock(state, order)) return reject('out of stock')
      return [{ type: 'placed', ticket: { status: 'placed', order } }]
    }
    case 'grill': {
      const ticket = state.tickets[command.id]
      if (ticket?.status !== 'placed') return reject('not placed')
      if (!fitsOnGrill(state, ticket)) return reject('grill full')
      if (!matchesGrill(state, ticket)) return reject('cross-contamination')
      return [{ type: 'grilled', ticket: grill(ticket) }]
    }
    case 'serve': {
      const ticket = state.tickets[command.id]
      if (ticket?.status !== 'grilling') return reject('not grilled')
      return [{ type: 'served', ticket: serve(ticket) }]
    }
    default:
      return reject('unknown command')
  }
}

export function evolve(state: State, event: Event): State {
  const { order } = event.ticket
  const stock =
    event.type === 'placed'
      ? { ...state.stock, [order.sausage]: state.stock[order.sausage] - order.qty }
      : state.stock

  return { stock, tickets: { ...state.tickets, [order.id]: event.ticket } }
}
