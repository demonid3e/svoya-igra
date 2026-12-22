# Svoya Igra / Своя игра

**EN:** A home version of the TV quiz show *Svoya Igra* (the Russian *Jeopardy!*)
for a New Year party. A tablet works as the shared display with the board,
questions and scores; the host runs the game from their own phone, where the
answers and all controls live; three players join from their phones and use
them as buzzers — the first to press answers. Includes the "cat in the bag",
auction questions and a final round with bets and written answers. Optional
text-to-speech reads questions aloud on the tablet and/or the host's phone
(host Settings).

**RU:** Домашняя версия телеигры «Своя игра» для новогоднего вечера. Планшет —
общий дисплей с табло, вопросами и счетами; ведущий руководит игрой со своего
телефона, где ответы и все кнопки управления; трое игроков заходят со своих
телефонов и используют их как кнопки — кто первый нажал, тот и отвечает.
Есть «кот в мешке», вопросы-аукционы и финал со ставками и письменными ответами.
Опциональная озвучка читает вопросы вслух на планшете и/или телефоне ведущего
(Настройки у ведущего).

Live / Сайт: https://demonid3e.github.io/svoya-igra/

## Screenshots / Скриншоты

| Tablet display: board / Планшет: табло | Tablet display: question / Планшет: вопрос |
| --- | --- |
| ![Display board](screenshots/display-board.png) | ![Display question](screenshots/display-question.png) |

| Host phone / Телефон ведущего | Player buzzer / Кнопка игрока |
| --- | --- |
| ![Host question](screenshots/host-question.png) | ![Player buzzer](screenshots/player-buzzer.png) |

| Home screen / Главный экран | Question editor / Редактор вопросов |
| --- | --- |
| ![Home](screenshots/home.png) | ![Editor](screenshots/editor.png) |

## Roles / Роли

| Role / Роль | Device / Устройство | Sees / Видит |
| --- | --- | --- |
| Host / Ведущий | Host's phone / Телефон ведущего | Everything: answers, controls, scores / Всё: ответы, управление, счета |
| Display / Дисплей | Tablet / Планшет | Board, question, timer, scores, player QR / Табло, вопрос, таймер, счета, QR для игроков |
| Player / Игрок | Player's phone / Телефон игрока | Own buzzer, score, bets / Свою кнопку, счёт, ставки |

Players and the display never receive the answers: the question pack lives
only on the host's phone. / Игроки и дисплей ответы не получают: пакет вопросов
хранится только на телефоне ведущего.

## How to play / Как играть

**EN**

1. Host opens the site on their phone and taps **Host** — a room with a code is created.
2. Tablet opens the site, taps **Display** and enters the room code.
3. Each player scans the QR code on the tablet, enters a name and joins.
4. Host taps **Start game**, picks a theme and price, reads the question aloud
   and taps **Buzzers open**. The first player to press answers; the others are locked out.
5. Host taps **Correct / Wrong** — the score updates automatically. After a wrong
   answer the buzzers reopen for the remaining players.
6. "Cat in the bag": the host assigns the question to a player. Auction: players
   bet from their phones, the highest bet plays. Final: seven themes are removed
   one by one, then bets and written answers come from the phones.

**RU**

1. Ведущий открывает сайт на своём телефоне и нажимает **«Ведущий»** — создаётся комната с кодом.
2. Планшет открывает сайт, нажимает **«Дисплей»** и вводит код комнаты.
3. Каждый игрок сканирует QR с планшета, вводит имя и входит в игру.
4. Ведущий нажимает **«Начать игру»**, выбирает тему и цену, читает вопрос вслух
   и нажимает **«Можно отвечать!»**. Кто нажал первым, тот отвечает; остальные заблокированы.
5. Ведущий нажимает **«Верно» / «Неверно»** — счёт обновляется автоматически.
   После неверного ответа кнопки открываются для оставшихся игроков.
6. «Кот в мешке»: ведущий отдаёт вопрос игроку. Аукцион: игроки ставят с телефонов,
   играет максимальная ставка. Финал: семь тем убираются по очереди, затем ставки
   и письменные ответы — с телефонов.

## Tech / Технологии

- Static PWA hosted on **GitHub Pages** — no build step, plain HTML/CSS/JS.
- **Firebase Realtime Database** for sync between devices; the host is the
  single writer of game state, players send actions (join, buzz, bets, answers).
- **Firebase Anonymous Auth** + database rules: only signed-in clients can
  access game rooms. The Firebase web `apiKey` is a public project identifier,
  not a secret.
- Demo mode (`?demo=1`) syncs between tabs of one browser without Firebase.
- Статичная PWA на **GitHub Pages**, без сборки: чистые HTML/CSS/JS.
- **Firebase Realtime Database** для синхронизации: состояние игры пишет только
  ведущий, игроки отправляют действия (вход, кнопка, ставки, ответы).
- **Firebase Anonymous Auth** и правила базы: доступ к комнатам только у вошедших.
  Веб-`apiKey` Firebase — публичный идентификатор проекта, а не секрет.
- Демо-режим (`?demo=1`) синхронизируется между вкладками одного браузера без Firebase.

## Question packs / Пакеты вопросов

**EN:** A full game is 3 rounds × 6 themes × 5 questions plus 7 final themes.
Prices are automatic: round 1 — 100–500, round 2 — 200–1000, round 3 — 300–1500.
Fewer rounds are allowed. Special questions are marked `"type": "cat"` or
`"type": "auction"`. See `pack-template.json`. Never commit a real pack to this
public repository — players would see the answers. Import it on the host's
phone via **Import question pack (JSON)**; it is stored in that browser only.
A demo pack (1 round + final) is built in.

**RU:** Полная игра — 3 раунда × 6 тем × 5 вопросов + 7 финальных тем. Цены
считаются автоматически: раунд 1 — 100–500, раунд 2 — 200–1000, раунд 3 —
300–1500. Раундов может быть меньше. Специальные вопросы помечаются
`"type": "cat"` или `"type": "auction"`. Формат — см. `pack-template.json`.
Настоящий пакет **не коммитить** в этот публичный репозиторий, иначе игроки
подсмотрят ответы. Импорт — на телефоне ведущего, кнопкой «Импорт пакета
вопросов (JSON)»; файл хранится только в браузере телефона. Встроен демо-пакет:
1 раунд + финал.

## Firebase setup / Настройка Firebase

**EN**

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com).
2. **Build → Realtime Database → Create Database** → `europe-west1` → locked mode.
3. **Rules** tab: paste `database.rules.json`, publish.
4. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
5. **Project settings → Your apps → Web (`</>`)**: register the app and copy the
   config into `firebase-config.js`.

**RU**

1. Создать проект на [console.firebase.google.com](https://console.firebase.google.com).
2. **Build → Realtime Database → Create Database** → `europe-west1` → locked mode.
3. Вкладка **Rules**: вставить `database.rules.json`, опубликовать.
4. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
5. **Project settings → Your apps → Web (`</>`)**: зарегистрировать приложение
   и скопировать конфиг в `firebase-config.js`.

## Versioning / Версии

The version pill sits at the bottom-left. On every change bump together: the
displayed version, the `?v=` cache-bust values and `CACHE_NAME` in `sw.js`.

Плашка версии — внизу слева. При каждом изменении поднимать вместе: отображаемую
версию, `?v=` у css/js и `CACHE_NAME` в `sw.js`.

## Pre-game checklist / Проверка перед игрой

- [ ] Host phone, tablet and player phones open the site, "Firebase: connected" / «Firebase: подключено»
- [ ] Display joined by room code, players joined by QR / Дисплей вошёл по коду, игроки — по QR
- [ ] Buzzer: first press locks others, wrong answer reopens / Кнопка: первый блокирует остальных, неверный ответ открывает снова
- [ ] Cat, auction and final pass on the demo pack / Кот, аукцион и финал проходят на демо-пакете
- [ ] Real pack imported on the host's phone / Настоящий пакет импортирован на телефоне ведущего
- [ ] Devices charged, connection stable / Устройства на зарядке, интернет стабилен
