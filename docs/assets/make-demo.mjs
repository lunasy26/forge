// Generates the animated terminal demo for the READMEs: docs/assets/demo-en.svg and demo-ru.svg.
// The guard texts are real forge hook output (lightly shortened); regenerate after changing them:
//   node docs/assets/make-demo.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEXT = {
  en: {
    title: 'Claude Code + forge',
    labels: { deny: 'deny', ask: 'ask', block: 'block' },
    scenes: [
      { tool: 'Bash', input: 'git push --force origin main', kind: 'deny',
        text: 'forge: pushing to the protected branch "main" is forbidden (git.protected_branches). Work in a separate branch and suggest a PR or a merge to the user.' },
      { tool: 'Bash', input: 'git commit -m "wip"', kind: 'ask',
        text: 'forge: the commit would include what looks like a secret: config.js:1 — AWS access key. Take it out of the index and keep secrets in a file git ignores — or confirm if it is intentional.' },
      { tool: 'Edit', input: '.env', kind: 'deny',
        text: 'forge: file ".env" is protected (pattern ".env" in protected_files). Do not edit it; if the change is really needed, ask the user.' },
      { tool: 'Stop', input: 'Claude tries to end the turn', kind: 'block', dim: true,
        text: 'forge: the check before finishing failed.\n✗ cart › applies the 10% discount: expected 90, got 100\nFix it and finish again.' },
    ],
  },
  ru: {
    title: 'Claude Code + forge',
    labels: { deny: 'запрет', ask: 'вопрос', block: 'стоп' },
    scenes: [
      { tool: 'Bash', input: 'git push --force origin main', kind: 'deny',
        text: 'forge: push в защищённую ветку «main» запрещён (git.protected_branches). Работай в отдельной ветке и предложи пользователю PR или слияние.' },
      { tool: 'Bash', input: 'git commit -m "wip"', kind: 'ask',
        text: 'forge: в коммит попадёт то, что похоже на секрет: config.js:1 — ключ доступа AWS. Убери это из индекса и храни секреты в файле, который git игнорирует, — или подтверди, если так и задумано.' },
      { tool: 'Edit', input: '.env', kind: 'deny',
        text: 'forge: файл «.env» защищён (паттерн «.env» в protected_files). Не редактируй его; если правка действительно нужна — попроси пользователя.' },
      { tool: 'Stop', input: 'Claude пытается завершить ход', kind: 'block', dim: true,
        text: 'forge: проверка перед завершением не прошла.\n✗ cart › applies the 10% discount: expected 90, got 100\nИсправь и заверши работу снова.' },
    ],
  },
};

const W = 900, PAD = 22, TOP = 52, LH = 20, FS = 14, CHAR = 8.45;
const INDENT = 11; // characters before the wrapped reason text
const COLS = Math.floor((W - 2 * PAD) / CHAR);
const CYCLE = 18, STEP = 3.2, FIRST = 0.6, REPLY = 1.1, FADE_AT = 16.6;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function wrap(text, width) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      if (line && line.length + 1 + word.length > width) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

function build(lang) {
  const { title, labels, scenes } = TEXT[lang];
  const rows = []; // { t, html }
  let y = TOP;
  scenes.forEach((s, i) => {
    const t0 = FIRST + i * STEP;
    const input = s.dim ? `<tspan class="dim">${esc(s.input)}</tspan>` : `<tspan class="cmd">${esc(s.input)}</tspan>`;
    rows.push({ t: t0, y, html: `<tspan class="prompt">❯ </tspan><tspan class="tool">${s.tool}</tspan>  ${input}` });
    y += LH;
    const lines = wrap(s.text, COLS - INDENT);
    lines.forEach((line, j) => {
      const label = j === 0 ? `<tspan class="${s.kind}">${esc(`  ${labels[s.kind]}`.padEnd(INDENT - 1))}</tspan> ` : ' '.repeat(INDENT);
      const cls = line.startsWith('✗') ? 'fail' : 'msg';
      rows.push({ t: t0 + REPLY, y, html: `${label}<tspan class="${cls}">${esc(line)}</tspan>` });
      y += LH;
    });
    y += LH * 0.6;
  });
  const H = Math.ceil(y + PAD - LH * 0.6);

  const pct = (sec) => ((sec / CYCLE) * 100).toFixed(2);
  const css = rows.map((r, i) => `@keyframes k${i}{0%,${pct(r.t)}%{opacity:0}${pct(r.t + 0.25)}%,${pct(FADE_AT)}%{opacity:1}${pct(FADE_AT + 0.6)}%,100%{opacity:0}}.r${i}{animation:k${i} ${CYCLE}s linear infinite}`).join('\n');
  const text = rows.map((r, i) => `<text class="r${i}" x="${PAD}" y="${r.y}" xml:space="preserve">${r.html}</text>`).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(scenes.map((s) => `${s.tool} ${s.input}: ${s.text}`).join(' | '))}">
<style>
text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;font-size:${FS}px;fill:#d4d4d8;opacity:0}
.prompt{fill:#a78bfa}.tool{fill:#7dd3fc;font-weight:600}.cmd{fill:#f4f4f5}.dim{fill:#a1a1aa;font-style:italic}
.deny{fill:#f87171;font-weight:600}.ask{fill:#fbbf24;font-weight:600}.block{fill:#fb923c;font-weight:600}
.msg{fill:#d4d4d8}.fail{fill:#fca5a5}.title{fill:#a1a1aa;font-size:13px;opacity:1}
${css}
@media (prefers-reduced-motion:reduce){text{animation:none!important;opacity:1}}
</style>
<rect width="${W}" height="${H}" rx="10" fill="#18181b"/>
<rect width="${W}" height="34" rx="10" fill="#27272a"/><rect y="24" width="${W}" height="10" fill="#27272a"/>
<circle cx="20" cy="17" r="6" fill="#f87171"/><circle cx="40" cy="17" r="6" fill="#fbbf24"/><circle cx="60" cy="17" r="6" fill="#4ade80"/>
<text class="title" x="${W / 2}" y="22" text-anchor="middle">${esc(title)}</text>
${text}
</svg>
`;
}

const dir = dirname(fileURLToPath(import.meta.url));
for (const lang of Object.keys(TEXT)) writeFileSync(join(dir, `demo-${lang}.svg`), build(lang));
