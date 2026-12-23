// Junta o build "single" num único HTML autónomo, sem ficheiros externos.
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../dist-single/', import.meta.url).pathname;
const assets = join(dir, 'assets');
const read = (ext) => readdirSync(assets).filter((f) => f.endsWith(ext)).map((f) => readFileSync(join(assets, f), 'utf8')).join('\n');
// `</script` e `<!--` dentro do JS terminariam a etiqueta antes do tempo.
const js = read('.js').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const css = read('.css');

let html = readFileSync(join(dir, 'index.html'), 'utf8');
html = html.replace(/<link[^>]+rel="(?:stylesheet|modulepreload)"[^>]*>\s*/g, '').replace(/<script[^>]+src="[^"]+"[^>]*><\/script>\s*/g, '');
html = html.replace('</head>', () => `<style>${css}</style>\n</head>`).replace('</body>', () => `<script type="module">${js}</script>\n</body>`);
if (/(?:src|href)="\.?\/?assets\//.test(html)) throw new Error('Ficou uma referência externa no HTML único');
writeFileSync(join(dir, 'index.html'), html);
rmSync(assets, { recursive: true });
console.log(`dist-single/index.html  ${(html.length / 1024).toFixed(0)} kB`);
