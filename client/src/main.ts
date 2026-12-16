import './style.css';
import { Game } from './game/Game';

const loading = document.getElementById('loading')!;
const loadingText = document.getElementById('loading-text')!;

try {
  const root = document.getElementById('game-root')!;
  const game = new Game(root);
  game.start();
  loading.classList.add('hidden');
} catch (err) {
  // Show the error on screen so it is easy to see on a phone too.
  console.error(err);
  loadingText.textContent =
    'Something went wrong: ' + (err instanceof Error ? err.message : String(err));
}
