import { db, kitchen } from './db'

export async function placeOrder(request: any) {
  if (request.qty) {
    if (request.sausage == 'beef') {
      if (kitchen.beef < request.qty) return { status: 400, body: 'out of stock' }
      kitchen.beef -= request.qty
    } else {
      if (kitchen.veggie < request.qty) return { status: 400, body: 'out of stock' }
      kitchen.veggie -= request.qty
    }
    kitchen.orders[request.id] = { ...request, status: 'placed' }
    await db.save(kitchen)
    return { status: 200, body: 'placed' }
  }
  return { status: 400, body: 'no quantity' }
}
