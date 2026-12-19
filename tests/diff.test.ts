import { test, expect } from 'nsh/test'
import { DiffView } from 'nsh/base'

test('native comparison distinguishes Unicode, whitespace and final newlines', () => {
  expect(DiffView.stats('行😀\n同', '行😄\n同')).toEqual({ added: 1, deleted: 1, hunks: 1 })
  expect(DiffView.stats('a', 'a ' ).hunks).toBe(1)
  expect(DiffView.stats('a', 'a\n').hunks).toBe(1)
  expect(DiffView.stats('same', 'same').hunks).toBe(0)
})

test('native comparison keeps separate changes across a long repeated middle', () => {
  const middle = 'line\n'.repeat(20_000)
  expect(DiffView.stats('x\n' + middle + 'z', 'y\n' + middle + 'end')).toEqual({ added: 2, deleted: 2, hunks: 2 })
})
