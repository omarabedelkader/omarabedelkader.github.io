// How alike two strings are, from 0 to 1: twice the characters in common blocks over
// the total length (Ratcliff and Obershelp's measure, as in Python's difflib).

function longestMatch(a, b, positions, aStart, aEnd, bStart, bEnd) {
  let best = { a: aStart, b: bStart, size: 0 };
  let lengths = new Map();
  for (let i = aStart; i < aEnd; i += 1) {
    const next = new Map();
    for (const j of positions.get(a[i]) ?? []) {
      if (j < bStart) continue;
      if (j >= bEnd) break;
      const size = (lengths.get(j - 1) ?? 0) + 1;
      next.set(j, size);
      if (size > best.size) best = { a: i - size + 1, b: j - size + 1, size };
    }
    lengths = next;
  }
  return best;
}

export function similarity(a, b) {
  if (!a && !b) return 1;
  const positions = new Map();
  [...b].forEach((char, index) => {
    if (!positions.has(char)) positions.set(char, []);
    positions.get(char).push(index);
  });
  let matched = 0;
  const queue = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [aStart, aEnd, bStart, bEnd] = queue.pop();
    const match = longestMatch(a, b, positions, aStart, aEnd, bStart, bEnd);
    if (!match.size) continue;
    matched += match.size;
    queue.push([aStart, match.a, bStart, match.b], [match.a + match.size, aEnd, match.b + match.size, bEnd]);
  }
  return (2 * matched) / (a.length + b.length);
}
