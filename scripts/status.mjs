import { readFileSync, writeFileSync } from 'node:fs'
const labels = [
  'Foundations',
  'Working demo',
  'Static preview',
  'Research tools',
  'Lab deployment',
  'Scientific parity',
]
const items = readFileSync('Backlog.csv', 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => l.split(',').slice(0, 2))
const notes = JSON.parse(readFileSync('evidence.json', 'utf8'))
function row(label, list) {
  const n = list.filter(([id]) => notes[id]?.done).length
  const f = n / list.length
  return (
    '| ' +
    label +
    ' | ' +
    '█'.repeat(Math.round(f * 10)) +
    '░'.repeat(10 - Math.round(f * 10)) +
    ' | ' +
    Math.round(f * 100) +
    '% | ' +
    n +
    ' / ' +
    list.length +
    ' |'
  )
}
writeFileSync(
  'STATUS.md',
  [
    '# Delivery status',
    '',
    'Each backlog item counts once. Partial work stays open until its acceptance check passes. Percentages are rounded.',
    '',
    '| Milestone | Progress | Done | Checks passed |',
    '|---|---|---:|---:|',
    ...labels.map((l, i) =>
      row(
        'M' + i + ' · ' + l,
        items.filter((x) => x[1] === 'M' + i),
      ),
    ),
    row('**Overall**', items),
    '',
    '**Review needed** · Denis Kuperberg is the requested scientific reviewer. See the [review packet](docs/review/README.md) for the reference run and outstanding decisions.',
    '',
    '[Preview downloads](https://github.com/deniskup/EmergeNS2/releases) · [Capability matrix](docs/support.md) · [Acceptance criteria](Backlog.csv) · [CI checks](https://github.com/deniskup/EmergeNS2/actions)',
    '',
    '<details><summary>All 40 acceptance checks</summary>',
    '',
    '| Item | State | Evidence or next check |',
    '|---|---|---|',
    ...items.map(
      ([id]) =>
        '| ' +
        id +
        ' | ' +
        (notes[id]?.done ? 'Passed' : notes[id] ? 'Open' : 'Planned') +
        ' | ' +
        (notes[id]?.note ?? '—') +
        ' |',
    ),
    '',
    '</details>',
    '',
  ].join('\n'),
)
