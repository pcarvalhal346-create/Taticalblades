import type { ScreenContext } from './screens/common';
import { el } from './dom';

/**
 * First-launch flow: create a profile, explain catalog/inventory, point to
 * the available (demonstration) assets, grant a starter collectible only if
 * a real one exists, explain collections, and mention the import workflow.
 */
export function runOnboarding(ctx: ScreenContext, onDone: () => void): void {
  const registry = ctx.registry();
  const available = registry.listBlades().filter((b) => registry.isAvailable(b) && b.origin !== 'synthetic');
  const collectibles = available.filter((b) => registry.isCollectible(b));
  const starter = collectibles.find((b) => b.tags.includes('starter')) ?? collectibles[0] ?? null;
  let name = ctx.session.profile.displayName;
  let step = 0;

  const steps: Array<() => { title: string; content: Node[] }> = [
    () => {
      const input = el('input', { class: 'tb-input', attrs: { 'aria-label': 'Display name', maxlength: 40, value: name } });
      input.addEventListener('input', () => (name = input.value));
      return {
        title: 'Welcome to Tactical Blades',
        content: [
          el('p', { text: 'A non-combat workshop and collection simulator. Your profile stays on this device — no account, no personal data.' }),
          el('label', { class: 'tb-field__label', text: 'Choose a display name' }),
          input,
        ],
      };
    },
    () => ({
      title: 'Catalog & inventory',
      content: [
        el('p', { text: 'The CATALOG lists every digital model, including entries that are still waiting for a licensed 3D asset (clearly marked).' }),
        el('p', { text: 'Your INVENTORY holds individual items you own. You can own several copies of one model, each with its own finish, name and history.' }),
      ],
    }),
    () => ({
      title: 'Available models',
      content: ([
        el('p', { text: `${available.length} model(s) can be inspected right now:` }),
        el('ul', { class: 'tb-linklist' }, available.slice(0, 6).map((b) => el('li', { text: `${b.displayName}${b.collectible ? '' : ' — demonstration object, not a collectible'}` }))),
        collectibles.length ? null : el('p', { class: 'tb-notice tb-notice--muted', text: 'No licensed knife models ship with this build yet, so there are no collectibles. The demonstration object lets you try the inspection bench.' }),
      ] as Array<HTMLElement | null>).filter((n): n is HTMLElement => !!n),
    }),
    () => ({
      title: 'Starter collectible',
      content: starter
        ? [el('p', { text: `You receive a starter item: “${starter.displayName}”. Find it in your inventory.` })]
        : [el('p', { text: 'No valid starter collectible is available yet, so none is granted. You will not miss it: starter rewards are granted only for real, available models.' })],
    }),
    () => ({
      title: 'Collections & progression',
      content: [
        el('p', { text: 'Owning models fills COLLECTIONS. Inspecting new models, discovering entries and completing collections earns experience (XP) and unlocks achievements. Rewards are granted once — reloading never duplicates them.' }),
        el('p', { class: 'tb-muted', text: 'There are no purchases, loot boxes or gambling mechanics.' }),
      ],
    }),
    () => ({
      title: 'Adding models',
      content: [
        el('p', { text: 'Developers can import a Meshy GLB with “Import GLB” (inspection bench or catalog), then manage entries in the DEV section (enable Developer tools in Settings).' }),
        el('p', { text: 'Let’s open the inspection bench.' }),
      ],
    }),
  ];

  const finish = () => {
    ctx.session.setDisplayName(name);
    if (starter && !ctx.session.inventory.some((i) => i.acquisitionSource === 'starter')) {
      try {
        ctx.session.acquire(starter.id, 'starter');
      } catch {
        /* starter became unavailable: nothing granted */
      }
    }
    ctx.session.completeOnboarding();
    ctx.modal.close();
    onDone();
  };

  const show = () => {
    const s = steps[step]();
    const last = step === steps.length - 1;
    ctx.modal.open({
      title: `${s.title} (${step + 1}/${steps.length})`,
      content: s.content,
      actions: [
        { label: last ? 'Start inspecting' : 'Next', primary: true, onClick: () => (last ? finish() : (step++, show())) },
        ...(step > 0 ? [{ label: 'Back', onClick: () => (step--, show()) }] : []),
        { label: 'Skip', onClick: finish },
      ],
      onClose: () => {
        if (!ctx.session.profile.onboardingDone) finish();
      },
    });
  };
  show();
}
