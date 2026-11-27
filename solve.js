// Fast drop-in for makefun-diff 1.0.0 (make.fun's line diff): run({ old, new }) returns the same
// "makefun-diff/1" patch string the reference returns, for every input. Written from the rule in
// the reference header, not from its code: the algorithm is the same (line cut after every "\n",
// common prefix then common suffix, Myers's greedy furthest-reaching search with the deletion
// winning ties, hunks with 3 lines of context merged across gaps of at most 6 kept lines), but
// the machinery is built for speed:
//
//   - lines are hashed to small integer ids once per case, so the search compares integers in
//     typed arrays instead of strings;
//   - the search keeps, for every edit count d, one Int32Array of furthest old-line counts per
//     diagonal (the trace), with no per-step object allocation;
//   - the winning path is recovered by walking the trace backwards, recomputing each step's
//     choice from the previous row with the same guards and tie-break the forward pass used,
//     which makes the recovered script identical to the one the forward search found.
//
// Nothing is cached between cases: the id map and every array are made fresh inside run().

const KEEP = 0;
const DEL = 1;
const INS = 2;
const CONTEXT = 3;

/** Cut a text into lines after every "\n"; a trailing piece with no "\n" is a line too. */
function cutLines(text) {
  const lines = [];
  let start = 0;
  let cut;
  while ((cut = text.indexOf('\n', start)) !== -1) {
    lines.push(text.slice(start, cut + 1));
    start = cut + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/** Give every distinct line an integer id (one map per case) and return the id sequence. */
function lineIds(lines, ids) {
  const out = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    out[i] = id;
  }
  return out;
}

/**
 * The edit runs of the middle slices A[a0 .. a0+n) into B[b0 .. b0+m), as [kind, count] pairs in
 * order. Forward greedy Myers exactly as the rule states: for d = 0, 1, 2, ... and diagonals
 * k = x - y from -d to d step 2, the furthest x on k is max over the deletion candidate
 * (x of diagonal k-1 at d-1, plus one) and the insertion candidate (x of diagonal k+1 at d-1),
 * the deletion winning ties; a candidate that would move past either end does not exist; from
 * the chosen point, equal lines are followed as far as they go (the snake). The first diagonal
 * (in that order) whose snake reaches both ends ends the search.
 */
function middleRuns(A, a0, n, B, b0, m) {
  // The trace is one flat Int32Array: row d (diagonals -d..d step 2, at index k + d within the
  // row) starts at d*d, since the rows before it hold 1 + 3 + ... + (2d-1) = d*d entries. Each
  // entry is the furthest x after the snake, or -1 when the diagonal was never reached. The
  // array grows geometrically; slots of the wrong parity are never read.
  let cap = 1 << 20;
  let trace = new Int32Array(cap);
  let winD = -1;
  let winK = 0;

  {
    // d = 0: the snake from (0, 0).
    let x = 0;
    let y = 0;
    while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
      x++;
      y++;
    }
    trace[0] = x;
    if (x === n && y === m) {
      winD = 0;
    }
  }

  for (let d = 1; winD < 0 && d <= n + m; d++) {
    const need = (d + 1) * (d + 1);
    if (need > cap) {
      let next = cap;
      while (next < need) next *= 4;
      const grown = new Int32Array(next);
      grown.set(trace);
      trace = grown;
      cap = next;
    }
    const prevRow = (d - 1) * (d - 1);
    const curRow = d * d;
    for (let k = -d; k <= d; k += 2) {
      // Deletion candidate: from diagonal k-1 of d-1, one more old line.
      let delX = -1;
      if (k > -d) {
        const pv = trace[prevRow + k + d - 2];
        if (pv >= 0 && pv < n) delX = pv + 1;
      }
      // Insertion candidate: from diagonal k+1 of d-1, one more new line, so the new
      // y (= x - k) must stay within the new text.
      let insX = -1;
      if (k < d) {
        const pv = trace[prevRow + k + d];
        if (pv >= 0 && pv - k <= m) insX = pv;
      }
      if (delX < 0 && insX < 0) {
        trace[curRow + k + d] = -1;
        continue;
      }
      let x = delX >= insX ? delX : insX;
      let y = x - k;
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
        x++;
        y++;
      }
      trace[curRow + k + d] = x;
      if (x === n && y === m) {
        winD = d;
        winK = k;
        break;
      }
    }
  }
  if (winD < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack: at (d, k) the forward choice is recomputed from row d-1 with the same guards
  // and tie-break, so the recovered path is the one the forward search took. Pieces are gathered
  // in reverse (snake, edit, snake, edit, ...), then flipped and merged.
  const pieces = []; // flat [kind, count, kind, count, ...] in reverse order
  let d = winD;
  let k = winK;
  let x = trace[d * d + k + d];
  while (d > 0) {
    const prevRow = (d - 1) * (d - 1);
    let delX = -1;
    if (k > -d) {
      const pv = trace[prevRow + k + d - 2];
      if (pv >= 0 && pv < n) delX = pv + 1;
    }
    let insX = -1;
    if (k < d) {
      const pv = trace[prevRow + k + d];
      if (pv >= 0 && pv - k <= m) insX = pv;
    }
    if (delX >= insX) {
      const snake = x - delX;
      if (snake > 0) pieces.push(KEEP, snake);
      pieces.push(DEL, 1);
      x = delX - 1;
      k -= 1;
    } else {
      const snake = x - insX;
      if (snake > 0) pieces.push(KEEP, snake);
      pieces.push(INS, 1);
      x = insX;
      k += 1;
    }
    d--;
  }
  if (x > 0) pieces.push(KEEP, x);

  const runs = [];
  for (let i = pieces.length - 2; i >= 0; i -= 2) {
    const kind = pieces[i];
    const count = pieces[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** One line as the patch writes it: op + line, plus "\n%\n" when the line had no newline. */
function written(op, line, bare) {
  return bare ? op + line + '\n%\n' : op + line;
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: the patch string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const aLines = cutLines(input.old);
  const bLines = cutLines(input.new);
  const n = aLines.length;
  const m = bLines.length;
  const ids = new Map();
  const A = lineIds(aLines, ids);
  const B = lineIds(bLines, ids);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  const minNM = n < m ? n : m;
  while (prefix < minNM && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const mid = middleRuns(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // Change runs: each a stretch of deletions and insertions between two kept lines, recorded by
  // the old/new line it starts at and how many lines of each kind it holds.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const kind = runs[i][0];
    const count = runs[i][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // Hunks: change runs at most 2*CONTEXT kept lines apart share one hunk.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // Only a text's last line can lack its newline.
  const aBare = n > 0 && aLines[n - 1].charCodeAt(aLines[n - 1].length - 1) !== 10;
  const bBare = m > 0 && bLines[m - 1].charCodeAt(bLines[m - 1].length - 1) !== 10;

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - CONTEXT > 0 ? first.o - CONTEXT : 0;
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', aLines[at], at === n - 1 && aBare));
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push(written('-', aLines[idx], idx === n - 1 && aBare));
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push(written('+', bLines[idx], idx === m - 1 && bBare));
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at], at === n - 1 && aBare));
  }
  return out.join('');
}
