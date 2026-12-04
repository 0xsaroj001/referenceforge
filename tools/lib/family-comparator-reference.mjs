// Independent BigInt reference for the documented signed-i64 scoring domain.
const MAX = 2n ** 63n - 1n;
const MIN = -(2n ** 63n);
const abs = x => x < 0n ? -x : x;
const cap = x => x > MAX ? MAX : x;
export function referenceScore(truth, value, kind, tolerance) {
  if (truth === 0n) return -1n;
  const rule = BigInt.asIntN(32, kind);
  if (rule !== 1n && rule !== 2n) return truth === value ? 10000n : 0n;
  const distance = abs(value - truth);
  if (distance > MAX || rule === 2n && truth === MIN) return -1n;
  const error = rule === 1n ? distance : cap(distance * 10000n / abs(truth));
  if (tolerance <= 0n) return error === 0n ? 10000n : 0n;
  const window = cap(tolerance * 2n);
  return error >= window ? 0n : cap((window - error) * 10000n) / window;
}
export function referenceVectors() {
  const rows = [];
  for (const truth of [-(10n**18n), -1000000n, -1n, 1n, 100n, 1000000n, 10n**18n])
    for (const kind of [0n, 1n, 2n, 3n]) for (const tolerance of [0n, 1n, 100n])
      for (const delta of [-201n, -100n, -1n, 0n, 1n, 100n, 201n]) rows.push([truth, truth + delta, kind, tolerance]);
  for (const truth of [MIN, MAX, 0n]) for (const kind of [0n, 1n, 2n, (1n<<32n)+1n])
    for (const tolerance of [-1n, MAX]) rows.push([truth, truth === MAX ? MIN : MAX, kind, tolerance]);
  let seed = 0x52464731n;
  const next = () => {seed = BigInt.asUintN(64, seed * 6364136223846793005n + 1442695040888963407n); return BigInt.asIntN(64, seed);};
  for (let n = 0; n < 256; n++) rows.push([next(), next(), BigInt(n % 4), next()]);
  return rows;
}
export const wireBatch = rows => '{"batch":[' + rows.map(([t,m,c,b]) =>
  `{"ground_truth_value":${t},"miner_value":${m},"spec":[${c},${b}]}`).join(',') + ']}';
export const wireResult = rows => ({results: rows.map(row => {
  const score = referenceScore(...row); return score < 0n ? {error: 'COMPARATOR_REFUSED'} : {score: Number(score)};
})});
