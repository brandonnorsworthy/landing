import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseChangelog } from './changelog.ts'

void test('reads releases, groups and bullets in file order', () => {
  const text = [
    '# Changelog',
    '',
    '## 1.1.0 - 2027-02-01',
    '',
    '**New**',
    '- one',
    '- two',
    '',
    '**Fixed**',
    '- three',
    '',
    '## 1.0.0 - 2027-01-01',
    '**Changed**',
    '- four',
  ].join('\n')

  assert.deepEqual(parseChangelog(text), [
    {
      version: '1.1.0',
      date: '2027-02-01',
      groups: [
        { title: 'New', items: ['one', 'two'] },
        { title: 'Fixed', items: ['three'] },
      ],
    },
    { version: '1.0.0', date: '2027-01-01', groups: [{ title: 'Changed', items: ['four'] }] },
  ])
})

void test('handles CRLF and wrapped bullets', () => {
  const [release] = parseChangelog('## 1.0.0 - 2027-01-01\r\n**New**\r\n- a long\r\n  line\r\n')
  assert.deepEqual(release?.groups, [{ title: 'New', items: ['a long line'] }])
})

void test('keeps markup as plain text', () => {
  const [release] = parseChangelog('## 1.0.0 - 2027-01-01\n**New**\n- <img src=x onerror=alert(1)>')
  assert.deepEqual(release?.groups[0]?.items, ['<img src=x onerror=alert(1)>'])
})

void test('ignores text outside a release', () => {
  const text = '**New**\n- stray\n## 1.0.0 - 2027-01-01\n- no group\n## Unreleased\n**New**\n- not yet'
  assert.deepEqual(parseChangelog(text), [{ version: '1.0.0', date: '2027-01-01', groups: [] }])
})

void test("the repo's CHANGELOG.md parses, with no empty release", () => {
  const releases = parseChangelog(readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8'))
  assert.ok(releases.length > 0)
  for (const r of releases) {
    assert.ok(r.groups.length > 0, r.version)
    for (const g of r.groups) assert.ok(g.items.length > 0, `${r.version} ${g.title}`)
  }
})
