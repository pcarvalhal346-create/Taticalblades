import './ui/styles.css';
import { Game } from './game/Game';

const host = document.getElementById('app')!;
const boot = document.getElementById('boot')!;

// Deixa o ecrã de arranque pintar antes de gerar a pista.
requestAnimationFrame(() => setTimeout(() => {
  try {
    const game = new Game(host);
    game.start();
    boot.remove();
    (window as unknown as { __rf: Game }).__rf = game;
  } catch (err) {
    console.error(err);
    boot.textContent = 'Não foi possível iniciar o WebGL neste browser. Ativa a aceleração gráfica ou experimenta outro browser.';
  }
}, 30));
