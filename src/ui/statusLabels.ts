import type { AssetStatus } from '../data/catalogTypes';

export const STATUS_LABEL: Record<AssetStatus, string> = {
  demo: 'DEMO',
  placeholder: 'EMPTY SLOT',
  'in-review': 'IN REVIEW',
  licensed: 'LICENSED',
  'user-imported': 'IMPORTED',
};
