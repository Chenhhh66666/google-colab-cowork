import { assert, test } from 'orca/testing'
import { sampleSnapshot, emptySnapshot } from './fixtures'
import { accountRemaining, computeSummary, estimateRemaining, formatBytes, formatDuration } from './presentation'

test('unknown balances are not reported as zero or treated as fully known', () => {
  const s = emptySnapshot()
  assert.equal(computeSummary(s.colab).balance, null)
  assert.equal(computeSummary(s.colab).active, null)
  s.colab.accounts = [{ alias: 'free', email: '', balance: null, rate: null, active: null }]
  assert.equal(computeSummary(s.colab).partial, true)
  assert.equal(computeSummary(s.colab).uncertain, true)
  assert.equal(formatBytes(null), '大小未知')
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(1500000000), '1.5 GB')
})
test('remaining time divides pooled balance by the current burn rate', () => {
  const s = sampleSnapshot()
  const remaining = estimateRemaining(s.colab)
  assert.equal(remaining.partial, false)
  assert.equal(remaining.unlimited, false)
  assert.equal(remaining.hours!.toFixed(1), '327.6')
  assert.equal(formatDuration(remaining.hours), '约 14 天')
  assert.equal(accountRemaining(s.colab.accounts[0]).unlimited, true)
  assert.equal(accountRemaining(s.colab.accounts[1]).hours!.toFixed(1), '140.7')
  assert.equal(formatDuration(0.5), '不足 1 小时')
  assert.equal(formatDuration(5.44), '约 5.4 小时')
  assert.equal(formatDuration(20.2), '约 20 小时')
  assert.equal(formatDuration(4998.5), '约 208 天')
  assert.equal(formatDuration(24 * 400), '约 1.1 年')
  assert.equal(formatDuration(null), '—')
  // A missing rate is unknown, never silently treated as zero consumption.
  const unknown = sampleSnapshot()
  unknown.colab.accounts[1].rate = null
  const partial = estimateRemaining(unknown.colab)
  assert.equal(partial.partial, true)
  assert.equal(partial.unlimited, false)
  assert.equal(partial.hours, null)
  assert.equal(estimateRemaining(emptySnapshot().colab).hours, null)
})

test('disabled Colab accounts are excluded from pooled balance, rate, active count and remaining estimate', () => {
  const s = sampleSnapshot()
  s.colab.accounts[1].enabled = false
  s.colab.accounts[1].balance = null
  s.colab.accounts[1].rate = null
  s.colab.accounts[1].active = null
  const summary = computeSummary(s.colab)
  assert.equal(summary.enabledCount, 1)
  assert.equal(summary.disabledCount, 1)
  assert.equal(summary.balance, 200)
  assert.equal(summary.partial, false)
  assert.equal(summary.active, 0)
  assert.equal(summary.sessions.length, 0)
  const rem = estimateRemaining(s.colab)
  assert.equal(rem.unlimited, true)
  assert.equal(rem.partial, false)
  assert.equal(accountRemaining(s.colab.accounts[1]).hours, null)

  // All disabled: no partial warning, clean null balance
  s.colab.accounts[0].enabled = false
  const none = computeSummary(s.colab)
  assert.equal(none.enabledCount, 0)
  assert.equal(none.disabledCount, 2)
  assert.equal(none.balance, null)
  assert.equal(none.partial, false)
})
