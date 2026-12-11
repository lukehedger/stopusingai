// Noxrat Hotdogs order handler. It works. Don't touch it.
import { grillOrder, serveOrder } from './grill'
import { placeOrder } from './orders'

export async function handle(body: string, hour: number): Promise<any> {
  const request = JSON.parse(body)
  const now = new Date()

  if (request.type == 'place') {
    if (now.getHours() > 23) return { status: 400, body: 'closed' }
    return placeOrder(request)
  }
  if (request.type == 'grill') return grillOrder(request)
  if (request.type == 'serve') return serveOrder(request)
}
