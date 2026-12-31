/**
 * Sparse LDLᵀ for symmetric positive-definite systems with a fixed pattern.
 *
 * The network's shape never changes between solves, only its numbers do. So the
 * expensive part (choosing an elimination order, finding the fill-in) happens
 * once, and each Newton step only redoes the arithmetic: well under a
 * millisecond for ~1,300 junctions.
 *
 * Numeric phase follows Tim Davis's LDL (up-looking, elimination tree).
 */
export class SparseLDL {
  readonly n: number
  /** Values of the permuted upper triangle. Fill through `diag` and `off`, then `factor()`. */
  readonly ax: Float64Array
  /** diag[i]: index into `ax` of the diagonal entry for original row i. */
  readonly diag: Int32Array
  /** off[e]: index into `ax` of the entry coupling the two ends of edge e. */
  readonly off: Int32Array

  private readonly perm: Int32Array
  private readonly ap: Int32Array
  private readonly ai: Int32Array
  private readonly lp: Int32Array
  private readonly parent: Int32Array
  private readonly li: Int32Array
  private readonly lx: Float64Array
  private readonly d: Float64Array
  private readonly y: Float64Array
  private readonly pattern: Int32Array
  private readonly flag: Int32Array
  private readonly lnz: Int32Array
  private readonly work: Float64Array

  constructor(n: number, edges: ArrayLike<readonly [number, number]>) {
    this.n = n
    const adj: Set<number>[] = Array.from({ length: n }, () => new Set<number>())
    for (let e = 0; e < edges.length; e++) {
      const [a, b] = edges[e]
      if (a === b) continue
      adj[a].add(b)
      adj[b].add(a)
    }
    this.perm = minimumDegree(adj)
    const inv = new Int32Array(n)
    this.perm.forEach((old, k) => (inv[old] = k))

    // Upper triangle by column, diagonal last in each column.
    this.ap = new Int32Array(n + 1)
    const cols: number[][] = []
    let nnz = 0
    for (let k = 0; k < n; k++) {
      const col: number[] = []
      for (const j of adj[this.perm[k]]) if (inv[j] < k) col.push(inv[j])
      col.sort((x, y) => x - y)
      col.push(k)
      cols.push(col)
      nnz += col.length
      this.ap[k + 1] = nnz
    }
    this.ai = Int32Array.from(cols.flat())
    this.ax = new Float64Array(nnz)
    this.diag = new Int32Array(n)
    for (let k = 0; k < n; k++) this.diag[this.perm[k]] = this.ap[k + 1] - 1
    this.off = new Int32Array(edges.length).fill(-1)
    for (let e = 0; e < edges.length; e++) {
      const [a, b] = edges[e]
      if (a === b) continue
      const hi = Math.max(inv[a], inv[b])
      const lo = Math.min(inv[a], inv[b])
      for (let p = this.ap[hi]; p < this.ap[hi + 1]; p++) if (this.ai[p] === lo) this.off[e] = p
    }

    // Symbolic factorisation.
    this.parent = new Int32Array(n)
    this.flag = new Int32Array(n)
    this.lnz = new Int32Array(n)
    this.lp = new Int32Array(n + 1)
    for (let k = 0; k < n; k++) {
      this.parent[k] = -1
      this.flag[k] = k
      for (let p = this.ap[k]; p < this.ap[k + 1]; p++) {
        let i = this.ai[p]
        for (; this.flag[i] !== k; i = this.parent[i]) {
          if (this.parent[i] === -1) this.parent[i] = k
          this.lnz[i]++
          this.flag[i] = k
        }
      }
    }
    for (let k = 0; k < n; k++) this.lp[k + 1] = this.lp[k] + this.lnz[k]
    this.li = new Int32Array(this.lp[n])
    this.lx = new Float64Array(this.lp[n])
    this.d = new Float64Array(n)
    this.y = new Float64Array(n)
    this.pattern = new Int32Array(n)
    this.work = new Float64Array(n)
  }

  factor(): void {
    const { n, ap, ai, ax, lp, li, lx, d, y, pattern, flag, lnz, parent } = this
    for (let k = 0; k < n; k++) {
      y[k] = 0
      let top = n
      flag[k] = k
      lnz[k] = 0
      for (let p = ap[k]; p < ap[k + 1]; p++) {
        let i = ai[p]
        y[i] += ax[p]
        let len = 0
        for (; flag[i] !== k; i = parent[i]) {
          pattern[len++] = i
          flag[i] = k
        }
        while (len > 0) pattern[--top] = pattern[--len]
      }
      d[k] = y[k]
      y[k] = 0
      for (; top < n; top++) {
        const i = pattern[top]
        const yi = y[i]
        y[i] = 0
        const end = lp[i] + lnz[i]
        for (let p = lp[i]; p < end; p++) y[li[p]] -= lx[p] * yi
        const lki = yi / d[i]
        d[k] -= lki * yi
        li[end] = k
        lx[end] = lki
        lnz[i]++
      }
      if (!(d[k] > 0)) throw new Error(`matrix not positive definite at pivot ${k}`)
    }
  }

  /** Solves A x = b using the current factor. `out` may alias `b`. */
  solve(b: ArrayLike<number>, out: Float64Array): Float64Array {
    const { n, perm, lp, li, lx, d, work: x } = this
    for (let k = 0; k < n; k++) x[k] = b[perm[k]]
    for (let j = 0; j < n; j++) {
      const xj = x[j]
      if (xj !== 0) for (let p = lp[j]; p < lp[j + 1]; p++) x[li[p]] -= lx[p] * xj
    }
    for (let j = 0; j < n; j++) x[j] /= d[j]
    for (let j = n - 1; j >= 0; j--) {
      let s = x[j]
      for (let p = lp[j]; p < lp[j + 1]; p++) s -= lx[p] * x[li[p]]
      x[j] = s
    }
    for (let k = 0; k < n; k++) out[perm[k]] = x[k]
    return out
  }
}

/** Greedy minimum-degree elimination order. Street networks are near-planar, so this keeps fill tiny. */
function minimumDegree(adj: Set<number>[]): Int32Array {
  const n = adj.length
  const g = adj.map((s) => new Set(s))
  const done = new Uint8Array(n)
  const order = new Int32Array(n)
  const buckets: Set<number>[] = []
  const put = (i: number) => (buckets[g[i].size] ??= new Set()).add(i)
  for (let i = 0; i < n; i++) put(i)
  for (let k = 0; k < n; k++) {
    let deg = 0
    while (!buckets[deg]?.size) deg++
    const v = buckets[deg].values().next().value as number
    buckets[deg].delete(v)
    order[k] = v
    done[v] = 1
    const nb = [...g[v]].filter((u) => !done[u])
    for (const u of nb) buckets[g[u].size].delete(u)
    for (const u of nb) {
      g[u].delete(v)
      for (const w of nb) if (w !== u) g[u].add(w)
    }
    for (const u of nb) put(u)
  }
  return order
}
