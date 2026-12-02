import type { ItemInstance, PlayerProfile } from './types';

export interface AchievementState {
  profile: PlayerProfile;
  inventory: readonly ItemInstance[];
  /** Number of available (non-synthetic) catalog entries the player discovered. */
  discoveredAvailable: number;
  completedCollections: number;
}

export interface AchievementDefinition {
  id: string;
  name: string;
  description: string;
  xp: number;
  /** Shown as locked hint even before unlock. */
  hidden: boolean;
  isUnlocked: (state: AchievementState) => boolean;
}

/** Driven only by real, implemented game events/state. */
export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  { id: 'first-inspection', name: 'First Inspection', description: 'Inspect your first digital model.', xp: 25, hidden: false, isUnlocked: (s) => s.profile.inspectedBladeIds.length >= 1 },
  { id: 'first-collection-item', name: 'First Collection Item', description: 'Acquire your first collectible item.', xp: 50, hidden: false, isUnlocked: (s) => s.inventory.length >= 1 },
  { id: 'curator', name: 'Curator', description: 'Discover ten available catalog entries.', xp: 100, hidden: false, isUnlocked: (s) => s.discoveredAvailable >= 10 },
  {
    id: 'personal-favorites',
    name: 'Personal Favorites',
    description: 'Mark five items or catalog entries as favorites.',
    xp: 50,
    hidden: false,
    isUnlocked: (s) => s.inventory.filter((i) => i.favorite).length + s.profile.favoriteBladeIds.length >= 5,
  },
  { id: 'collection-complete', name: 'Collection Complete', description: 'Complete an available collection.', xp: 150, hidden: false, isUnlocked: (s) => s.completedCollections >= 1 },
  {
    id: 'master-of-details',
    name: 'Master of Details',
    description: 'Inspect in both bench and floating presentation modes.',
    xp: 50,
    hidden: false,
    isUnlocked: (s) => ['bench', 'floating'].every((m) => s.profile.presentationModesUsed.includes(m)),
  },
  { id: 'photo-archive', name: 'Photo Archive', description: 'Capture and save an in-game photograph.', xp: 50, hidden: false, isUnlocked: (s) => s.profile.photosCaptured >= 1 },
  { id: 'museum-curator', name: 'Museum Curator', description: 'Complete three collections.', xp: 300, hidden: false, isUnlocked: (s) => s.completedCollections >= 3 },
];

/** Ids that are satisfied now but not yet recorded as unlocked. */
export function newlyUnlocked(state: AchievementState): AchievementDefinition[] {
  const have = new Set(state.profile.achievements.map((a) => a.id));
  return ACHIEVEMENTS.filter((a) => !have.has(a.id) && a.isUnlocked(state));
}
