import './ui/style.css';
import { Game } from './core/Game';
import { ROSTER } from './characters/roster';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const ui = document.getElementById('ui-root');

function fatal(msg: string): void {
  const box = document.createElement('div');
  box.className = 'fatal';
  box.textContent = msg;
  document.body.append(box);
}

if (!canvas || !ui) {
  fatal('Page markup is missing the game canvas.');
} else {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) {
    fatal('Turbo Maniacs needs WebGL 2. Please use an up-to-date Chrome, Edge, Firefox or Safari.');
  } else {
    const game = new Game(canvas, ui);
    (window as unknown as { __tm: unknown }).__tm = { game, roster: ROSTER };
    game.boot().catch((err: unknown) => {
      console.error(err);
      fatal(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
}
