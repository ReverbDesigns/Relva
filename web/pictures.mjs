// Draws the two pictures in the README, each for light and dark pages: node web/pictures.mjs
// assets/delete-*.svg shows what happens to links when a row goes; assets/speed-*.svg is bench/results.json as bars.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), R = JSON.parse(fs.readFileSync(path.join(root, 'bench/results.json'), 'utf8'));
const FONT = 'font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Noto Sans,Helvetica,Arial,sans-serif"', MONO = 'font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,Liberation Mono,monospace"';
const save = (name, svg) => { fs.writeFileSync(path.join(root, 'assets', name), svg + '\n'); console.log(`assets/${name}: ${(svg.length / 1024).toFixed(1)} KB`); };

// ---- deleting a city
const CITY = { Trondheim: [262, 44], Oslo: [286, 190], Voss: [146, 122], Bergen: [66, 204] }, ROAD = [['Trondheim', 'Oslo', 494], ['Oslo', 'Voss', 360], ['Voss', 'Bergen', 100], ['Bergen', 'Oslo', 463]], PERSON = { Per: ['Trondheim', 118, 40], Ada: ['Oslo', 346, 250], Liv: ['Bergen', 74, 268] };
function deletion({ field, ink, bg, copper, code, say }) {
  const g = (cls, x, y, body) => `<g${cls ? ` class="${cls}"` : ''} transform="translate(${x} ${y})">${body}</g>`, dies = (...n) => n.includes('Oslo') ? 'gone' : '';
  const ties = Object.values(PERSON).map(([c, x, y]) => `<line class="${dies(c)}" x1="${x}" y1="${y}" x2="${CITY[c][0]}" y2="${CITY[c][1]}" stroke="${copper}" stroke-width="2.5" stroke-dasharray="3 6" stroke-linecap="round"/>`).join('');
  const roads = ROAD.map(([a, b, km]) => { const [x1, y1] = CITY[a], [x2, y2] = CITY[b]; return `<g class="${dies(a, b)}"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>${g('', (x1 + x2) / 2, (y1 + y2) / 2, `<rect x="-31" y="-13" width="62" height="26" rx="13" fill="${bg}"/><text y="5" font-size="13.5" fill="${ink}">${km} km</text>`)}</g>`; }).join('');
  const cities = Object.entries(CITY).map(([c, [x, y]]) => g(dies(c), x, y, `${c === 'Oslo' ? `<rect class="mark" x="-41" y="-25" width="82" height="50" rx="25" fill="none" stroke="${copper}" stroke-width="4"/>` : ''}<rect x="${-c.length * 4.9 - 14}" y="-19" width="${c.length * 9.8 + 28}" height="38" rx="19" fill="${ink}"/><text y="5.5" font-size="16" fill="${bg}">${c}</text>`)).join('');
  const people = Object.entries(PERSON).map(([p, [, x, y]]) => g('', x, y, `<circle r="21" fill="${copper}"/><text y="5" font-size="15" fill="#1d0d04">${p}</text>${p === 'Ada' ? `<text class="late" x="-62" y="5.5" font-size="15" fill="${ink}">no home</text>` : ''}`)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 372" width="560" height="372" ${FONT} font-weight="600" text-anchor="middle" role="img" aria-label="Oslo is deleted. The three roads that need Oslo go with it. Ada, who lived there, stays without a home.">
<style>
.gone{animation:gone 10s infinite}.mark{animation:mark 10s infinite}.one{animation:one 10s infinite}.two,.late{animation:late 10s infinite}.first{animation:first 10s infinite}
@keyframes gone{0%,44%{opacity:1}50%,95%{opacity:0}100%{opacity:1}}@keyframes mark{0%,16%{opacity:0}20%,50%{opacity:1}56%,100%{opacity:0}}
@keyframes one{0%,12%{opacity:0}15%,95%{opacity:1}100%{opacity:0}}@keyframes late{0%,40%{opacity:0}48%,95%{opacity:1}100%{opacity:0}}@keyframes first{0%,40%{opacity:1}46%,95%{opacity:0}100%{opacity:1}}
@media(prefers-reduced-motion:reduce){.gone,.mark,.one,.two,.late,.first{animation:none}.gone{opacity:.16}.mark,.first{opacity:0}}
</style>
<rect width="560" height="310" rx="16" fill="${field}"/>${ties}${roads}${cities}${people}
<rect x="398" y="16" width="146" height="84" rx="12" fill="#0c2f2b"/><g ${MONO} font-size="16" font-weight="400" text-anchor="start" fill="#ff9f6b"><text class="one" x="414" y="50">delete <tspan fill="#e4f2ee">oslo</tspan></text><text class="two" x="414" y="78">commit</text></g>
<g font-size="17" font-weight="500" fill="${say}"><text class="first" x="280" y="350">Three roads need Oslo. Ada lives there.</text><text class="late" x="280" y="350">The roads went with it. Ada stays, without a home.</text></g>
</svg>`;
}
save('delete-light.svg', deletion({ field: '#a9dacd', ink: '#0c2f2b', bg: '#ffffff', copper: '#d9713a', say: '#1f2328' }));
save('delete-dark.svg', deletion({ field: '#144b43', ink: '#e4f2ee', bg: '#0b211e', copper: '#e07a45', say: '#f0f6fc' }));

// ---- speed against Rust
const NAMES = { particles: 'Move a million particles', trees: 'Build and walk trees', graph: 'Rank a million web pages', world: 'A game world with deaths', words: 'Count three million words', sieve: 'Primes below 50 million', nbody: 'Orbits of five planets' };
function speed({ ink, soft, colors }) {
  const n = x => Math.round(x).toLocaleString('en-US'), W = 480, kinds = ['verdigris', 'rust', 'rust_expert'], labels = ['Verdigris', 'Rust, the usual safe way', 'Rust, tuned by hand']; let y = 14, out = '';
  let x = 0; labels.forEach((l, i) => { out += `<rect x="${x}" y="${y - 11}" width="13" height="13" rx="3" fill="${colors[i]}"/><text x="${x + 19}" y="${y}" font-size="13.5" fill="${ink}">${l}</text>`; x += 19 + l.length * 6.9 + 16; }); y += 30;
  for (const [k, name] of Object.entries(NAMES)) {
    const r = R[k], top = Math.max(...kinds.map(q => r[q]?.ms || 0)); out += `<text x="0" y="${y}" font-size="15.5" font-weight="600" fill="${ink}">${name}</text>`; y += 9;
    kinds.forEach((q, i) => { if (!r[q]) return; const w = Math.max(5, r[q].ms / top * (W - 74)); out += `<path d="M0 ${y}h${(w - 4).toFixed(1)}a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-${(w - 4).toFixed(1)}z" fill="${colors[i]}"/><text x="${(w + 8).toFixed(1)}" y="${y + 13}" font-size="14" fill="${i ? soft : ink}"${i ? '' : ' font-weight="600"'}>${n(r[q].ms)} ms</text>`; y += 18; }); y += 26;
  }
  const alt = Object.entries(NAMES).map(([k, name]) => `${name}: ${kinds.map((q, i) => R[k][q] && `${labels[i]} ${n(R[k][q].ms)} ms`).filter(Boolean).join(', ')}`).join('. ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${y - 14}" width="${W}" height="${y - 14}" ${FONT} role="img" aria-label="Time taken, shorter is faster. ${alt}.">\n${out}\n</svg>`;
}
save('speed-light.svg', speed({ ink: '#1f2328', soft: '#59636e', colors: ['#c4602b', '#008a76', '#6f63b8'] }));
save('speed-dark.svg', speed({ ink: '#f0f6fc', soft: '#9198a1', colors: ['#e07a45', '#12a28c', '#8580d6'] }));
