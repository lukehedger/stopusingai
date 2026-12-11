import { expect, test } from 'bun:test'
import fc from 'fast-check'

import { Qty } from './shell'

const QTYS: unknown[] = [1, 2, 3, 4, 5]
const anything = fc.oneof(fc.integer({ min: -10, max: 10 }), fc.anything())

test('the request schema parses a quantity of 1 to 5, and nothing else', () => {
  fc.assert(
    fc.property(anything, value => {
      expect(Qty.safeParse(value).success).toBe(QTYS.includes(value))
    }),
  )
})
