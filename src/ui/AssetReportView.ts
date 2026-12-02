import type { AssetIssue, AssetReport } from '../assets/AssetAnalyzer';
import { el, formatBytes, formatNumber } from './dom';

const SEVERITY_LABEL: Record<AssetIssue['severity'], string> = { error: 'ERROR', warning: 'WARN', info: 'NOTE' };

export function issueList(issues: readonly AssetIssue[]): HTMLElement {
  if (!issues.length) return el('p', { class: 'tb-muted', text: 'No issues detected.' });
  const order = { error: 0, warning: 1, info: 2 } as const;
  return el(
    'ul',
    { class: 'tb-issues', attrs: { role: 'list' } },
    [...issues]
      .sort((a, b) => order[a.severity] - order[b.severity])
      .map((issue) =>
        el('li', { class: 'tb-issue', attrs: { 'data-severity': issue.severity } }, [
          el('span', { class: 'tb-issue__tag', text: SEVERITY_LABEL[issue.severity] }),
          el('span', { text: issue.message }),
        ]),
      ),
  );
}

export function reportTable(report: AssetReport): HTMLElement {
  const [x, y, z] = report.boundsSize;
  const mm = (m: number) => `${(m * 1000).toFixed(m < 0.1 ? 1 : 0)}`;
  const rows: Array<[string, string]> = [
    ['File', report.fileName],
    ['File size', formatBytes(report.fileSize)],
    ['Triangles', formatNumber(report.triangles)],
    ['Vertices', formatNumber(report.vertices)],
    ['Meshes', formatNumber(report.meshes)],
    ['Draw calls', formatNumber(report.drawCalls)],
    ['Materials', formatNumber(report.materials)],
    ['Textures', formatNumber(report.textures.length)],
    ['Largest texture', report.maxTextureSize ? `${report.maxTextureSize}px` : '—'],
    ['Texture memory (est.)', formatBytes(report.textureMemoryBytes)],
    ['Bounds (file units as mm)', `${mm(x)} × ${mm(y)} × ${mm(z)}`],
    ['Scene nodes', formatNumber(report.nodes)],
  ];
  return el('dl', { class: 'tb-kv' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
}

export function textureList(report: AssetReport): HTMLElement {
  if (!report.textures.length) return el('p', { class: 'tb-muted', text: 'No textures.' });
  return el(
    'ul',
    { class: 'tb-texlist', attrs: { role: 'list' } },
    report.textures.map((t) =>
      el('li', {}, [
        el('span', { class: 'tb-texlist__slots', text: t.slots.join(', ') }),
        el('span', { class: 'tb-texlist__meta', text: `${t.width}×${t.height}${t.compressed ? ' · GPU-compressed' : ''} · ${formatBytes(t.bytes)}` }),
      ]),
    ),
  );
}
