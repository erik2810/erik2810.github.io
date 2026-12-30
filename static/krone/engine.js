// Spiellogik ohne DOM. Ein Match speichert nur seine Aufnahmen; Stand und Statistik
// werden immer daraus neu berechnet. Dadurch ist "Rückgängig" beliebig weit möglich.
//
// Aufnahme als Text:
//   "60"            Summe, 3 Darts
//   "40/2"          Finish mit 2 Darts
//   "T20 S5 M"      einzelne Darts (S/D/T + Zahl, D25 = Bull, M = daneben)
//   "!" | "T20 S5!" überworfen

export const START = 501, LEGS = 3, SETS = 2, DAYS = 10;
export const PAIRS = [[0, 1], [1, 2], [2, 0]];

const T = `170 T20 T20 D25|167 T20 T19 D25|164 T20 T18 D25|161 T20 T17 D25|160 T20 T20 D20|158 T20 T20 D19|157 T20 T19 D20|156 T20 T20 D18|155 T20 T19 D19|154 T20 T18 D20|153 T20 T19 D18|152 T20 T20 D16|151 T20 T17 D20|150 T20 T18 D18|149 T20 T19 D16|148 T20 T20 D14|147 T20 T17 D18|146 T20 T18 D16|145 T20 T19 D14|144 T20 T20 D12|143 T20 T17 D16|142 T20 T14 D20|141 T20 T19 D12|140 T20 T20 D10|139 T20 T13 D20|138 T20 T18 D12|137 T20 T19 D10|136 T20 T20 D8|135 T20 T17 D12|134 T20 T14 D16|133 T20 T19 D8|132 T20 T16 D12|131 T20 T13 D16|130 T20 T18 D8|129 T19 T16 D12|128 T18 T14 D16|127 T20 T17 D8|126 T19 T19 D6|125 T20 T19 D4|124 T20 T16 D8|123 T19 T16 D9|122 T18 T18 D7|121 T20 T11 D14|120 T20 S20 D20|119 T19 T12 D13|118 T20 S18 D20|117 T20 S17 D20|116 T20 S16 D20|115 T20 S15 D20|114 T20 S14 D20|113 T20 S13 D20|112 T20 S12 D20|111 T20 S11 D20|110 T20 S10 D20|109 T20 S9 D20|108 T20 S16 D16|107 T19 S10 D20|106 T20 S10 D18|105 T20 S13 D16|104 T18 S10 D20|103 T19 S10 D18|102 T20 S10 D16|101 T17 S10 D20|100 T20 D20|99 T19 S10 D16|98 T20 D19|97 T19 D20|96 T20 D18|95 T19 D19|94 T18 D20|93 T19 D18|92 T20 D16|91 T17 D20|90 T18 D18|89 T19 D16|88 T20 D14|87 T17 D18|86 T18 D16|85 T15 D20|84 T20 D12|83 T17 D16|82 T14 D20|81 T19 D12|80 T20 D10|79 T19 D11|78 T18 D12|77 T19 D10|76 T20 D8|75 T17 D12|74 T14 D16|73 T19 D8|72 T16 D12|71 T13 D16|70 T18 D8|69 T19 D6|68 T20 D4|67 T17 D8|66 T10 D18|65 T19 D4|64 T16 D8|63 T13 D12|62 T10 D16|61 T15 D8|60 S20 D20|59 S19 D20|58 S18 D20|57 S17 D20|56 S16 D20|55 S15 D20|54 S14 D20|53 S13 D20|52 S12 D20|51 S11 D20|50 S10 D20|49 S9 D20|48 S16 D16|47 S15 D16|46 S6 D20|45 S13 D16|44 S12 D16|43 S11 D16|42 S10 D16|41 S9 D16|39 S7 D16|37 S5 D16|35 S3 D16|33 S1 D16|31 S15 D8|29 S13 D8|27 S11 D8|25 S9 D8|23 S7 D8|21 S5 D8|19 S3 D8|17 S1 D8|15 S7 D4|13 S5 D4|11 S3 D4|9 S1 D4|7 S3 D2|5 S1 D2|3 S1 D1`;
export const TABLE = new Map(T.split('|').map(r => { const [n, ...d] = r.split(' '); return [+n, d]; }));
for (let d = 1; d <= 20; d++) TABLE.set(d * 2, ['D' + d]);

export const dartValue = d => d === 'M' ? 0 : ({ S: 1, D: 2, T: 3 })[d[0]] * +d.slice(1);

const SINGLES = [...Array(20)].map((_, i) => 'S' + (i + 1)).concat('S25');
const DOUBLES = [...Array(20)].map((_, i) => 'D' + (i + 1)).concat('D25');
const TREBLES = [...Array(20)].map((_, i) => 'T' + (i + 1));
const ALL = [...SINGLES, ...DOUBLES, ...TREBLES];
const LIKED = [20, 16, 18, 8, 12, 10, 4, 14, 6, 2]; // Doppel, die sich gut halbieren lassen
const setupCost = d => d[0] === 'S' ? (d === 'S25' ? 5 : 0) : d[0] === 'T' ? 3 + (20 - +d.slice(1)) * .35 : d === 'D25' ? 9 : 14;
const doubleCost = d => { const i = LIKED.indexOf(+d.slice(1)); return i < 0 ? (d === 'D25' ? 8 : 9) : i * .6; };

const memo = new Map();
/** Beste Wege zum Doppel mit höchstens `darts` Darts; der bekannteste zuerst. */
export function checkouts(rest, darts = 3, max = 3) {
  if (rest < 2 || rest > 170) return [];
  const key = rest + ':' + darts;
  if (!memo.has(key)) {
    const found = [];
    const walk = (left, path, cost) => {
      const n = darts - path.length;
      for (const d of DOUBLES) if (dartValue(d) === left) found.push([[...path, d], cost + doubleCost(d) + path.length * 12]);
      if (n < 2) return;
      for (const d of ALL) {
        const l = left - dartValue(d);
        if (l < 2 || l > (n - 1 === 2 ? 110 : 50)) continue;
        walk(l, [...path, d], cost + setupCost(d));
      }
    };
    walk(rest, [], 0);
    found.sort((a, b) => a[1] - b[1]);
    const std = TABLE.get(rest), out = [], seen = new Set();
    const add = r => { const k = [...r.slice(0, -1)].sort().join() + r.at(-1); if (!seen.has(k)) { seen.add(k); out.push(r); } };
    if (std && std.length <= darts) add(std);
    for (const [r] of found) { if (out.length >= 5) break; if (!out[0] || r.length <= out[0].length) add(r); }
    memo.set(key, out);
  }
  return memo.get(key).slice(0, max);
}
export const canFinish = (rest, darts = 3) => checkouts(rest, darts, 1).length > 0;
export const minDarts = rest => [1, 2, 3].find(n => canFinish(rest, n)) ?? 0;

const reachable = new Set([0]);
{ const v = ['M', ...ALL].map(dartValue); for (const a of v) for (const b of v) for (const c of v) reachable.add(a + b + c); }
export const validScore = n => Number.isInteger(n) && reachable.has(n);

export function parseVisit(v) {
  const bust = v.endsWith('!'), s = bust ? v.slice(0, -1) : v;
  if (!s) return { score: 0, thrown: 0, darts: 3, bust };
  if (/^\d/.test(s)) { const [n, d] = s.split('/'); return { score: bust ? 0 : +n, thrown: +n, darts: +(d || 3), bust }; }
  const list = s.split(' '), sum = list.reduce((a, d) => a + dartValue(d), 0);
  return { score: bust ? 0 : sum, thrown: sum, darts: bust ? 3 : list.length, bust, list };
}

/** Zustand eines Darts innerhalb der Aufnahme: 'bust' | 'win' | 'go'. */
export function dartState(rest, list) {
  const left = rest - list.reduce((a, d) => a + dartValue(d), 0);
  if (left === 0 && list.at(-1)[0] === 'D') return 'win';
  return left < 2 ? 'bust' : 'go';
}

/** Spielt ein Match aus seinen Aufnahmen nach. */
export function replay(m) {
  const st = { sets: [], setWins: [0, 0], legs: [], winner: null, turn: 0, rest: [START, START], manual: !!m.r };
  if (m.r) {
    for (const s of m.r) { st.sets.push([...s]); st.setWins[s[0] > s[1] ? 0 : 1]++; }
    st.winner = st.setWins[0] >= SETS ? 0 : st.setWins[1] >= SETS ? 1 : null;
    return st;
  }
  const first = m.first ?? 0;
  let set = [0, 0], leg;
  const newLeg = () => {
    const starter = (first + st.sets.length - 1 + set[0] + set[1]) % 2;
    leg = { set: st.sets.length - 1, starter, winner: null, visits: [] };
    st.legs.push(leg); st.turn = starter; st.rest = [START, START];
  };
  const newSet = () => { set = [0, 0]; st.sets.push(set); newLeg(); };
  newSet();
  for (const raw of m.v || []) {
    if (st.winner !== null) break;
    const v = parseVisit(raw), p = st.turn, before = st.rest[p];
    st.rest[p] -= v.score;
    leg.visits.push({ ...v, p, before, after: st.rest[p] });
    if (st.rest[p] > 0) { st.turn = 1 - p; continue; }
    leg.winner = p; set[p]++;
    if (set[p] < LEGS) { newLeg(); continue; }
    st.setWins[p]++;
    if (st.setWins[p] >= SETS) st.winner = p; else newSet();
  }
  st.leg = leg;
  return st;
}

/** Gültige Satzergebnisse für nachgetragene Matches. */
export function validResult(r) {
  if (!Array.isArray(r) || r.length < 2 || r.length > 3) return false;
  const w = [0, 0];
  for (let i = 0; i < r.length; i++) {
    const [a, b] = r[i];
    if (!((a === LEGS && b >= 0 && b < LEGS) || (b === LEGS && a >= 0 && a < LEGS))) return false;
    if (w[0] === SETS || w[1] === SETS) return false;
    w[a > b ? 0 : 1]++;
  }
  return w[0] === SETS || w[1] === SETS;
}

export const blank = () => ({ played: 0, wins: 0, setsW: 0, setsL: 0, legsW: 0, legsL: 0, points: 0, darts: 0, score: 0,
  f9d: 0, f9s: 0, c60: 0, c100: 0, c140: 0, c180: 0, highScore: 0, highFinish: 0, bestLeg: 0, chances: 0, finishes: 0, busts: 0 });

/** Statistik eines Spielers (Seite 0/1) in einem Match auf `s` addieren. */
export function addStats(s, st, side) {
  if (st.winner !== null) { s.played++; if (st.winner === side) s.wins++; s.setsW += st.setWins[side]; s.setsL += st.setWins[1 - side];
    for (const x of st.sets) { s.legsW += x[side]; s.legsL += x[1 - side]; } }
  for (const l of st.legs) {
    const vs = l.visits.filter(v => v.p === side);
    let darts = 0;
    vs.forEach((v, i) => {
      darts += v.darts; s.darts += v.darts; s.score += v.score;
      if (i < 3) { s.f9d += v.darts; s.f9s += v.score; }
      if (v.score === 180) s.c180++; else if (v.score >= 140) s.c140++; else if (v.score >= 100) s.c100++; else if (v.score >= 60) s.c60++;
      s.highScore = Math.max(s.highScore, v.score);
      if (v.bust) s.busts++;
      if (canFinish(v.before)) s.chances++;
      if (v.after === 0) { s.finishes++; s.highFinish = Math.max(s.highFinish, v.before); }
    });
    if (l.winner === side && (!s.bestLeg || darts < s.bestLeg)) s.bestLeg = darts;
  }
  return s;
}
export const avg = s => s.darts ? s.score / s.darts * 3 : null;
export const first9 = s => s.f9d ? s.f9s / s.f9d * 3 : null;
export const quote = s => s.chances ? s.finishes / s.chances * 100 : null;

/** Statistik je Spieler über eine Liste von Matches. */
export function collect(matches) {
  const out = [blank(), blank(), blank()];
  for (const m of matches) { const st = replay(m); addStats(out[m.a], st, 0); addStats(out[m.b], st, 1); }
  return out;
}

export const matchId = (season, day, pair) => `s${season}-d${day}-m${pair}`;
export const finalId = season => `s${season}-final`;

/** Tabelle, Tageskronen, Finale und Meister einer Saison. */
export function season(no, all) {
  const league = all.filter(m => m.s === no && !m.final);
  const stats = collect(league.filter(m => replay(m).winner !== null));
  const days = [...Array(DAYS)].map(() => ({ pts: [0, 0, 0], done: 0, king: null }));
  for (const m of league) {
    const w = replay(m).winner;
    if (w === null) continue;
    const d = days[m.d - 1]; d.done++; d.pts[w ? m.b : m.a]++;
  }
  const kronen = [0, 0, 0];
  for (const d of days) if (d.done === 3) { const k = d.pts.indexOf(2); if (k >= 0) { d.king = k; kronen[k]++; } }
  stats.forEach((s, i) => { s.points = s.wins; s.kronen = kronen[i]; });
  const done = days.reduce((a, d) => a + d.done, 0), complete = done === DAYS * 3;
  const cmp = (a, b) => stats[b].points - stats[a].points
    || (stats[b].setsW - stats[b].setsL) - (stats[a].setsW - stats[a].setsL)
    || (stats[b].legsW - stats[b].legsL) - (stats[a].legsW - stats[a].legsL)
    || (avg(stats[b]) ?? 0) - (avg(stats[a]) ?? 0) || a - b;
  const order = [0, 1, 2].sort(cmp);
  const tie = complete && stats[order[0]].points === stats[order[1]].points;
  const finalists = tie ? [order[0], order[1]] : null;
  let final = tie ? all.find(m => m.s === no && m.final) ?? null : null;
  if (final && !(finalists.includes(final.a) && finalists.includes(final.b))) final = null;
  let champion = complete && !tie ? order[0] : null;
  if (final) { const w = replay(final).winner; if (w !== null) champion = w ? final.b : final.a; }
  // Platzierung: wie die Tabelle, nur der Finalsieger steht immer oben. Ohne Ergebnis gibt es keine Plätze.
  const table = champion === null ? order : [champion, ...order.filter(i => i !== champion)];
  const place = [0, 1, 2].map(i => done ? table.indexOf(i) + 1 : null);
  const open = days.findIndex(d => d.done < 3);
  return { stats, days, order: table, place, done, complete, tie, finalists, final, champion, currentDay: open < 0 ? DAYS : open + 1 };
}
