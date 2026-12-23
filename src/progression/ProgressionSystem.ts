import { TUNING, type Difficulty } from '../config/tuning';
import type { RaceMode } from '../race/RaceManager';
import { statsFromUpgrades, type BikeStats, type UpgradeId } from '../vehicle/stats';
import type { SaveManager } from './SaveManager';

export const UPGRADES: { id: UpgradeId; name: string; desc: string }[] = [
  { id: 'engine', name: 'Motor', desc: 'Aceleração e velocidade' },
  { id: 'accel', name: 'Aceleração', desc: 'Arranque e saída de curva' },
  { id: 'vmax', name: 'Velocidade máxima', desc: 'Ritmo em reta' },
  { id: 'brakes', name: 'Travagem', desc: 'Travar mais tarde' },
  { id: 'grip', name: 'Aderência', desc: 'Mais velocidade em curva' },
  { id: 'nitro', name: 'Nitro', desc: 'Carrega mais, gasta menos' },
  { id: 'armor', name: 'Resistência', desc: 'Aguentar mais golpes' },
  { id: 'combat', name: 'Combate', desc: 'Golpes mais fortes' },
];

export interface Stage {
  name: string; mode: RaceMode; difficulty: Difficulty; goalText: string; reward: number;
  opponents?: number; laps?: number;
  /** Número de veículos no trânsito; por omissão usa o valor global. */
  traffic?: number;
  passed: (r: RaceResult) => boolean;
}
export interface RaceResult {
  mode: RaceMode; position: number; time: number; bestLap: number; score: number; takedowns: number; bestCombo: number;
}
export const STAGES: Stage[] = [
  { name: 'Primeira saída', mode: 'race', difficulty: 'facil', opponents: 3, laps: 2, traffic: 7, goalText: 'Acaba no top 3 de 4 pilotos', reward: 800, passed: (r) => r.position <= 3 },
  { name: 'Contra o vento', mode: 'timeAttack', difficulty: 'normal', goalText: 'Faz uma volta abaixo de 0:52', reward: 900, passed: (r) => r.bestLap < 52 },
  { name: 'Mau feitio', mode: 'roadRage', difficulty: 'facil', goalText: 'Consegue 5 takedowns', reward: 1200, passed: (r) => r.takedowns >= 5 },
  { name: 'Pelotão completo', mode: 'race', difficulty: 'normal', goalText: 'Acaba no top 4 de 8 pilotos', reward: 1600, passed: (r) => r.position <= 4 },
  { name: 'Fúria atlântica', mode: 'roadRage', difficulty: 'normal', goalText: 'Faz 70 000 pontos', reward: 2200, passed: (r) => r.score >= 70000 },
  { name: 'Rei da costa', mode: 'race', difficulty: 'dificil', goalText: 'Vence no nível difícil', reward: 5000, passed: (r) => r.position === 1 },
];

export interface Payout { lines: { label: string; value: number }[]; total: number; records: string[]; stageCleared: boolean }

/** Economia e carreira. Único sítio que altera dinheiro, melhorias e recordes. */
export class ProgressionSystem {
  constructor(private readonly save: SaveManager) {}

  get stats(): BikeStats { return statsFromUpgrades(this.save.data.upgrades); }

  cost(id: UpgradeId): number | null {
    const lv = this.save.data.upgrades[id];
    const E = TUNING.economy;
    return lv >= E.maxLevel ? null : Math.round((E.upgradeBase * E.upgradeGrowth ** lv) / 50) * 50;
  }
  buy(id: UpgradeId): boolean {
    const c = this.cost(id);
    if (c === null || c > this.save.data.money) return false;
    this.save.data.money -= c;
    this.save.data.upgrades[id]++;
    this.save.save();
    return true;
  }

  settle(r: RaceResult, stageIndex: number | null): Payout {
    const d = this.save.data, E = TUNING.economy;
    const lines: Payout['lines'] = [];
    const records: string[] = [];
    if (r.mode === 'race') {
      lines.push({ label: `${r.position}.º lugar`, value: E.race[r.position - 1] ?? 300 });
      lines.push({ label: 'Estilo', value: Math.round(r.score * 0.02) });
      // O recorde de prova só conta na distância padrão, para ser comparável.
      if (stageIndex !== 0 && (d.bestRace === null || r.time < d.bestRace)) { d.bestRace = r.time; records.push('prova'); }
    } else if (r.mode === 'timeAttack') {
      lines.push({ label: 'Sessão completa', value: E.timeAttack });
      if (d.bestLap === null || r.bestLap < d.bestLap) lines.push({ label: 'Novo recorde de volta', value: E.timeAttackRecord });
    } else {
      lines.push({ label: 'Pontuação', value: Math.round(r.score * E.ragePerPoint) });
      if (r.score > d.bestRage) { d.bestRage = r.score; records.push('Road Rage'); }
    }
    if (Number.isFinite(r.bestLap) && (d.bestLap === null || r.bestLap < d.bestLap)) { d.bestLap = r.bestLap; records.push('volta'); }
    let stageCleared = false;
    if (stageIndex !== null && STAGES[stageIndex]!.passed(r)) {
      stageCleared = true;
      if (stageIndex === d.stage) { d.stage++; lines.push({ label: 'Prémio de carreira', value: STAGES[stageIndex]!.reward }); }
    }
    const total = lines.reduce((n, l) => n + l.value, 0);
    d.money += total;
    this.save.save();
    return { lines, total, records, stageCleared };
  }
}
