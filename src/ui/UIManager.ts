import { SWATCHES } from '../config/paint';
import { QUALITY, type QualityId } from '../config/quality';
import { DIFFICULTY, TUNING, type Difficulty } from '../config/tuning';
import type { MenuAction } from '../input/InputManager';
import { STAGES, UPGRADES, type Payout, type ProgressionSystem, type RaceResult } from '../progression/ProgressionSystem';
import type { SaveManager, Settings } from '../progression/SaveManager';
import type { RaceMode, Standing } from '../race/RaceManager';
import type { UiSound } from '../audio/AudioManager';
import { button, el, fmtNum, fmtTime, hex, logo } from './dom';

export type Screen = 'menu' | 'modes' | 'garage' | 'settings' | 'help' | 'pause' | 'results' | 'none';
export interface UiHost {
  startRace(mode: RaceMode, stage: number | null): void;
  resume(): void; restart(): void; reset(): void; quit(): void;
  paintChanged(): void; settingsChanged(s: Settings, key: keyof Settings): void;
  screenChanged(s: Screen): void;
  sound(s: UiSound): void;
}
const CONTROLS: [string, string, string][] = [
  ['W / ↑', 'Acelerar', 'RT'], ['S / ↓', 'Travar', 'LT'], ['A D / ← →', 'Direção', 'Analógico'], ['Shift', 'Nitro', 'A'],
  ['Espaço', 'Derrapagem', 'B'], ['Q / E', 'Golpe à esquerda / direita', 'LB / RB'], ['F', 'Bloquear', 'Y'],
  ['C', 'Mudar câmara', 'Back'], ['R', 'Reposicionar', 'R3'], ['Esc', 'Pausa', 'Start'],
];

/** Menus. Navegáveis por rato, toque, teclado (setas + Enter) e gamepad. */
export class UIManager {
  readonly root = el('div', 'ui');
  private screen: Screen = 'none';
  private back: Screen = 'menu';
  private tab: 'upgrades' | 'paint' = 'upgrades';

  constructor(private readonly save: SaveManager, private readonly prog: ProgressionSystem, private readonly host: UiHost) {
    this.root.addEventListener('focusin', () => this.host.sound('move'));
  }
  get current(): Screen { return this.screen; }

  show(s: Screen): void {
    this.screen = s;
    this.root.className = `ui s-${s}`;
    this.root.replaceChildren();
    this.host.screenChanged(s);
    if (s === 'menu') this.back = 'menu';
    if (s === 'menu') this.menu(); else if (s === 'modes') this.modes(); else if (s === 'garage') this.garage();
    else if (s === 'settings') this.settings(); else if (s === 'help') this.help(); else if (s === 'pause') this.pause();
    if (matchMedia('(hover: hover)').matches) this.root.querySelector<HTMLElement>('.primary, button')?.focus({ preventScroll: true });
  }

  private go(s: Screen): () => void { return () => { this.host.sound('ok'); this.back = this.screen === 'pause' ? 'pause' : 'menu'; this.show(s); }; }
  goBack(): void {
    this.host.sound('back');
    if (this.screen === 'pause') this.host.resume();
    else if (this.screen === 'results') this.host.quit();
    else if (this.screen !== 'menu' && this.screen !== 'none') this.show(this.back === this.screen ? 'menu' : this.back);
  }

  navigate(a: MenuAction): void {
    if (this.screen === 'none') return;
    if (a === 'back') { this.goBack(); return; }
    const act = document.activeElement as HTMLElement | null;
    if (a === 'ok') { act?.click(); return; }
    if (act instanceof HTMLInputElement && act.type === 'range' && (a === 'left' || a === 'right')) { if (a === 'left') act.stepDown(); else act.stepUp(); act.dispatchEvent(new Event('input')); return; }
    const items = [...this.root.querySelectorAll<HTMLElement>('button:not(:disabled), input')];
    if (!act || !this.root.contains(act)) { items[0]?.focus(); return; }
    // Navegação espacial: o elemento mais próximo na direção pedida.
    const c = act.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best: HTMLElement | null = null, bs = Infinity;
    for (const it of items) {
      if (it === act) continue;
      const r = it.getBoundingClientRect(), dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
      const [main, cross] = a === 'up' ? [-dy, dx] : a === 'down' ? [dy, dx] : a === 'left' ? [-dx, dy] : [dx, dy];
      if (main < 6) continue;
      const k = main + Math.abs(cross) * 2.2;
      if (k < bs) { bs = k; best = it; }
    }
    best?.focus(); best?.scrollIntoView({ block: 'nearest' });
  }

  private head(title: string): HTMLElement {
    return el('header', 'head', button('Voltar', () => this.goBack(), 'back'), el('h1', '', title), el('div', 'cash', el('b', '', fmtNum(this.save.data.money)), el('span', '', 'créditos')));
  }

  private menu(): void {
    const d = this.save.data;
    const next = STAGES[d.stage];
    this.root.append(el('div', 'menu',
      logo(),
      el('p', 'tag', 'Duas rodas, oito pilotos e uma estrada à beira do Atlântico.'),
      el('nav', '', button(next ? `Carreira: ${next.name}` : 'Correr', () => { this.host.sound('ok'); if (next) this.host.startRace(next.mode, d.stage); else this.show('modes'); }, 'primary big'),
        button('Modos de jogo', this.go('modes'), 'big'), button('Garagem', this.go('garage'), 'big'),
        el('div', 'pair', button('Definições', this.go('settings')), button('Controlos', this.go('help'))))),
    el('div', 'foot', el('span', '', `${fmtNum(d.money)} créditos`), el('span', '', d.bestLap ? `Melhor volta ${fmtTime(d.bestLap)}` : 'Atlantic Highway · 3,3 km'),
      !this.save.available && el('span', 'warn', 'Este browser não guarda o progresso')));
  }

  private modes(): void {
    const d = this.save.data;
    const mode = (id: RaceMode, name: string, desc: string, rec: string): HTMLElement => {
      const b = button(name, () => { this.host.sound('ok'); this.host.startRace(id, null); }, `mode m-${id}`);
      b.append(el('p', '', desc), el('small', '', rec));
      return b;
    };
    const diff = this.choice(Object.entries(DIFFICULTY).map(([k, v]) => [k, v.label]), d.settings.difficulty, (v) => this.set('difficulty', v as Difficulty));
    const stages = el('ol', 'stages');
    STAGES.forEach((s, i) => {
      const st = i < d.stage ? 'done' : i === d.stage ? 'next' : 'locked';
      const b = button(s.name, () => { this.host.sound('ok'); this.host.startRace(s.mode, i); }, st);
      b.append(el('p', '', s.goalText), el('small', '', st === 'done' ? 'Concluída' : st === 'locked' ? 'Bloqueada' : `Prémio ${fmtNum(s.reward)}`));
      b.disabled = st === 'locked';
      stages.append(el('li', '', b));
    });
    this.root.append(this.head('Modos de jogo'), el('div', 'panel scroll',
      el('div', 'modes', mode('race', 'Race', `${TUNING.race.laps} voltas contra sete rivais`, d.bestRace ? `Melhor ${fmtTime(d.bestRace)}` : 'Sem tempo registado'),
        mode('timeAttack', 'Time Attack', 'Só tu e o relógio, sem trânsito', d.bestLap ? `Volta ${fmtTime(d.bestLap)}` : 'Sem tempo registado'),
        mode('roadRage', 'Road Rage', 'Combos e takedowns contra o tempo', d.bestRage ? `Recorde ${fmtNum(d.bestRage)}` : 'Sem pontuação')),
      el('div', 'line', el('h2', '', 'Dificuldade'), diff), el('h2', '', 'Carreira'), stages));
  }

  private garage(): void {
    const d = this.save.data;
    const body = el('div', 'gbody');
    const cash = this.head('Garagem');
    const draw = (): void => {
      body.replaceChildren();
      cash.querySelector('.cash b')!.textContent = fmtNum(d.money);
      tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('sel', (i === 0) === (this.tab === 'upgrades')));
      if (this.tab === 'upgrades') {
        for (const u of UPGRADES) {
          const lv = d.upgrades[u.id], c = this.prog.cost(u.id);
          const pips = el('i', 'pips');
          for (let i = 0; i < TUNING.economy.maxLevel; i++) pips.append(el('u', i < lv ? 'on' : ''));
          const b = button(u.name, () => {
            if (this.prog.buy(u.id)) this.host.sound('buy'); else this.host.sound('deny');
            draw();
            body.querySelector<HTMLElement>(`[data-id=${u.id}]`)?.focus();
          }, c === null ? 'up max' : c > d.money ? 'up poor' : 'up');
          b.dataset.id = u.id;
          b.append(el('p', '', u.desc), pips, el('small', '', c === null ? 'Máximo' : fmtNum(c)));
          body.append(b);
        }
      } else {
        const names = { body: 'Carroçaria', rims: 'Jantes', helmet: 'Capacete', trail: 'Rasto de nitro' } as const;
        for (const k of ['body', 'rims', 'helmet', 'trail'] as const) {
          const row = el('div', 'sw');
          for (const col of SWATCHES[k]) {
            const b = button('', () => { d.paint[k] = col; this.save.save(); this.host.sound('ok'); this.host.paintChanged(); draw(); }, d.paint[k] === col ? 'sel' : '');
            b.style.setProperty('--c', hex(col)); b.setAttribute('aria-label', `${names[k]} ${hex(col)}`);
            row.append(b);
          }
          body.append(el('h2', '', names[k]), row);
        }
      }
    };
    const tabs = el('div', 'tabs', button('Melhorias', () => { this.tab = 'upgrades'; draw(); }), button('Cores', () => { this.tab = 'paint'; draw(); }));
    this.root.append(cash, el('div', 'garage', tabs, body), el('p', 'hint', 'Arrasta para rodar, usa a roda ou dois dedos para aproximar'));
    draw();
  }

  private set<K extends keyof Settings>(k: K, v: Settings[K]): void {
    this.save.data.settings[k] = v; this.save.save(); this.host.settingsChanged(this.save.data.settings, k);
  }
  private choice(opts: [string, string][], cur: string, on: (v: string) => void): HTMLElement {
    const box = el('div', 'choice');
    for (const [v, l] of opts) {
      const b = button(l, () => { this.host.sound('ok'); on(v); box.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b)); }, v === cur ? 'sel' : '');
      box.append(b);
    }
    return box;
  }

  private settings(): void {
    const s = this.save.data.settings;
    const row = (label: string, note: string, c: HTMLElement): HTMLElement => el('div', 'line', el('div', '', el('h2', '', label), note ? el('p', '', note) : null), c);
    const onoff = (k: 'cinematics' | 'reducedMotion' | 'autoThrottle'): HTMLElement => this.choice([['1', 'Sim'], ['0', 'Não']], s[k] ? '1' : '0', (v) => this.set(k, v === '1'));
    const range = (k: 'volume'): HTMLElement => {
      const i = el('input'); i.type = 'range'; i.min = '0'; i.max = '1'; i.step = '0.05'; i.value = String(s[k]);
      i.setAttribute('aria-label', 'Volume'); i.addEventListener('input', () => this.set(k, Number(i.value)));
      return i;
    };
    let armed = false;
    const reset = button('Apagar progresso', () => {
      if (!armed) { armed = true; reset.firstElementChild!.textContent = 'Tocar de novo para apagar'; return; }
      this.save.reset(); this.host.paintChanged(); this.host.sound('back'); this.show('menu');
    }, 'danger');
    const inRace = this.back === 'pause';
    this.root.append(this.head('Definições'), el('div', 'panel scroll',
      row('Qualidade gráfica', inRace ? 'Só pode ser alterada fora da corrida' : 'Alterar recarrega o jogo', inRace ? el('b', '', QUALITY[s.quality].label) : this.choice(Object.entries(QUALITY).map(([k, v]) => [k, v.label]), s.quality, (v) => this.set('quality', v as QualityId))),
      row('Volume', '', range('volume')),
      row('Ajuda de direção', 'Alinha a mota com a estrada quando largas a direção', this.choice([['0', 'Sem'], ['0.85', 'Normal'], ['1', 'Forte']], String(s.assist), (v) => this.set('assist', Number(v)))),
      row('Câmaras cinematográficas', 'Takedowns e saltos especiais em câmara lenta', onoff('cinematics')),
      row('Reduzir movimento', 'Menos tremor, inclinação e variação de campo de visão', onoff('reducedMotion')),
      row('Aceleração automática', 'Sempre ativa com controlos táteis', onoff('autoThrottle')),
      row('Controlos táteis', '', this.choice([['auto', 'Auto'], ['on', 'Sim'], ['off', 'Não']], s.touch, (v) => this.set('touch', v as Settings['touch']))),
      inRace ? null : row('Progresso', 'Créditos, melhorias, cores e recordes', reset)));
  }

  private help(): void {
    const t = el('table', '', el('thead', '', el('tr', '', el('th', '', 'Teclado'), el('th', '', 'Ação'), el('th', '', 'Gamepad'))));
    const b = el('tbody');
    for (const r of CONTROLS) b.append(el('tr', '', ...r.map((c) => el('td', '', c))));
    t.append(b);
    this.root.append(this.head('Controlos'), el('div', 'panel scroll', t,
      el('div', 'tips',
        el('div', '', el('h2', '', 'No ar'), el('p', '', 'Q faz a Gaivota, E o Leme Total, Espaço o Mortal Atlântico e F a Rosa dos Ventos. Uma manobra por salto, e tem de acabar antes da aterragem.')),
        el('div', '', el('h2', '', 'Nitro'), el('p', '', 'Quanto mais cheia a barra ao ativar, mais forte o impulso. Cheia dá FURY: 340 km/h.')),
        el('div', '', el('h2', '', 'Combate'), el('p', '', 'O terceiro golpe seguido é um pontapé finalizador. Bloquear mesmo antes do impacto desequilibra quem atacou.')),
        el('div', '', el('h2', '', 'Faixa livre'), el('p', '', 'A faixa logo à esquerda do eixo central nunca tem trânsito. É lá que estão as rampas.')))));
  }

  private pause(): void {
    this.root.append(el('div', 'box', el('h1', '', 'Pausa'), button('Continuar', () => this.host.resume(), 'primary big'), button('Repor na estrada', () => this.host.reset(), 'big'), button('Recomeçar', () => this.host.restart(), 'big'),
      el('div', 'pair', button('Definições', this.go('settings')), button('Controlos', this.go('help'))), button('Sair para o menu', () => this.host.quit(), 'big')));
  }

  results(r: RaceResult, standings: Standing[], pay: Payout, stage: number | null): void {
    this.show('results');
    const st = stage !== null ? STAGES[stage]! : null;
    const title = st ? (pay.stageCleared ? 'Etapa concluída' : 'Etapa por concluir') : r.mode === 'race' ? (r.position === 1 ? 'Vitória' : `${r.position}.º lugar`) : r.mode === 'timeAttack' ? fmtTime(r.bestLap) : `${fmtNum(r.score)} pontos`;
    const left = el('div', 'rl');
    if (r.mode === 'race') {
      const ol = el('ol', 'stand');
      standings.forEach((s) => ol.append(el('li', s.racer.isPlayer ? 'me' : '', el('b', '', `${s.racer.position}`), el('span', '', s.racer.name), el('small', '', `${s.estimated ? '≈ ' : ''}${fmtTime(s.time)}`))));
      left.append(ol);
    } else {
      const f = (l: string, v: string): HTMLElement => el('div', 'fig', el('b', '', v), el('span', '', l));
      left.append(el('div', 'figs', r.mode === 'timeAttack' ? f('melhor volta', fmtTime(r.bestLap)) : f('takedowns', String(r.takedowns)), r.mode === 'timeAttack' ? f('tempo total', fmtTime(r.time)) : f('melhor cadeia', String(r.bestCombo)), f('pontos de estilo', fmtNum(r.score))));
    }
    const pays = el('dl', 'pay');
    for (const l of pay.lines) pays.append(el('dt', '', l.label), el('dd', '', `+${fmtNum(l.value)}`));
    pays.append(el('dt', 'tot', 'Total'), el('dd', 'tot', `${fmtNum(pay.total)}`));
    const canNext = stage !== null && pay.stageCleared && stage + 1 < STAGES.length;
    this.root.append(el('div', 'results', el('h1', pay.stageCleared || r.position === 1 ? 'win' : '', title),
      el('p', 'sub', [st ? `${st.name}: ${st.goalText.toLowerCase()}` : '', pay.records.length ? `${pay.records.length > 1 ? 'Novos recordes' : 'Novo recorde'}: ${pay.records.join(', ')}` : ''].filter(Boolean).join(' · ')),
      el('div', 'cols', left, el('div', 'rr', pays)),
      el('div', 'acts2', canNext ? button('Etapa seguinte', () => this.host.startRace(STAGES[stage + 1]!.mode, stage + 1), 'primary big') : button('Repetir', () => this.host.restart(), 'primary big'),
        button('Garagem', () => { this.host.quit(); this.show('garage'); }, 'big'), button('Menu', () => this.host.quit(), 'big'))));
    this.root.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
  }
}
