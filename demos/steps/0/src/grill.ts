import { db, kitchen } from './db'

// Opening hours are checked in shell.ts. Stock is checked in orders.ts.
export async function grillOrder(request: any) {
  const order = kitchen.orders[request.id]
  if (kitchen.grill.length >= 4) return { status: 400, body: 'grill full' }
  if (kitchen.grill.length && kitchen.grill[0].sausage != order.sausage)
    return { status: 400, body: 'cross-contamination' }
  order.status = 'grilling'
  kitchen.grill.push(order)
  await db.save(kitchen)
  return { status: 200, body: 'grilled' }
}

export async function serveOrder(request: any) {
  const order = kitchen.orders[request.id]
  if (order.status == 'placed') return { status: 400, body: 'not grilled' }
  order.status = 'served'
  kitchen.grill = kitchen.grill.filter((o: any) => o.id != request.id)
  await db.save(kitchen)
  return { status: 200, body: 'served' }
}
