import { TUNING } from '../config/tuning';
import { clamp01, kmh } from '../core/math';
import type { ScorePop } from '../race/ComboSystem';
import type { Simulation } from '../race/Simulation';
import { NitroSystem } from '../nitro/NitroSystem';
import { Minimap } from './Minimap';
import { el, fmtNum, fmtTime } from './dom';

/** Escreve no DOM apenas quando o valor muda. */
class Text {
  private last = '';
  constructor(readonly node: HTMLElement) {}
  set(v: string): void { if (v !== this.last) this.node.textContent = this.last = v; }
}
const bar = (cls: string): [HTMLElement, HTMLElement] => { const f = el('i'); return [el('div', `bar ${cls}`, f), f]; };

export class Hud {
  readonly root = el('div', 'hud');
  private readonly map = new Minimap();
  private readonly pos = new Text(el('b')); private readonly posOf = new Text(el('small'));
  private readonly lap = new Text(el('span')); private readonly time = new Text(el('b')); private readonly sub = new Text(el('span'));
  private readonly speed = new Text(el('b')); private readonly gear = new Text(el('em'));
  private readonly mult = new Text(el('b')); private readonly comboN = new Text(el('span')); private readonly score = new Text(el('span', 'score'));
  private readonly level = new Text(el('span', 'nlevel'));
  private readonly rpm: HTMLElement; private readonly nitro: HTMLElement; private readonly nitroBox: HTMLElement;
  private readonly health: HTMLElement; private readonly healthBox: HTMLElement; private readonly comboT: HTMLElement;
  private readonly combo: HTMLElement; private readonly pops = el('div', 'pops'); private readonly banner = el('div', 'banner');
  private readonly posBox: HTMLElement;
  private readonly flash = el('div', 'flash');
  private frame = 0;
  private bannerTimer = 0;
  private bestLap: number | null = null;

  constructor() {
    const [rb, rf] = bar('rpm'), [nb, nf] = bar('nitro'), [hb, hf] = bar('health'), [cb, cf] = bar('ctime');
    this.rpm = rf; this.nitro = nf; this.nitroBox = nb; this.health = hf; this.healthBox = hb; this.comboT = cf;
    nb.append(el('u'), el('u'));
    this.combo = el('div', 'combo', el('div', 'cx', this.mult.node), this.comboN.node, cb);
    this.posBox = el('div', 'pos', this.pos.node, this.posOf.node);
    this.root.append(
      this.flash,
      el('div', 'h-tl', this.posBox, this.lap.node),
      el('div', 'h-tr', this.time.node, this.sub.node, this.score.node),
      this.map.root,
      el('div', 'cluster',
        el('div', 'spd', this.gear.node, this.speed.node, el('small', '', 'km/h')), rb,
        el('div', 'row', el('label', '', 'Nitro'), nb, this.level.node),
        el('div', 'row', el('label', '', 'Resistência'), hb, el('span', 'nlevel'))),
      this.combo, this.pops, this.banner,
    );
  }

  start(sim: Simulation, bestLap: number | null): void {
    this.map.prepare(sim);
    this.bestLap = bestLap;
    this.pops.replaceChildren(); this.banner.className = 'banner';
    this.root.dataset.mode = sim.config.mode;
    this.root.classList.remove('hurry');
    this.map.draw(sim, 0xf0432a);
  }

  update(sim: Simulation, playerColor: number, dt: number): void {
    const p = sim.player, { race, combo } = sim;
    this.speed.set(String(Math.max(0, Math.round(kmh(p.speed)))));
    this.gear.set(String(p.gear));
    this.rpm.style.transform = `scaleX(${clamp01(p.rpm).toFixed(3)})`;
    this.nitro.style.transform = `scaleX(${(p.energy / TUNING.nitro.max).toFixed(3)})`;
    const lv = p.nitroOn ? p.nitroLevel : NitroSystem.levelFor(p.energy);
    this.nitroBox.dataset.lv = String(lv);
    this.nitroBox.classList.toggle('on', p.nitroOn);
    this.level.set(lv < 0 ? '' : TUNING.nitro.levels[lv]!.name);
    const h = clamp01(p.health / p.stats.health);
    this.health.style.transform = `scaleX(${h.toFixed(3)})`;
    this.healthBox.classList.toggle('low', h < 0.3); this.healthBox.classList.toggle('shield', p.shield > 0);

    const mode = sim.config.mode;
    if (mode === 'race') {
      this.pos.set(`${p.position}º`); this.posOf.set(`de ${sim.racers.length}`);
      this.lap.set(`Volta ${Math.min(race.laps, p.lap + 1)} de ${race.laps}`);
      this.time.set(fmtTime(p.finished ? p.finishTime : race.time));
      this.sub.set(p.lastLap ? `Última ${fmtTime(p.lastLap)}` : '');
    } else if (mode === 'timeAttack') {
      this.pos.set(fmtTime(p.finished ? p.lastLap : Math.max(0, race.time - p.lapStart))); this.posOf.set('');
      this.lap.set(`Volta ${Math.min(race.laps, p.lap + 1)} de ${race.laps}`);
      this.time.set(this.bestLap ? fmtTime(this.bestLap) : 'Sem recorde'); this.sub.set(this.bestLap ? 'Melhor volta' : '');
    } else {
      this.pos.set(fmtNum(combo.score)); this.posOf.set('pontos');
      this.lap.set(`${p.takedowns} takedown${p.takedowns === 1 ? '' : 's'}`);
      this.time.set(race.timeLeft.toFixed(1)); this.sub.set('segundos');
      this.root.classList.toggle('hurry', race.timeLeft < 10);
    }
    this.score.set(mode === 'race' ? `${fmtNum(combo.score)} pts` : '');
    this.combo.classList.toggle('show', combo.count > 1);
    if (combo.count > 1) {
      this.mult.set(`×${combo.multiplier}`); this.comboN.set(`${combo.count} em cadeia`);
      this.comboT.style.transform = `scaleX(${clamp01(combo.timer / TUNING.combo.window).toFixed(3)})`;
    }
    if (this.frame++ % 3 === 0) this.map.draw(sim, playerColor);
    if (this.bannerTimer > 0 && (this.bannerTimer -= dt) <= 0) this.banner.className = 'banner';
  }

  newBest(t: number): void { if (this.bestLap === null || t < this.bestLap) this.bestLap = t; }

  pop(p: ScorePop): void {
    const n = el('div', `pop ${p.tone}`, el('span', '', p.text), p.points > 0 && el('b', '', `+${fmtNum(p.points)}`));
    this.pops.prepend(n);
    while (this.pops.childElementCount > 4) this.pops.lastElementChild!.remove();
    setTimeout(() => n.remove(), 1700);
  }
  say(text: string, sub = '', tone = '', seconds = 1.6): void {
    this.banner.replaceChildren(el('b', '', text), sub ? el('span', '', sub) : '');
    this.banner.className = 'banner';
    void this.banner.offsetWidth;
    this.banner.className = `banner show ${tone}`;
    this.bannerTimer = seconds;
  }
  bump(): void { this.posBox.classList.remove('bump'); void this.posBox.offsetWidth; this.posBox.classList.add('bump'); }
  hurt(kind: 'hit' | 'crash'): void { this.flash.className = 'flash'; void this.flash.offsetWidth; this.flash.className = `flash ${kind}`; }
}
