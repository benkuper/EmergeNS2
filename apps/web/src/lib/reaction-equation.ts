export function reactionEquation(left: readonly string[], right: readonly string[], reversible = false) {
  return `${left.join(' + ') || '∅'} ${reversible ? '⇌' : '→'} ${right.join(' + ') || '∅'}`
}
