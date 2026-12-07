// The iOS build's rules that need no Xcode.
import { expect, test } from 'bun:test'
import { associatedDomains, prefixProblem } from './ios'

test('a phone build under the team prefix is fine; another prefix would trap the store build', () => {
  expect(
    prefixProblem('TSAD7CQ4HH', 'TSAD7CQ4HH', 'com.example.app')
  ).toBeNull()
  const problem = prefixProblem('E5ZY5BQFN8', 'TSAD7CQ4HH', 'com.example.app')
  expect(problem).toContain('E5ZY5BQFN8')
  expect(problem).toContain('iOS Team Provisioning Profile: com.example.app')
  expect(problem).toContain('--legacy-prefix')
})

test("an app's links are its Associated Domains, one applinks: entry a domain; none without appLinks", () => {
  expect(associatedDomains(undefined)).toBeNull()
  expect(
    associatedDomains({ domains: ['example.com', 'www.example.com'] })
  ).toBe(
    '<key>com.apple.developer.associated-domains</key><array><string>applinks:example.com</string><string>applinks:www.example.com</string></array>'
  )
})
