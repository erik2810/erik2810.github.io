import * as E from './engine.js';
import * as Store from './store.js';
import { firebaseConfig, groupEmail } from './firebase-config.js';

const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem('krone-' + k); localStorage.setItem('krone-' + k, v); } catch { return null; } };
const f1 = n => n == null ? '-' : n.toFixed(1).replace('.', ',');
const pct = n => n == null ? '-' : Math.round(n) + ' %';
const pc = i => `--p:var(--p${i})`; // Flight-Farbe des Spielers
const DART = d => d === 'M' ? '0' : d === 'D25' ? 'Bull' : d === 'S25' ? '25' : d[0] === 'S' ? d.slice(1) : d;

const cloudOn = !!firebaseConfig && !window.claude?.use;
let cloud = null, needLogin = false;
const ui = { buf: '', cur: [], mult: 'S', mode: pref('mode') || 'sum', voice: pref('voice') || 'en', day: null, scope: 'cur', view: null };

/* ---------- Daten ---------- */
const VISIT = /^(!|\d{1,3}(\/[123])?!?|([SDT]([1-9]|1\d|20|25)|M)( ([SDT]([1-9]|1\d|20|25)|M)){0,2}!?)$/;
const okMatch = m => m && Number.isInteger(m.s) && [0, 1, 2].includes(m.a) && [0, 1, 2].includes(m.b) && m.a !== m.b
  && (m.final === true || (Number.isInteger(m.d) && m.d >= 1 && m.d <= E.DAYS))
  && (m.r ? E.validResult(m.r) : Array.isArray(m.v) && m.v.every(x => typeof x === 'string' && VISIT.test(x)));
const unpack = d => d?.r && typeof d.r === 'string' ? { ...d, r: d.r.split(' ').map(x => x.split(':').map(Number)) } : d;
const meta = () => { const m = Store.all()['krone/meta']; return m && Array.isArray(m.players) && m.players.length === 3 && Number.isInteger(m.season) ? m : null; };
const match = id => { const m = unpack(Store.all()['matches/' + id]); return okMatch(m) ? m : null; };
const matches = () => Object.entries(Store.all()).filter(([p]) => p.startsWith('matches/')).map(([, m]) => unpack(m)).filter(okMatch);
const names = () => (meta()?.players || ['', '', '']).map(String);
const save = (id, m) => { const d = { ...m }; if (d.r) d.r = d.r.map(x => x.join(':')).join(' '); Store.put('matches/' + id, d); };

/* ---------- Ansager ---------- */
let tts = null, toastTimer;
if (window.claude?.use) window.claude.use('tts').then(t => { tts = t; }).catch(() => {});
function say(en, de) {
  if (ui.voice === 'off') return;
  const text = ui.voice === 'en' ? en : de, lang = ui.voice;
  const local = () => { try { const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'en' ? 'en-GB' : 'de-DE'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch { /* keine Sprachausgabe */ } };
  if (tts) tts.speak(text, { language: lang, rate: 1.1 }).catch(e => { if (['not_granted', 'rate_limited', 'unavailable'].includes(e?.code)) local(); }); else local();
}
function toast(t, ms = 2200) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), ms); }

/* ---------- Dialog ---------- */
const ask = (html) => { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); };
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

/* ---------- Saison ---------- */
function crown(S, n) {
  // Drei Zacken in Gold, Silber und Bronze nach Platz, Höhe nach Punkten, Kugel in der Spielerfarbe
  const top = Math.max(6, ...S.stats.map(s => s.points)), x = [112, 300, 488], tip = [58, 300, 542], font = 'font-family="Inter,Saira Condensed,Arial Narrow,sans-serif" font-weight="800" text-anchor="middle"';
  const y = S.stats.map(s => 166 - 118 * s.points / top), sz = Math.min(28, 240 / Math.max(6, ...n.map(a => a.length)));
  const prong = i => { const l = x[i] - 94, r = x[i] + 94, c = `var(--m${S.place[i] || 0})`; return `<path d="M${l} 282V${i ? 206 : 190}L${tip[i]} ${y[i]}L${r} ${i < 2 ? 206 : 190}V282Z" fill="${c}"/><circle cx="${tip[i]}" cy="${y[i] - 8}" r="17" fill="var(--p${i})"/>`; };
  return `<svg viewBox="0 0 600 352" role="img" aria-label="${esc(n.map((a, i) => a + ' ' + S.stats[i].points + ' Punkte' + (S.place[i] ? ', Platz ' + S.place[i] : '')).join(', '))}">${[0, 1, 2].map(i => prong(i) + `<text x="${x[i]}" y="263" ${font} font-size="54" fill="var(${S.place[i] ? '--dark' : '--ink'})">${S.stats[i].points}</text>`).join('')}
  <rect x="18" y="292" width="564" height="54" rx="16" fill="var(--ink)"/>${[0, 1, 2].map(i => `<text x="${x[i]}" y="${319 + sz * .36}" ${font} font-size="${sz}" fill="var(--dark)">${esc(n[i])}</text>`).join('')}</svg>`;
}
const setLine = st => st.sets.map(s => s.join(':')).join(', ');
function matchRow(id, a, b, m, n) {
  const st = m && E.replay(m), w = st?.winner;
  const nm = (p, i) => `<span class="who ${w === 1 - i ? 'lost' : ''}" style="${pc(p)}">${esc(n[p])}</span>`;
  const info = !m ? 'Noch nicht gespielt' : w === null ? `Läuft: ${st.setWins.join(':')} Sätze, ${st.sets.at(-1).join(':')} Legs` : `${st.setWins.join(':')} Sätze (${setLine(st)})`;
  const btn = !m ? `<button class="gold" data-act="start" data-id="${id}" data-a="${a}" data-b="${b}">Anwerfen</button>`
    : `<button class="${w === null ? 'gold' : 'line'}" data-act="open" data-id="${id}">${w === null ? 'Weiter' : 'Ansehen'}</button>`;
  return `<div class="match"><div><strong>${nm(m ? m.a : a, 0)} ${nm(m ? m.b : b, 1)}</strong><small>${info}</small></div>${btn}</div>`;
}
function viewSeason() {
  const n = names(), no = meta().season, S = E.season(no, matches());
  if (!ui.day) ui.day = S.currentDay;
  const d = ui.day, day = S.days[d - 1], lead = S.order.filter(i => S.stats[i].points === S.stats[S.order[0]].points);
  const open = E.DAYS * 3 - S.done, left = open === 1 ? 'Ein Match ist noch offen.' : `${open} Matches sind noch offen.`;
  let head, sub, extra = '';
  if (S.champion !== null) { head = `${esc(n[S.champion])} holt die Saison ${no}`; sub = S.tie ? 'Entschieden im Finale.' : `Mit ${S.stats[S.champion].points} Punkten nach ${E.DAYS} Spieltagen.`; extra = '<button class="gold" data-act="next">Nächste Saison starten</button>'; }
  else if (S.tie) { head = 'Es kommt zum Finale'; sub = `${esc(n[S.finalists[0]])} und ${esc(n[S.finalists[1]])} sind nach ${E.DAYS} Spieltagen punktgleich.`; }
  else { head = `Saison ${no}, Krone ${S.currentDay} von ${E.DAYS}`; sub = !S.done ? 'Alle starten bei null. Wirf das erste Match an.' : lead.length === 1 ? `${esc(n[lead[0]])} führt mit ${S.stats[lead[0]].points} ${S.stats[lead[0]].points === 1 ? 'Punkt' : 'Punkten'}. ${left}` : `${lead.map(i => esc(n[i])).join(' und ')} liegen gleichauf. ${left}`; }
  const order = [0, 1, 2].map(i => (i + d - 1) % 3);
  const king = day.done === 3 ? `<p class="note">${day.king === null ? 'Jeder hat einmal gewonnen, die Tageskrone bleibt liegen.' : esc(n[day.king]) + ' hat die Tageskrone.'}</p>` : '';
  const sgn = (a, b) => (a - b > 0 ? '+' : '') + (a - b);
  app.innerHTML = `<div class="band hero"><div><h1>${head}</h1><p>${sub}</p>${extra}</div>${crown(S, n)}</div>
  ${S.tie ? `<div class="band up"><h2>Finale</h2>${matchRow(E.finalId(no), ...S.finalists, S.final, n)}</div>` : ''}
  <div class="band two"><section><div class="dayhead"><h2>Krone ${d}</h2><button data-act="day" data-d="${d - 1}" aria-label="Vorheriger Spieltag" ${d < 2 ? 'disabled' : ''}>‹</button><button data-act="day" data-d="${d + 1}" aria-label="Nächster Spieltag" ${d >= E.DAYS ? 'disabled' : ''}>›</button></div>
  ${order.map(p => { const id = E.matchId(no, d, p); return matchRow(id, ...E.PAIRS[p], match(id), n); }).join('')}${king}</section>
  <section><h2>Tabelle</h2><table><thead><tr><th>Spieler</th><th>Punkte</th><th>Sätze</th><th>Legs</th><th>Kronen</th><th>Average</th></tr></thead><tbody>
  ${S.order.map(i => { const s = S.stats[i]; return `<tr><td class="name"><div class="pos">${S.place[i] ? `<span class="medal" style="--c:var(--m${S.place[i]})" aria-label="Platz ${S.place[i]}">${S.place[i]}</span>` : ''}<span class="who" style="${pc(i)}">${esc(n[i])}</span></div></td><td><b>${s.points}</b></td><td>${sgn(s.setsW, s.setsL)}</td><td>${sgn(s.legsW, s.legsL)}</td><td>${s.kronen}</td><td>${f1(E.avg(s))}</td></tr>`; }).join('')}</tbody></table>
  <p class="note">Bei Punktgleichheit sortieren Satz- und Legdifferenz die Tabelle. Um Platz 1 entscheidet das Finale.</p></section></div>
  <div class="band up"><h2>Punkte je Krone</h2><table class="days"><thead><tr><th></th>${S.days.map((_, i) => `<th class="${i + 1 === d ? 'on' : ''}"><button data-act="day" data-d="${i + 1}" aria-label="Krone ${i + 1} zeigen">${i + 1}</button></th>`).join('')}</tr></thead><tbody>
  ${n.map((a, p) => `<tr style="${pc(p)}"><td><span class="who">${esc(a)}</span></td>${S.days.map(x => `<td><i class="${x.pts[p] ? 'p' + x.pts[p] : ''}">${x.done ? x.pts[p] : ''}</i></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

/* ---------- Statistik ---------- */
const ROWS = [
  ['Ergebnisse'], ['Matches gewonnen', s => s.wins, s => `${s.wins}/${s.played}`], ['Sätze gewonnen', s => s.setsW, s => `${s.setsW}/${s.setsW + s.setsL}`], ['Legs gewonnen', s => s.legsW, s => `${s.legsW}/${s.legsW + s.legsL}`], ['Tageskronen', s => s.kronen],
  ['Scoring'], ['Average (3 Darts)', E.avg, s => f1(E.avg(s))], ['Average erste 9 Darts', E.first9, s => f1(E.first9(s))], ['Höchste Aufnahme', s => s.highScore], ['180er', s => s.c180], ['140 bis 179', s => s.c140], ['100 bis 139', s => s.c100], ['60 bis 99', s => s.c60],
  ['Checkout'], ['Checkout-Quote', E.quote, s => pct(E.quote(s))], ['Höchstes Finish', s => s.highFinish], ['Kürzestes Leg (Darts)', s => s.bestLeg ? -s.bestLeg : null, s => s.bestLeg || '-'], ['Überworfen', s => null, s => s.busts],
];
function statTable(stats, heads, ids = [0, 1, 2]) {
  return `<table class="stats"><thead><tr><th></th>${heads.map((h, i) => `<th><span class="who" style="${pc(ids[i])}">${esc(h)}</span></th>`).join('')}</tr></thead><tbody>${ROWS.filter(r => !(r[0] === 'Tageskronen' && stats[0].kronen === undefined)).map(([l, val, show]) => {
    if (!val) return `<tr class="g"><td colspan="${heads.length + 1}">${l}</td></tr>`;
    const v = stats.map(val), top = Math.max(...v.filter(x => x != null)), uniq = v.some(x => x !== top);
    return `<tr><td>${l}</td>${stats.map((s, i) => `<td class="${v[i] != null && v[i] === top && uniq && v[i] !== 0 ? 'best' : ''}">${show ? show(s) : v[i]}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table>`;
}
function viewStats() {
  const n = names(), cur = meta().season, ms = matches();
  const scope = ui.scope === 'cur' ? cur : ui.scope, seasons = [...Array(cur)].map((_, i) => i + 1);
  const list = ms.filter(m => (scope === 'all' || m.s === scope) && E.replay(m).winner !== null);
  const stats = E.collect(list), per = seasons.map(s => E.season(s, ms));
  stats.forEach((s, i) => { s.kronen = (scope === 'all' ? per : [per[scope - 1]]).reduce((a, x) => a + x.stats[i].kronen, 0); });
  const duels = E.PAIRS.map(([a, b]) => { const w = [0, 0]; for (const m of list) if ([a, b].includes(m.a) && [a, b].includes(m.b)) { const x = E.replay(m).winner ? m.b : m.a; w[x === a ? 0 : 1]++; } return `<div class="duel"><div><span style="all:unset">${esc(n[a])} ${w[0]}</span><span style="all:unset">${w[1]} ${esc(n[b])}</span></div><span><i style="flex:${w[0]};background:var(--p${a})"></i><i style="flex:${w[1]};background:var(--p${b})"></i></span></div>`; }).join('');
  const hall = per.map((s, i) => s.champion === null ? '' : `<tr><td>Saison ${i + 1}</td><td class="name"><span class="who" style="${pc(s.champion)}">${esc(n[s.champion])}</span></td></tr>`).join('');
  app.innerHTML = `<div class="band"><div class="top"><h1>Statistik</h1><select id="scope" aria-label="Zeitraum">${seasons.reverse().map(s => `<option value="${s}" ${s === scope ? 'selected' : ''}>Saison ${s}</option>`).join('')}<option value="all" ${scope === 'all' ? 'selected' : ''}>Alle Saisons</option></select></div>
  ${list.length ? '' : '<p>Noch kein Match beendet. Die Werte füllen sich mit dem ersten Ergebnis.</p>'}
  <div class="two"><section>${statTable(stats, n)}<p class="note">Checkout-Quote: Anteil der Aufnahmen, die ein mögliches Finish (höchstens 170 Rest) auch beendet haben. Nachgetragene Ergebnisse zählen nur für Siege, Sätze und Legs.</p></section>
  <section><h2>Direkte Duelle</h2>${duels}${hall ? `<h2 style="margin-top:34px">Meister</h2><table>${hall}</table>` : ''}</section></div></div>`;
}

/* ---------- Einrichtung ---------- */
const nameFields = n => [0, 1, 2].map(i => `<label for="n${i}">Spieler ${i + 1}<input id="n${i}" maxlength="14" required autocomplete="off" value="${esc(n[i] || '')}"></label>`).join('');
function viewSetup() {
  const m = meta();
  if (!m) { app.innerHTML = `<div class="band hero" style="flex:1"><div><h1>Wer spielt um die Krone?</h1><p>Drei Namen, dann kann das erste Match starten.</p>${Store.backup() && cloudOn ? '<p><button class="line" data-act="restore">Saison von diesem Gerät übernehmen</button></p>' : ''}<form id="setup">${nameFields([])}<button class="gold">Saison 1 starten</button></form></div>${crown(E.season(1, []), ['', '', ''])}</div>`; return; }
  app.innerHTML = `<div class="band two"><section><h2>Spieler</h2><form id="setup">${nameFields(names())}<button class="gold">Namen speichern</button></form>
  <h2 style="margin-top:36px">Ansager</h2><label for="voice">Sprache<select id="voice">${[['en', 'Englisch, wie im TV'], ['de', 'Deutsch'], ['off', 'Aus']].map(([v, l]) => `<option value="${v}" ${ui.voice === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><p style="margin-top:12px"><button class="line" data-act="testvoice">Ansage testen</button></p></section>
  <section><h2>So wird gespielt</h2><p>501 mit Doppel-Aus. Ein Satz geht an den, der zuerst 3 Legs hat (Best of 5), das Match an den, der zuerst 2 Sätze hat (Best of 3).</p><p>Pro Krone spielt jeder gegen jeden, also 3 Matches. Jeder Sieg bringt einen Punkt. Nach ${E.DAYS} Kronen ist die Saison vorbei.</p><p>Sind Platz 1 und 2 punktgleich, gibt es ein Finale. Sind alle drei gleich, bestimmen Satzdifferenz, Legdifferenz und Average die beiden Finalisten.</p>
  <h2 style="margin-top:36px">Sicherung</h2><p>Kopiere alle Daten als Text und bewahre ihn auf. Über Einspielen kommen sie zurück.</p>${Store.status.mode === 'local' ? '<p>Alles liegt nur in diesem Browser auf diesem Gerät. Tragt deshalb immer am selben Gerät ein, legt die Seite auf den Startbildschirm und spielt von dort. Safari kann Daten sonst nach einer Woche ohne Besuch löschen. Eine Kopie nach jeder Krone schadet nie.</p>' : ''}${cloudOn ? '<p>Alle Geräte mit dem Gruppenpasswort sehen dieselbe Saison. Tragt ein Match immer nur auf einem Gerät ein, die anderen schauen live zu.</p>' : ''}<div class="row"><button class="line" data-act="copy">Daten kopieren</button><button class="line" data-act="import">Daten einspielen</button>${cloudOn ? (Store.backup() ? '<button class="line" data-act="restore">Frühere Daten dieses Geräts</button>' : '') + '<button class="line" data-act="logout">Abmelden</button>' : ''}</div><p style="margin-top:22px"><button class="red" data-act="wipe">Saison ${m.season} löschen</button></p></section></div>`;
}

function viewLogin() {
  app.innerHTML = `<div class="band hero" style="flex:1"><div><h1>Krone spielen</h1><p>Mit dem Gruppenpasswort siehst du die gemeinsame Saison. Du brauchst es auf jedem Gerät nur einmal.</p>
  <form id="login"><input type="text" name="username" autocomplete="username" value="${esc(groupEmail)}" hidden><label for="pw">Gruppenpasswort<input id="pw" type="password" autocomplete="current-password" required></label><button class="gold">Anmelden</button></form></div>${crown(E.season(1, []), ['', '', ''])}</div>`;
}
const LOGIN_ERR = { 'auth/too-many-requests': 'Zu viele Versuche. Warte ein paar Minuten.', 'auth/network-request-failed': 'Keine Verbindung zum Netz', 'auth/operation-not-allowed': 'Die Anmeldung ist in Firebase noch nicht aktiviert' };

/* ---------- Live ---------- */
const liveId = () => ui.view;
function route(rest, dartsLeft) {
  const w = E.checkouts(rest, dartsLeft, 3);
  if (w.length) return `<ol aria-label="Checkout-Weg">${w[0].map(d => `<li>${DART(d)}</li>`).join('')}</ol><small>${w.length > 1 ? 'oder ' + w.slice(1).map(r => r.map(DART).join(' ')).join('<br>oder ') : ''}</small>`;
  if (rest > 170) return '';
  return `<small>Mit ${dartsLeft === 1 ? 'einem Dart' : dartsLeft + ' Darts'} nicht checkbar. Stell dir ein Doppel.</small>`;
}
function viewLive(id) {
  const m = match(id), n = names();
  if (!m) { app.innerHTML = '<div class="band"><h1>Dieses Match gibt es nicht</h1><p>Es wurde noch nicht angeworfen oder gelöscht.</p><p><a href="#saison">Zur Saison</a></p></div>'; return; }
  const st = E.replay(m), pn = [n[m.a], n[m.b]];
  document.body.classList.toggle('play', st.winner === null);
  const stats = [0, 1].map(i => E.addStats(E.blank(), st, i));
  const title = m.final ? 'Finale' : `Krone ${m.d}`;
  if (st.winner !== null) {
    app.innerHTML = `<div class="band hero end" style="${pc(st.winner ? m.b : m.a)}"><div><h1>${esc(pn[st.winner])} gewinnt</h1><p>${title}, Saison ${m.s}. Sätze: ${setLine(st)}</p><button class="gold" data-act="back">Zur Saison</button></div><div class="set">${st.setWins.join(' : ')}</div></div>
    <div class="band">${m.r ? '<p>Dieses Ergebnis wurde nachgetragen, daher gibt es keine Wurfstatistik.</p>' : statTable(stats, pn, [m.a, m.b])}<div class="row" style="margin-top:26px">${m.r ? '' : '<button class="line" data-act="undo">Letzte Aufnahme zurücknehmen</button>'}<button class="line" data-act="del">Match löschen</button></div></div>`;
    return;
  }
  const p = st.turn, rest = st.rest[p] - ui.cur.reduce((a, d) => a + E.dartValue(d), 0), set = st.sets.at(-1);
  const pan = i => { const last = st.leg.visits.filter(v => v.p === i).at(-1);
    return `<section style="${pc(i ? m.b : m.a)}" class="${i === p ? 'on' : ''} ${st.leg.starter === i ? 'st' : ''}"><h2>${esc(pn[i])}</h2><div class="rest">${i === p ? rest : st.rest[i]}</div><dl><div><dt>Sätze</dt><dd>${st.setWins[i]}</dd></div><div><dt>Legs</dt><dd>${set[i]}</dd></div><div><dt>Ø</dt><dd>${f1(E.avg(stats[i]))}</dd></div><div><dt>Zuletzt</dt><dd>${last ? last.bust ? 'Bust' : last.score : '-'}</dd></div></dl></section>`; };
  const cur = ui.cur.length ? `<ol class="cur" aria-label="Geworfen">${ui.cur.map(d => `<li>${DART(d)}</li>`).join('')}</ol>` : '';
  const strip = ui.buf ? `<span class="in">${ui.buf}</span><small>${+ui.buf <= rest ? 'Rest danach: ' + (rest - ui.buf) : 'Mehr als der Rest'}</small>` : (cur + route(rest, 3 - ui.cur.length)) || `<small>${esc(pn[p])} wirft. ${ui.mode === 'sum' ? 'Aufnahme antippen oder eintippen.' : 'Jeden Dart einzeln antippen.'}</small>`;
  const checkBtn = ui.mode === 'sum' && !ui.buf && E.canFinish(rest) ? '<button data-act="check">Check!</button>' : '';
  const b = (v, l = v, c = '') => `<button class="${c}" data-act="key" data-v="${v}">${l}</button>`;
  const pad = ui.mode === 'sum'
    ? `<div class="q">${[22, 26, 30, 41, 45, 57, 60, 81, 85, 100].map(q => `<button data-act="quick" data-v="${q}">${q}</button>`).join('')}</div>
      <div class="k">${b(1)}${b(2)}${b(3)}${b('del', 'Löschen', 'w')}${b(4)}${b(5)}${b(6)}${b('rest', 'ist Rest', 'w')}${b(7)}${b(8)}${b(9)}${b('bust', 'Bust', 'w')}${b('undo', 'Korrektur', 'w')}${b(0)}<button class="gold" style="grid-column:span 2" data-act="key" data-v="ok">${ui.buf ? 'Eintragen' : 'Keine Punkte'}</button></div>`
    : `<div class="m">${[['S', 'Single'], ['D', 'Double'], ['T', 'Triple']].map(([k, l]) => `<button class="${ui.mult === k ? 'sel' : ''}" aria-pressed="${ui.mult === k}" data-act="mult" data-v="${k}">${l}</button>`).join('')}<button data-act="key" data-v="undo">Korrektur</button></div>
      <div class="d">${[...Array(20)].map((_, i) => `<button data-act="dart" data-v="${i + 1}">${i + 1}</button>`).join('')}<button data-act="dart" data-v="25" ${ui.mult === 'T' ? 'disabled' : ''}>${ui.mult === 'D' ? 'Bull' : '25'}</button></div>
      <div class="m"><button style="grid-column:span 2" data-act="dart" data-v="0">Daneben</button><button style="grid-column:span 2" data-act="key" data-v="bust">Bust</button></div>`;
  const log = [0, 1].map(i => `<ol aria-label="Aufnahmen von ${esc(pn[i])}">${st.leg.visits.filter(v => v.p === i).reverse().map(v => `<li><b>${v.bust ? 'Bust' : v.score}</b><span>${v.after}</span></li>`).join('')}</ol>`).join('');
  app.innerHTML = `<div class="live" style="${pc(p ? m.b : m.a)}"><div class="bar"><button data-act="back">‹ Saison</button><span>${title}, Satz ${st.sets.length}, Leg ${set[0] + set[1] + 1}</span><button data-act="mode">${ui.mode === 'sum' ? 'Einzeldarts' : 'Summe'}</button><button data-act="voice" aria-label="Ansager umschalten">Ton ${({ en: 'EN', de: 'DE', off: 'aus' })[ui.voice]}</button></div>
  <div class="pl">${pan(0)}${pan(1)}</div><div class="log">${log}</div><div class="side"><div class="way">${strip}${checkBtn}</div><div class="pad">${pad}</div></div></div>`;
}

function commit(raw) {
  const id = liveId(), m = match(id); if (!m) return;
  if (Store.status.readOnly) { onStore('readonly'); return; }
  const before = E.replay(m); if (before.winner !== null) return;
  const next = { ...m, v: [...m.v, raw] }, st = E.replay(next), n = names(), pn = [n[m.a], n[m.b]], v = E.parseVisit(raw), who = pn[before.turn];
  ui.buf = ''; ui.cur = []; ui.mult = 'S';
  if (st.winner !== null) next.end = Date.now();
  save(id, next);
  if (st.winner !== null) { say(`Game shot, and the match, ${who}!`, `Match gewonnen, ${who}!`); toast(`Match für ${who}`, 3500); }
  else if (st.sets.length > before.sets.length) { say(`Game shot, and the set, ${who}!`, `Satz für ${who}!`); toast(`Satz für ${who}`, 3000); }
  else if (st.legs.length > before.legs.length) { say(`Game shot, and the leg, ${who}!`, `Leg für ${who}!`); toast(`Leg für ${who}`, 2600); }
  else {
    const r = st.rest[st.turn], req = E.canFinish(r);
    say((v.bust ? 'Bust' : v.score ? String(v.score) : 'No score') + (req ? `. ${pn[st.turn]}, you require ${r}` : ''), (v.bust ? 'Überworfen' : v.score ? String(v.score) : 'Keine Punkte') + (req ? `. ${pn[st.turn]}, Rest ${r}` : ''));
    if (v.bust) toast(`Überworfen, Rest bleibt ${before.rest[before.turn]}`);
  }
}
function enter(n) {
  const m = match(liveId()), st = E.replay(m), rest = st.rest[st.turn];
  if (!E.validScore(n)) { toast(n > 180 ? 'Höchstens 180 pro Aufnahme' : `${n} geht nicht mit drei Darts`); ui.buf = ''; render(); return; }
  if (n > rest || rest - n === 1 || (n === rest && !E.canFinish(rest))) return commit('!');
  if (n < rest) return commit(String(n));
  const min = E.minDarts(rest);
  ask(`<h2>${rest} gecheckt</h2><p>Mit wie vielen Darts?</p><div class="col">${[1, 2, 3].filter(x => x >= min).map(x => `<button class="gold" data-act="fin" data-v="${x}">${x === 1 ? '1 Dart' : x + ' Darts'}</button>`).join('')}<button class="line" data-act="fin" data-v="0">Kein Doppel getroffen, Bust</button></div>`);
}
function throwDart(x) {
  if (x === 25 && ui.mult === 'T') return;
  const st = E.replay(match(liveId())); ui.cur.push(x ? ui.mult + x : 'M'); ui.mult = 'S';
  const s = E.dartState(st.rest[st.turn], ui.cur);
  if (s === 'bust') commit(ui.cur.join(' ') + '!'); else if (s === 'win' || ui.cur.length === 3) commit(ui.cur.join(' ')); else render();
}
function undo() {
  if (ui.buf) { ui.buf = ''; return render(); }
  if (ui.cur.length) { ui.cur.pop(); return render(); }
  const id = liveId(), m = match(id); if (!m?.v?.length) return toast('Noch keine Aufnahme');
  const last = E.parseVisit(m.v.at(-1)), next = { ...m, v: m.v.slice(0, -1) }; delete next.end;
  if (last.list && ui.mode === 'dart') ui.cur = last.list.slice(0, -1);
  save(id, next); toast('Zurückgenommen', 1200);
}
function key(v) {
  if (/^\d$/.test(v)) { if (ui.buf.length < 3) ui.buf = String(+(ui.buf + v)); return render(); }
  if (v === 'del') { ui.buf = ui.buf.slice(0, -1); return render(); }
  if (v === 'undo') return undo();
  if (v === 'bust') return commit(ui.cur.length ? ui.cur.join(' ') + '!' : '!');
  if (v === 'ok') return enter(+ui.buf || 0);
  if (v === 'rest') {
    if (!ui.buf) return toast('Erst den Rest eintippen');
    const st = E.replay(match(liveId())), n = st.rest[st.turn] - ui.buf;
    if (n < 0) return toast('Der Rest ist größer als vorher');
    enter(n);
  }
}

/* ---------- Aktionen ---------- */
const ACT = {
  day: e => { ui.day = +e.d; render(); },
  open: e => { location.hash = e.id; },
  back: () => { ui.day = null; location.hash = 'saison'; },
  start: e => { const n = names(); ask(`<h2>Wer wirft zuerst an?</h2><p>Einmal aufs Bull werfen, wer näher ist, beginnt. Danach wechselt der Anwurf mit jedem Leg und jedem Satz.</p><div class="col">${[e.a, e.b].map((p, i) => `<button class="gold" data-act="go" data-id="${e.id}" data-a="${e.a}" data-b="${e.b}" data-first="${i}">${esc(n[p])}</button>`).join('')}<button class="line" data-act="manual" data-id="${e.id}" data-a="${e.a}" data-b="${e.b}">Fertiges Ergebnis nachtragen</button></div>`); },
  go: e => { dlg.close(); save(e.id, base(e, { first: +e.first, v: [], at: Date.now() })); if (Store.status.readOnly) return; const who = names()[e.first === '0' ? e.a : e.b]; say(`${who} to throw first. Game on!`, `${who} beginnt. Game on!`); location.hash = e.id; },
  manual: e => { const n = names(); const o = [[3, 0], [3, 1], [3, 2], [2, 3], [1, 3], [0, 3]].map(x => `<option>${x.join(':')}</option>`).join('');
    ask(`<h2>${esc(n[e.a])} gegen ${esc(n[e.b])}</h2><p>Legs pro Satz, ${esc(n[e.a])} zuerst.</p><div class="res">${[1, 2, 3].map(i => `<label for="r${i}">Satz ${i}</label><select id="r${i}">${i === 3 ? '<option value="">nicht gespielt</option>' : ''}${o}</select>`).join('')}</div><div class="col"><button class="gold" data-act="saveres" data-id="${e.id}" data-a="${e.a}" data-b="${e.b}">Ergebnis speichern</button></div>`); },
  saveres: e => { const r = [1, 2, 3].map(i => $('#r' + i).value).filter(Boolean).map(x => x.split(':').map(Number));
    if (!E.validResult(r)) return toast('Das Ergebnis passt nicht: Gewonnen ist bei 2 Sätzen', 3000); dlg.close(); save(e.id, base(e, { r, at: Date.now() })); ui.day = null; render(); },
  key: e => key(e.v), quick: e => { ui.buf = ''; enter(+e.v); },
  check: () => { const st = E.replay(match(liveId())); enter(st.rest[st.turn]); },
  fin: e => { dlg.close(); const st = E.replay(match(liveId())); commit(+e.v ? `${st.rest[st.turn]}/${e.v}` : '!'); },
  mult: e => { ui.mult = ui.mult === e.v ? 'S' : e.v; render(); }, dart: e => throwDart(+e.v),
  mode: () => { if (ui.cur.length) return toast('Erst die Aufnahme beenden'); ui.mode = ui.mode === 'sum' ? 'dart' : 'sum'; ui.buf = ''; pref('mode', ui.mode); render(); },
  voice: () => { ui.voice = { en: 'de', de: 'off', off: 'en' }[ui.voice]; pref('voice', ui.voice); render(); },
  testvoice: () => ui.voice === 'off' ? toast('Der Ansager ist aus') : say('One hundred and eighty!', 'Einhundertachtzig!'),
  undo, del: () => ask('<h2>Match löschen?</h2><p>Alle Aufnahmen dieses Matches gehen verloren. Danach kann es neu gespielt werden.</p><div class="col"><button class="red" data-act="delok">Endgültig löschen</button><button class="line" data-act="close">Abbrechen</button></div>'),
  delok: () => { dlg.close(); const id = liveId(); ACT.back(); Store.remove('matches/' + id); },
  close: () => dlg.close(),
  wipe: () => { const n = seasonPaths().length; if (!n) return toast('In dieser Saison ist noch nichts eingetragen');
    ask(`<h2>Saison ${meta().season} löschen?</h2><p>${n === 1 ? 'Ein Match wird' : n + ' Matches werden'} endgültig gelöscht${cloudOn ? ', und zwar für alle Geräte' : ''}. Die Namen${meta().season > 1 ? ' und frühere Saisons' : ''} bleiben.</p><p>Willst du die Daten behalten, brich ab und tippe zuerst auf „Daten kopieren“.</p><div class="col"><button class="red" data-act="wipeok">Endgültig löschen</button><button class="line" data-act="close">Abbrechen</button></div>`); },
  wipeok: () => { dlg.close(); const p = seasonPaths(); p.forEach(Store.remove); if (Store.status.readOnly) return; ui.day = null; toast(p.length === 1 ? 'Ein Match gelöscht' : `${p.length} Matches gelöscht`); },
  next: () => { ui.day = null; Store.put('krone/meta', { ...meta(), season: meta().season + 1 }); },
  copy: async () => { const t = JSON.stringify(Store.all()); try { await navigator.clipboard.writeText(t); toast('Daten kopiert'); } catch { ask('<h2>Daten kopieren</h2><p>Text markieren und kopieren:</p><textarea id="dump" rows="8" readonly></textarea>'); $('#dump').value = t; $('#dump').select(); } },
  import: () => ask('<h2>Daten einspielen</h2><p>Gleichnamige Matches werden mit der Sicherung überschrieben.</p><textarea id="dump" rows="8" aria-label="Sicherungstext"></textarea><div class="col"><button class="gold" data-act="importok">Einspielen</button><button class="line" data-act="close">Abbrechen</button></div>'),
  restore: () => ask('<h2>Daten übernehmen?</h2><p>Die früheren Daten dieses Geräts kommen in die gemeinsame Saison. Gleichnamige Matches und die Spielernamen werden für alle überschrieben.</p><div class="col"><button class="gold" data-act="restoreok">Übernehmen</button><button class="line" data-act="close">Abbrechen</button></div>'),
  restoreok: () => { dlg.close(); load(Store.backup()); },
  logout: async () => { if (Store.pending()) return toast('Es wird noch gespeichert, versuch es gleich noch mal'); await cloud?.logout(); Store.forget(); location.reload(); },
  importok: () => { let d; try { d = JSON.parse($('#dump').value); } catch { return toast('Das ist keine gültige Sicherung'); } load(d); },
};
function load(d) {
    const M = d?.['krone/meta']; if (!Array.isArray(M?.players) || M.players.length !== 3 || !Number.isInteger(M.season)) return toast('Das ist keine gültige Sicherung');
    dlg.close(); for (const [p, v] of Object.entries(d)) if (p === 'krone/meta' || (/^matches\/s\d+-(d\d+-m[0-2]|final)$/.test(p) && okMatch(unpack(v)))) Store.put(p, v); toast('Daten eingespielt'); render();
}
const seasonPaths = () => Object.keys(Store.all()).filter(p => p.startsWith(`matches/s${meta().season}-`));
const base = (e, x) => { const no = meta().season, d = e.id.match(/-d(\d+)-/); return { s: no, a: +e.a, b: +e.b, ...(d ? { d: +d[1] } : { final: true }), ...x }; };
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act](b.dataset); });
document.addEventListener('submit', async e => { e.preventDefault();
  if (e.target.id === 'login') {
    const b = e.target.querySelector('button'); b.disabled = true;
    try { await cloud.login(groupEmail, $('#pw').value); $('#pw')?.blur(); } catch (x) { b.disabled = false; toast(LOGIN_ERR[x?.code] || 'Das Passwort stimmt nicht', 3000); }
    return;
  } if (e.target.id !== 'setup') return;
  const p = [0, 1, 2].map(i => $('#n' + i).value.trim()); if (p.some(x => !x)) return toast('Bitte drei Namen eingeben'); if (new Set(p).size < 3) return toast('Bitte drei verschiedene Namen');
  const old = meta(); document.activeElement?.blur(); Store.put('krone/meta', { ...(old || { season: 1 }), players: p }); if (old) toast('Namen gespeichert'); else { location.hash = 'saison'; render(); } });
document.addEventListener('change', e => { if (e.target.id === 'scope') { ui.scope = e.target.value === 'all' ? 'all' : +e.target.value; e.target.blur(); render(); } if (e.target.id === 'voice') { ui.voice = e.target.value; pref('voice', ui.voice); } });
document.addEventListener('keydown', e => { if (!document.body.classList.contains('play') || dlg.open || e.metaKey || e.ctrlKey || e.altKey || ui.mode !== 'sum') return;
  const v = /^\d$/.test(e.key) ? e.key : { Enter: 'ok', Backspace: ui.buf ? 'del' : 'undo' }[e.key]; if (v === undefined || (v === 'ok' && !ui.buf)) return; e.preventDefault(); key(v); });

/* ---------- Anzeige ---------- */
let lock = null, shown = '';
function net() {
  const s = Store.status;
  $('#net').textContent = needLogin ? '' : s.readOnly ? 'Nur Ansicht' : s.mode === 'offline' ? (cloudOn ? 'Offline, wird später gespeichert' : 'Nur auf diesem Gerät') : s.late ? 'Keine Verbindung' : Store.pending() ? 'Speichert …' : '';
}
const sig = () => JSON.stringify([Object.entries(Store.all()).map(([p, d]) => p + d.t).sort(), Store.status, needLogin]);
async function wake(on) { try { if (on && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) await lock.release(); } catch { lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(document.body.classList.contains('play')); });
function render() {
  const s = Store.status, h = location.hash.slice(1) || 'saison';
  net();
  if (h !== ui.view) { ui.view = h; ui.buf = ''; ui.cur = []; scrollTo(0, 0); }
  else if (app.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  document.body.classList.remove('play');
  shown = sig();
  document.querySelector('nav').hidden = needLogin;
  if (needLogin) return viewLogin();
  if (!s.ready) { app.innerHTML = `<p class="load">${s.late ? 'Die Spielstände sind gerade nicht erreichbar. Sobald das Netz da ist, geht es weiter.' : 'Spielstände werden geladen …'}</p>`; return; }
  document.querySelectorAll('nav a').forEach(a => { if (a.hash === '#' + h) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); a.hidden = !meta(); });
  if (!meta() || h === 'regeln') viewSetup(); else if (h === 'statistik') viewStats(); else if (/^s\d+-/.test(h)) viewLive(h); else viewSeason();
  wake(document.body.classList.contains('play'));
}
function onStore(ev) { if (ev === 'readonly') toast('Du kannst hier nur zuschauen', 3000);
  if (sig() !== shown) render(); else net(); // unveränderte Daten nicht neu zeichnen, sonst gehen Tipper verloren
}
async function startCloud() {
  Store.enterCloud(); render();
  await Store.init(onStore, async () => {
    cloud ??= await import('./cloud.js');
    return cloud.connect(firebaseConfig, ok => { if (needLogin === !ok) return; needLogin = !ok; if (ok) document.activeElement?.blur?.(); render(); });
  });
}
addEventListener('online', () => { if (cloudOn && Store.status.mode === 'offline') startCloud(); });
addEventListener('hashchange', render);
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ buf: ui.buf, cur: ui.cur }));
if (!window.claude) navigator.storage?.persist?.().catch(() => {});
const boot = d => { render(); if (d?.cur) { ui.buf = d.buf || ''; ui.cur = d.cur; render(); } if (cloudOn) startCloud(); else Store.init(onStore); };
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
