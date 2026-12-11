// Everything the kitchen knows, saved to the database. It's a bit slow.
export const kitchen: any = { beef: 20, veggie: 20, grill: [], orders: {} }

export const db = { save: (_: any) => new Promise(resolve => setTimeout(resolve, 20)) }
