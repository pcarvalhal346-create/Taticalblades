import type { DisplayedModel } from '../systems/InspectionController';
import { CATEGORY_LABELS } from '../data/catalogTypes';
import { STATUS_LABEL } from './CatalogPanel';
import { el, formatNumber, section } from './dom';
import { ICONS } from './icons';
import { issueList, reportTable, textureList } from './AssetReportView';

export interface InfoPanelActions {
  onSaveToLibrary: () => void;
  onEditLibraryAsset: () => void;
  onRemoveLibraryAsset: () => void;
}

/** Identity, provenance, asset analysis and library actions. */
export class InfoPanel {
  readonly element: HTMLDivElement;

  constructor(private readonly actions: InfoPanelActions) {
    this.element = el('div', { class: 'tb-info' });
    this.renderEmpty();
  }

  renderEmpty(message = 'No object on the bench.'): void {
    this.element.replaceChildren(el('p', { class: 'tb-muted', text: message }));
  }

  render(model: Readonly<DisplayedModel>): void {
    const { entry, report } = model;
    const stats = model.model.stats;
    const header = el('div', { class: 'tb-info__header' }, [
      el('div', { class: 'tb-info__eyebrow' }, [
        el('span', { class: 'tb-label', text: CATEGORY_LABELS[entry.category] }),
        el('span', { class: 'tb-chip', attrs: { 'data-status': entry.assetStatus }, text: model.source === 'library' ? 'LIBRARY' : STATUS_LABEL[entry.assetStatus] }),
      ]),
      el('h2', { class: 'tb-info__title', text: entry.displayName }),
      el('div', { class: 'tb-info__maker', text: entry.manufacturer }),
    ]);

    const notices: HTMLElement[] = [];
    if (entry.assetStatus === 'demo') notices.push(el('p', { class: 'tb-notice', text: 'Demonstration object — not a knife and not a collectible asset.' }));
    if (model.source === 'import') notices.push(el('p', { class: 'tb-notice', text: 'Imported for this session only. Save it to the local library to keep it.' }));
    if (entry.assetStatus !== 'licensed' && entry.assetStatus !== 'demo') {
      notices.push(el('p', { class: 'tb-notice tb-notice--muted', text: 'Licence not verified for distribution. AI-generated or third-party models are visual representations, not accurate replicas.' }));
    }

    const actions: HTMLElement[] = [];
    const action = (icon: string, label: string, onClick: () => void, cls = 'tb-btn--secondary') => {
      const b = el('button', { class: `tb-btn ${cls}`, attrs: { type: 'button' }, on: { click: onClick } });
      b.innerHTML = icon;
      b.append(el('span', { text: label }));
      return b;
    };
    if (model.source === 'import') actions.push(action(ICONS.save, 'Save to library', this.actions.onSaveToLibrary, 'tb-btn--primary'));
    if (model.source === 'library') {
      actions.push(action(ICONS.edit, 'Edit presentation & details', this.actions.onEditLibraryAsset));
      actions.push(action(ICONS.trash, 'Remove from library', this.actions.onRemoveLibraryAsset, 'tb-btn--danger'));
    }

    const children: Array<HTMLElement | null> = [
      header,
      ...notices,
      actions.length ? el('div', { class: 'tb-actions' }, actions) : null,
      el('p', { class: 'tb-info__desc', text: entry.description || 'No description.' }),
    ];

    if (report) {
      children.push(section('Asset analysis', [issueList(report.issues)]));
      children.push(section('Statistics', [reportTable(report)]));
      children.push(section('Textures', [textureList(report)]));
    } else {
      children.push(
        section('Statistics', [
          el('dl', { class: 'tb-kv' }, [
            el('dt', { text: 'Triangles' }),
            el('dd', { text: formatNumber(stats.triangles) }),
            el('dt', { text: 'Meshes' }),
            el('dd', { text: formatNumber(stats.meshes) }),
            el('dt', { text: 'Materials' }),
            el('dd', { text: formatNumber(stats.materials) }),
          ]),
        ]),
      );
    }

    const source = entry.sourceURL
      ? el('a', { text: entry.sourceURL, attrs: { href: entry.sourceURL, target: '_blank', rel: 'noopener noreferrer' } })
      : null;
    children.push(
      section('Asset provenance', [
        el('dl', { class: 'tb-kv' }, [
          el('dt', { text: 'Author' }),
          el('dd', { text: entry.assetAuthor ?? 'Unknown' }),
          el('dt', { text: 'Source' }),
          el('dd', {}, [source ?? 'Unknown']),
          el('dt', { text: 'Licence' }),
          el('dd', { text: entry.license ?? 'Unknown / unverified' }),
          el('dt', { text: 'Attribution' }),
          el('dd', { text: entry.attribution ?? '—' }),
        ]),
      ]),
    );
    this.element.replaceChildren(...children.filter((c): c is HTMLElement => !!c));
  }
}
