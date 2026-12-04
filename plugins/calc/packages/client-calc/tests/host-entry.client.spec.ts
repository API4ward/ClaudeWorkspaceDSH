import { expect, it } from 'vitest'
import { apply } from '../src/index.ts'

it('starts nothing on the Host', () => {
  expect(() => { apply() }).not.toThrow()
})
