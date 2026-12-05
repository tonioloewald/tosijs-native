// The iOS build's rules that need no Xcode.
import { expect, test } from 'bun:test'
import { prefixProblem } from './ios'

test('a phone build under the team prefix is fine; another prefix would trap the store build', () => {
  expect(
    prefixProblem('TSAD7CQ4HH', 'TSAD7CQ4HH', 'com.example.app')
  ).toBeNull()
  const problem = prefixProblem('E5ZY5BQFN8', 'TSAD7CQ4HH', 'com.example.app')
  expect(problem).toContain('E5ZY5BQFN8')
  expect(problem).toContain('iOS Team Provisioning Profile: com.example.app')
  expect(problem).toContain('--legacy-prefix')
})
