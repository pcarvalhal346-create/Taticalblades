import { ACHIEVEMENTS } from '../../game/Achievements';
import { levelProgress, tierForLevel } from '../../game/Progression';
import { el } from '../dom';
import { bladeThumb, emptyState, itemName, progressBar, relativeTime, type Screen, type ScreenContext } from './common';

/** Overview built only from real player data. */
export class HomeScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-home' });

  constructor(private readonly ctx: ScreenContext) {}

  render(): void {
    const ctx = this.ctx;
    const registry = ctx.registry();
    const profile = ctx.session.profile;
    const lp = levelProgress(profile.xp);
    const lastRecent = profile.recent.map((r) => registry.blade(r.bladeId)).find((b) => b && registry.isAvailable(b));
    const featured = registry.listBlades().filter((b) => registry.isAvailable(b) && b.origin !== 'synthetic').sort((a, b) => Number(b.collectible) - Number(a.collectible) || b.addedAt.localeCompare(a.addedAt))[0];
    const recentItems = [...ctx.session.inventory].sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt)).slice(0, 6);
    const collections = ctx.session.collections().filter((p) => p.members.length).sort((a, b) => b.ratio - a.ratio).slice(0, 3);
    const recentAchievements = [...profile.achievements].sort((a, b) => b.unlockedAt.localeCompare(a.unlockedAt)).slice(0, 3);

    const tile = (title: string, body: Node[]) => el('section', { class: 'tb-tile' }, [el('h2', { class: 'tb-label', text: title }), ...body]);

    this.element.replaceChildren(
      el('section', { class: 'tb-hero' }, [
        el('div', {}, [
          el('span', { class: 'tb-label', text: `Level ${lp.level} · ${tierForLevel(lp.level)}` }),
          el('h1', { class: 'tb-screen__title', text: profile.displayName }),
          progressBar(lp.ratio, 'Experience to next level'),
          el('span', { class: 'tb-mono tb-muted', text: lp.next === null ? `${profile.xp} XP · max level` : `${profile.xp} / ${lp.next} XP` }),
        ]),
        el('div', { class: 'tb-hero__stats' }, [
          el('div', {}, [el('strong', { text: String(ctx.session.inventory.length) }), el('small', { text: 'items' })]),
          el('div', {}, [el('strong', { text: String(profile.completedCollectionIds.length) }), el('small', { text: 'collections' })]),
          el('div', {}, [el('strong', { text: `${profile.achievements.length}/${ACHIEVEMENTS.length}` }), el('small', { text: 'achievements' })]),
        ]),
      ]),
      el('div', { class: 'tb-tiles' }, [
        tile('Operations', [
          el('p', { class: 'tb-muted', text: 'First-person stealth prototype: reach the target unseen and extract.' }),
          el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Open operations', on: { click: () => ctx.navigate('missions') } }),
        ]),
        tile('Continue inspection', [
          lastRecent
            ? el('button', { class: 'tb-feature', attrs: { type: 'button' }, on: { click: () => ctx.inspect(lastRecent.id, null) } }, [bladeThumb(ctx, lastRecent, 'md'), el('span', {}, [el('strong', { text: lastRecent.displayName }), el('small', { text: `Inspected ${relativeTime(profile.recent[0]?.at ?? null)}` })])])
            : emptyState('Nothing inspected yet', 'Open the inspection bench to get started.', { label: 'Inspect', onClick: () => ctx.navigate('inspect') }),
        ]),
        tile('Featured available model', [
          featured
            ? el('button', { class: 'tb-feature', attrs: { type: 'button' }, on: { click: () => ctx.openBlade(featured.id) } }, [bladeThumb(ctx, featured, 'md'), el('span', {}, [el('strong', { text: featured.displayName }), el('small', { text: featured.collectible ? registry.manufacturerName(featured) : 'Demonstration object (not collectible)' })])])
            : emptyState('No available models', 'Import a GLB to add one.'),
        ]),
        tile('Recent items', [
          recentItems.length
            ? el('ul', { class: 'tb-linklist' }, recentItems.map((i) => el('li', {}, [el('button', { class: 'tb-btn tb-btn--link', attrs: { type: 'button' }, text: `${itemName(ctx, i)} · ${relativeTime(i.acquiredAt)}`, on: { click: () => ctx.openItem(i.instanceId) } })])))
            : el('p', { class: 'tb-muted', text: 'No items in your inventory yet.' }),
        ]),
        tile('Collection progress', [
          collections.length
            ? el('div', { class: 'tb-mini-collections' }, collections.map((p) => el('div', {}, [el('span', { text: `${p.collection.name} · ${p.ownedIds.length}/${p.members.length}` }), progressBar(p.ratio)])))
            : el('p', { class: 'tb-muted', text: 'No collection has members yet.' }),
          el('button', { class: 'tb-btn tb-btn--link', attrs: { type: 'button' }, text: 'All collections', on: { click: () => ctx.navigate('collections') } }),
        ]),
        tile('Recent achievements', [
          recentAchievements.length
            ? el('ul', { class: 'tb-linklist' }, recentAchievements.map((a) => el('li', { text: `${ACHIEVEMENTS.find((d) => d.id === a.id)?.name ?? a.id} · ${relativeTime(a.unlockedAt)}` })))
            : el('p', { class: 'tb-muted', text: 'No achievements unlocked yet.' }),
        ]),
      ]),
    );
  }
}
