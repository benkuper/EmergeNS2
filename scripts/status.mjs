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
    'See [Backlog.csv](Backlog.csv) for the full acceptance criteria.',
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
  ].join('\n'),
)
