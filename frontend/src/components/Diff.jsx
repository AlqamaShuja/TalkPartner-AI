const toks = (s) => (s || '').split(/\s+/).filter(Boolean)
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9']/g, '')

/** The corrected sentence with the words that changed highlighted. */
export default function Diff({ said, better }) {
  const a = toks(said).map(norm)
  const b = toks(better)
  const bn = b.map(norm)
  // longest common subsequence -> which words of `better` are new
  const dp = Array.from({ length: a.length + 1 }, () => new Array(bn.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = bn.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === bn[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const keep = new Set()
  for (let i = 0, j = 0; i < a.length && j < bn.length;) {
    if (a[i] === bn[j]) { keep.add(j); i++; j++ } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++
  }
  return <span>{b.map((t, j) => (
    <span key={j}>{keep.has(j) || !norm(t) ? t : <mark className="diff-new">{t}</mark>}{' '}</span>
  ))}</span>
}

