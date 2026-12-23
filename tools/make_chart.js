#!/usr/bin/env node
// Writes site/assets/chart.json: the galaxy chart drawn in the website's hero.
// Run it after changing data/game.js or the faction colours in data/content.js:
//   node tools/make_chart.js
// Output: { gov: [[name, colour]...], sys: [[name, x, y, govIndex]...], links: [[i, j]...],
//           route: {from, to, com, buy, sell} } where route is the best one-jump trade out of Sol
//           at base prices (shown as the example route on the landing page).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
global.window = {};
eval(fs.readFileSync(path.join(root, 'data/content.js'), 'utf8'));
eval(fs.readFileSync(path.join(root, 'data/game.js'), 'utf8'));
const C = window.CONTENT, G = window.GAME_DATA;
const fac = Object.fromEntries(C.FACTIONS.map((f) => [f.id, f]));
const names = Object.keys(G.systems).filter((k) => typeof G.systems[k].x === 'number');
const idx = Object.fromEntries(names.map((n, i) => [n, i]));
const govs = [];
const gi = (g) => {
  const col = g && g !== 'Uninhabited' && fac[C.factionOfGov(g)] ? fac[C.factionOfGov(g)].color : '#6b7488';
  let i = govs.findIndex((x) => x[0] === (g || '')); if (i < 0) { govs.push([g || '', col]); i = govs.length - 1; } return i;
};
const sys = names.map((n) => { const s = G.systems[n]; return [n, Math.round(s.x), Math.round(s.y), gi(s.gov)]; });
const links = [];
names.forEach((n, i) => (G.systems[n].links || []).forEach((m) => { const j = idx[m]; if (j !== undefined && j > i) links.push([i, j]); }));
let route = null;
const sol = G.systems.Sol;
(sol.links || []).forEach((m) => {
  const t = G.systems[m]; if (!t || !t.trade) return;
  Object.keys(sol.trade || {}).forEach((c) => {
    if (!t.trade[c]) return;
    const gain = t.trade[c] - sol.trade[c];
    if (!route || gain > route.sell - route.buy) route = { from: 'Sol', to: m, com: c, buy: sol.trade[c], sell: t.trade[c] };
  });
});
fs.writeFileSync(path.join(root, 'site/assets/chart.json'), JSON.stringify({ gov: govs, sys, links, route }));
console.log(sys.length, 'systems,', links.length, 'links, route', JSON.stringify(route));
