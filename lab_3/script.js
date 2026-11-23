// Один этап слияния. Повторные этапы выполняются в move().
function planMove(grid, direction) {
  const next = Array(16).fill(0);
  const movements = [];
  const merged = [];
  let points = 0;

  for (let line = 0; line < 4; line++) {
    const indices = Array.from({ length: 4 }, (_, i) => {
      if (direction === 'left') return line * 4 + i;
      if (direction === 'right') return line * 4 + 3 - i;
      if (direction === 'up') return i * 4 + line;
      return (3 - i) * 4 + line;
    });

    const filled = indices.filter(index => grid[index]);
    let position = 0;

    for (let i = 0; i < filled.length; i++) {
      const from = filled[i];
      const to = indices[position++];

      next[to] = grid[from];
      movements.push({ from, to });

      if (i + 1 < filled.length && grid[from] === grid[filled[i + 1]]) {
        movements.push({ from: filled[++i], to });
        next[to] *= 2;
        points += next[to];
        merged.push(to);
      }
    }
  }

  return { next, movements, merged, points };
}

const tilesElement = document.querySelector('#tiles');
const scoreElement = document.querySelector('#score');
const undoButton = document.querySelector('#undo');
const restartButton = document.querySelector('#restart');
const leadersButton = document.querySelector('#leaders');
const controls = document.querySelector('#controls');
const endPanel = document.querySelector('#end');
const endMessage = document.querySelector('#end-message');
const resultForm = document.querySelector('#result-form');
const nameInput = document.querySelector('#name');
const leadersDialog = document.querySelector('#leaders-dialog');
const recordsBody = document.querySelector('#records');

const GAME_KEY = 'lab2048-game';
const RECORDS_KEY = 'lab2048-records';

let board = Array(16).fill(0);
let score = 0;
let previous = null;
let saved = false;
let busy = false;

// Фон поля тоже создаётся через JavaScript.
for (let i = 0; i < 16; i++) {
  document.querySelector('#cells').append(document.createElement('div'));
}

function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

let records = readStorage(RECORDS_KEY, []);

function saveGame() {
  localStorage.setItem(
    GAME_KEY,
    JSON.stringify({ board, score, previous, saved })
  );
}

function addTiles(count) {
  const empty = board
    .map((value, index) => value ? -1 : index)
    .filter(index => index !== -1);

  while (count-- > 0 && empty.length) {
    const position = Math.floor(Math.random() * empty.length);
    const index = empty.splice(position, 1)[0];

    board[index] = Math.random() < 0.5 ? 2 : 4;
  }
}

function isOver() {
  return board.every((value, index) =>
    value &&
    (index % 4 === 3 || value !== board[index + 1]) &&
    (index >= 12 || value !== board[index + 4])
  );
}

function transform(index) {
  return `translate(${index % 4 * 100}%, ${Math.floor(index / 4) * 100}%)`;
}

function render(merged = []) {
  tilesElement.replaceChildren();

  board.forEach((value, index) => {
    if (!value) return;

    const tile = document.createElement('div');
    const number = document.createElement('span');
    const level = Math.log2(value);

    tile.className = 'tile';
    tile.dataset.index = index;
    tile.style.transform = transform(index);

    number.textContent = value;
    number.className = merged.includes(index) ? 'merge' : '';

    // Для каждого значения — свой оттенок красно-жёлтой гаммы.
    number.style.background =
      `hsl(${48 / level}, 95%, ${44 + 40 / level}%)`;

    number.style.color = level < 4 ? '#502000' : '#fff';
    number.style.fontSize =
      `${value < 1024 ? 1.8 : value < 16384 ? 1.35 : 1}em`;

    tile.append(number);
    tilesElement.append(tile);
  });

  scoreElement.textContent = score;

  const over = isOver();

  endPanel.hidden = !over || busy;
  endMessage.textContent =
    saved ? 'ваш рекорд сохранен' : 'Игра окончена';

  resultForm.hidden = saved;
  controls.hidden = over || leadersDialog.open;

  undoButton.disabled = busy || over || !previous;
  restartButton.disabled = busy;
  leadersButton.disabled = busy;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function move(direction) {
  if (busy || isOver() || leadersDialog.open) return;

  let plan = planMove(board, direction);

  // Если поле не изменилось, новые плитки не добавляются.
  if (plan.next.every((value, index) => value === board[index])) return;

  previous = { board: [...board], score };
  busy = true;
  render();

  while (true) {
    // Фиксируем исходные позиции перед CSS-переходом.
    void tilesElement.offsetWidth;

    for (const { from, to } of plan.movements) {
      const tile = tilesElement.querySelector(`[data-index="${from}"]`);
      tile.style.transform = transform(to);
    }

    await wait(160);

    board = plan.next;
    score += plan.points;
    render(plan.merged);

    if (!plan.merged.length) break;

    await wait(130);
    plan = planMove(board, direction);

    if (plan.next.every((value, index) => value === board[index])) break;
  }

  addTiles(1 + Math.floor(Math.random() * 2));
  busy = false;
  saveGame();
  render();
}

function restart() {
  if (busy) return;

  board = Array(16).fill(0);
  score = 0;
  previous = null;
  saved = false;

  resultForm.reset();
  addTiles(1 + Math.floor(Math.random() * 3));
  saveGame();
  render();
}

undoButton.addEventListener('click', () => {
  if (busy || isOver() || !previous) return;

  board = [...previous.board];
  score = previous.score;
  previous = null;

  saveGame();
  render();
});

restartButton.addEventListener('click', restart);
document.querySelector('#end-restart').addEventListener('click', restart);

const directions = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right'
};

document.addEventListener('keydown', event => {
  if (!directions[event.key] || leadersDialog.open || isOver()) return;

  event.preventDefault();
  move(directions[event.key]);
});

controls.addEventListener('click', event => {
  const direction = event.target.dataset.direction;
  if (direction) move(direction);
});

resultForm.addEventListener('submit', event => {
  event.preventDefault();

  const name = nameInput.value.trim();
  if (!name || saved || !isOver()) return;

  records.push({
    name,
    score,
    date: new Date().toISOString()
  });

  records.sort((a, b) => b.score - a.score);
  records = records.slice(0, 10);

  localStorage.setItem(RECORDS_KEY, JSON.stringify(records));

  saved = true;
  saveGame();
  render();
});

leadersButton.addEventListener('click', () => {
  recordsBody.replaceChildren();

  for (const record of records) {
    const row = document.createElement('tr');

    const values = [
      record.name,
      record.score,
      new Date(record.date).toLocaleDateString('ru-RU')
    ];

    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }

    recordsBody.append(row);
  }

  document.querySelector('#empty-records').hidden = records.length > 0;

  leadersDialog.showModal();
  controls.hidden = true;
});

document.querySelector('#close-leaders').addEventListener('click', () => {
  leadersDialog.close();
});

leadersDialog.addEventListener('close', () => {
  controls.hidden = isOver();
});

const game = readStorage(GAME_KEY, null);

if (game) {
  ({ board, score, previous, saved } = game);
  render();
} else {
  restart();
}