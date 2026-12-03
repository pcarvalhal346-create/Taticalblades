import { ACHIEVEMENTS } from '../../game/Achievements';
import { levelProgress, LEVEL_THRESHOLDS, TIERS, tierForLevel } from '../../game/Progression';
import { el, formatBytes, section } from '../dom';
import { formatMissionTime, RANK_LABEL } from '../../game/mission/rating';
import { formatDuration, progressBar, relativeTime, screenHeader, type Screen, type ScreenContext } from './common';

export interface SaveActions {
  saveNow: () => Promise<void>;
  exportBackup: () => Promise<void>;
  importBackup: (file: File) => Promise<void>;
  resetProgress: () => Promise<void>;
  lastSavedAt: () => string | null;
  persistent: () => boolean;
  storage: () => Promise<{ usage: number; quota: number; persisted: boolean | null } | null>;
  requestPersistence: () => Promise<boolean>;
}

/** Local player profile, achievements and save management. */
export class ProfileScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen' });
  private readonly fileInput = el('input', { attrs: { type: 'file', accept: '.json,application/json', hidden: true } });

  constructor(private readonly ctx: ScreenContext, private readonly saves: SaveActions) {
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (file) void this.saves.importBackup(file);
    });
  }

  render(): void {
    const ctx = this.ctx;
    const p = ctx.session.profile;
    const lp = levelProgress(p.xp);
    const nameInput = el('input', { class: 'tb-input', attrs: { 'aria-label': 'Display name', maxlength: 40 } });
    nameInput.value = p.displayName;
    nameInput.addEventListener('change', () => {
      ctx.session.setDisplayName(nameInput.value);
      ctx.toast('Name saved.');
    });
    const unlocked = new Map(p.achievements.map((a) => [a.id, a.unlockedAt]));
    const favorites = ctx.session.inventory.filter((i) => i.favorite).length + p.favoriteBladeIds.length;
    const storageLine = el('dd', { text: '…' });
    void this.saves.storage().then((s) => (storageLine.textContent = s ? `${formatBytes(s.usage)} of ~${formatBytes(s.quota)}${s.persisted ? ' · protected' : ''}` : 'Unknown'));

    this.element.replaceChildren(
      this.fileInput,
      screenHeader('Profile', 'Local player profile. No account, nothing leaves this device unless you export a backup.'),
      el('div', { class: 'tb-profile' }, [
        section('Player', [
          el('div', { class: 'tb-field' }, [el('label', { class: 'tb-field__label', text: 'Display name' }), nameInput]),
          el('div', { class: 'tb-levelbox' }, [
            el('strong', { text: `Level ${lp.level} · ${tierForLevel(lp.level)}` }),
            progressBar(lp.ratio, 'Experience'),
            el('span', { class: 'tb-mono tb-muted', text: lp.next === null ? `${p.xp} XP · max level` : `${p.xp} / ${lp.next} XP` }),
          ]),
          el('p', { class: 'tb-field__hint', text: `Tiers: ${TIERS.map((t) => `${t.name} (L${t.minLevel})`).join(' · ')}. Levels at ${LEVEL_THRESHOLDS.slice(1, 6).join(', ')}… XP.` }),
        ]),
        section('Statistics', [
          el('dl', { class: 'tb-kv' }, [
            ...([
              ['Inspection time', formatDuration(p.totalInspectionSeconds)],
              ['Models inspected', String(p.inspectedBladeIds.length)],
              ['Entries discovered', String(p.discoveredBladeIds.length)],
              ['Items owned', String(ctx.session.inventory.length)],
              ['Favorites', String(favorites)],
              ['Completed collections', String(p.completedCollectionIds.length)],
              ['Achievements', `${p.achievements.length} / ${ACHIEVEMENTS.length}`],
              ['Photos captured', String(p.photosCaptured)],
              ['Profile created', new Date(p.createdAt).toLocaleDateString()],
              ['Last played', relativeTime(p.lastPlayedAt)],
            ] as Array<[string, string]>).flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]),
          ]),
        ]),
        this.operations(),
        section('Achievements', [
          el(
            'ul',
            { class: 'tb-achievements' },
            ACHIEVEMENTS.map((a) => {
              const at = unlocked.get(a.id);
              return el('li', { class: 'tb-achievement', attrs: { 'data-unlocked': String(!!at) } }, [
                el('strong', { text: a.name }),
                el('span', { text: a.description }),
                el('small', { class: 'tb-mono', text: at ? `Unlocked ${new Date(at).toLocaleString()} · +${a.xp} XP` : `Locked · +${a.xp} XP` }),
              ]);
            }),
          ),
        ]),
        section('Save data', [
          el('dl', { class: 'tb-kv' }, [
            el('dt', { text: 'Storage' }),
            el('dd', { text: this.saves.persistent() ? 'IndexedDB (this browser)' : 'Unavailable — progress is NOT saved' }),
            el('dt', { text: 'Last saved' }),
            el('dd', { text: relativeTime(this.saves.lastSavedAt()) }),
            el('dt', { text: 'Space used' }),
            storageLine,
          ]),
          el('p', { class: 'tb-notice tb-notice--muted', text: 'Progress saves automatically. Browser data can be removed by the browser, the operating system or you — export backups regularly. Permanent storage cannot be guaranteed.' }),
          el('div', { class: 'tb-actions' }, [
            el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Save now', on: { click: () => void this.saves.saveNow().then(() => this.render()) } }),
            el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Export backup', on: { click: () => void this.saves.exportBackup() } }),
            el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Import backup…', on: { click: () => this.fileInput.click() } }),
            el('button', {
              class: 'tb-btn tb-btn--secondary',
              attrs: { type: 'button' },
              text: 'Request persistent storage',
              on: { click: async () => ctx.toast((await this.saves.requestPersistence()) ? 'Persistent storage granted.' : 'The browser declined persistent storage.') },
            }),
          ]),
          el('p', { class: 'tb-field__hint', text: 'PLAYER DATA BACKUP (.json): profile, inventory, progress, achievements, settings and local catalog entries. It does NOT contain imported GLB model files (ASSET DATA) — keep your original GLBs and re-import them after restoring; the backup lists which files are referenced.' }),
          el('div', { class: 'tb-danger-zone' }, [
            el('strong', { text: 'Reset progress' }),
            el('p', { class: 'tb-muted', text: 'Deletes profile, inventory, XP and achievements on this device. Saved library assets are kept.' }),
            el('button', { class: 'tb-btn tb-btn--danger', attrs: { type: 'button' }, text: 'Reset progress…', on: { click: () => this.confirmReset() } }),
          ]),
        ]),
      ]),
    );
  }

  /** Phase M5: saved mission results and the armoury. */
  private operations(): HTMLElement {
    const session = this.ctx.session;
    const p = session.profile;
    const runs = p.missions.reduce((a, r) => ({ completed: a.completed + r.completions, failed: a.failed + r.failures }), { completed: 0, failed: 0 });
    const owned = session.knives.filter((k) => session.knifeOwnership(k).owned).length;
    const rows: Array<[string, string]> = [
      ['Credits (fictional)', String(p.armoury.credits)],
      ['Knives available', `${owned} / ${session.knives.length}`],
      ['Finishes bought', String(p.armoury.ownedFinishIds.length)],
      ['Missions completed', String(runs.completed)],
      ['Missions failed', String(runs.failed)],
      ...p.missions
        .filter((r) => r.completions > 0)
        .map((r): [string, string] => [session.missionName(r.missionId), `${r.bestRank ? RANK_LABEL[r.bestRank] : '—'} · ${r.bestScore} pts${r.bestTime !== null ? ` · ${formatMissionTime(r.bestTime)}` : ''}`]),
    ];
    return section('Operations', [el('dl', { class: 'tb-kv' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { class: 'tb-mono', text: v })]))]);
  }

  private confirmReset(): void {
    const input = el('input', { class: 'tb-input', attrs: { 'aria-label': 'Type RESET to confirm', placeholder: 'RESET', autocomplete: 'off' } });
    this.ctx.modal.open({
      title: 'Reset all progress?',
      tone: 'error',
      content: [el('p', { text: 'This permanently deletes your profile, inventory, XP and achievements on this device. Export a backup first if you may want them back.' }), el('label', { class: 'tb-field__label', text: 'Type RESET to confirm' }), input],
      actions: [
        {
          label: 'Reset progress',
          primary: true,
          onClick: async () => {
            if (input.value.trim() !== 'RESET') {
              input.focus();
              this.ctx.toast('Type RESET to confirm.', 'warn');
              return;
            }
            this.ctx.modal.close();
            await this.saves.resetProgress();
          },
        },
        { label: 'Cancel', onClick: () => this.ctx.modal.close() },
      ],
    });
  }
}
