import { readFile, writeFile } from 'node:fs/promises';
const icons = JSON.parse(await readFile('node_modules/lucide-static/icon-nodes.json', 'utf8'));
const names =
  'mic mic-2 audio-lines history notebook-pen notebook-text book-open text-quote braces chart-no-axes-column settings settings-2 shield-check circle-help circle-question-mark download upload file-audio file-up arrow-up-from-line arrow-right arrow-left chevron-down chevron-right chevrons-up-down check check-check clipboard clipboard-copy copy undo-2 trash-2 x wand-sparkles sparkles pen-line list list-ordered file-text messages-square mail case-sensitive square text-cursor spell-check globe languages keyboard command sliders-horizontal circle-stop rotate-ccw clock clock-3 pencil save bookmark plus search timer zap type audio-waveform book-open-text lock lock-keyhole hard-drive cloud-off cpu circle-alert square-pen activity tag icons notebook folder-open sticky-note text cursor-text text-select info align-left import refresh-cw ellipsis replace arrow-up-right'.split(
    ' ',
  );
const aliases = {
  history: 'rotate-ccw-clock',
  'trash-2': 'trash',
  'circle-alert': 'circle-exclamation-point',
  'file-audio': 'file-volume',
};
let map = {};
for (const name of names) {
  const glyph = icons[aliases[name] || name];
  if (glyph)
    map[name] =
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      glyph
        .map(
          ([tag, attrs]) =>
            '<' +
            tag +
            ' ' +
            Object.entries(attrs)
              .map(([k, v]) => k + '="' + v + '"')
              .join(' ') +
            '/>',
        )
        .join('') +
      '</svg>';
}
await writeFile(
  'src/icons.mjs',
  '// Generated from lucide-static. See NOTICE.txt.\nconst map=' +
    JSON.stringify(map) +
    ';\nexport const icon=name=>map[name]||map["info"];\n',
);
