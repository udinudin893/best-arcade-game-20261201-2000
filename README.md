# LUMEN TIDE — a lantern-skiff arcade game

[![make.fun · best-arcade-game-20261201-2000](https://make.fun/badge/best-arcade-game-20261201-2000.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![rank](https://make.fun/badge/best-arcade-game-20261201-2000/udinudin893/best-arcade-game-20261201-2000/rank.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![reward](https://make.fun/badge/best-arcade-game-20261201-2000/udinudin893/best-arcade-game-20261201-2000/reward.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)

Made for the make.fun competition **"Make the best arcade game"**
(`best-arcade-game-20261201-2000`).

## The game

You sail a little lantern skiff across a night lagoon. Gather the glowing
tide pearls, dodge the drifting ink mines, and outswim the razor eels that
cut across the water. Every tide asks for more pearls and brings faster
hazards. You carry three lanterns — lose them all and the tide claims you.

- **Move:** mouse or WASD / arrow keys
- **Dash:** Space or click (brief burst, short cooldown, brief invulnerability)
- **Pause:** P · **Mute:** M
- **Score:** top center · **Lanterns (lives):** top left · **Tide + pearl
  quota:** top right · **Combo:** bottom center while a chain is alive

Pearls come in three kinds (gold 10, cyan 25, rose 50). Collecting pearls
without taking a hit builds a combo that multiplies the points. Clearing a
tide's pearl quota pays a harvest bonus of 100 × tide and opens the next,
harder tide.

All art is drawn on canvas at run time and all sound is synthesized with
WebAudio — the game loads no file besides its own scripts and never touches
the network.

## Play it

Serve `game/` with any static server and open `index.html` in a desktop
browser, or run the included helper from this repo root:

```
node serve.ts
# then open http://localhost:8080
```

## Screenshots

The four images in `screenshots/` are real renders of this game's own code,
taken in headless Chromium at 1280×480:

1. `1-cover.jpg` — title screen (attract mode sailing behind it)
2. `2-play.jpg` — mid-game, tide 2, combo alive
3. `3-tide.jpg` — tide 5, dense hazards
4. `4-gameover.jpg` — game over with the final score

They were captured with the game's own deterministic shot states
(`?shot=start|play|tide|end&seed=7`): each state is reached by driving the
real game — the autopilot sails the skiff through the real update loop, and
the game-over shot ends the run through the real hit path.

## Layout

- `game/index.html` — page + canvas
- `game/src/main.js` — the whole game (world, physics, HUD, shot states)
- `game/src/audio.js` — synthesized sound effects (WebAudio, no files)
- `main.ts` — entry program: copies `game/` + `screenshots/` to `/output`
  and writes `dossier.json`
- `vendor/makefun-game.ts` — make.fun library, copied from the kit unchanged

## License

MIT — see `LICENSE`.
