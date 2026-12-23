# Demo

A page that shows Verdigris by running it, and a 16-second film made from the same programs. The compiler works inside the page, so every program can be edited there while it runs.

| Program | What it shows |
|---|---|
| `vg/threads.vg` | Wires made of linked rows. A cut deletes rows, and `commit` empties every link that pointed at them. |
| `vg/futures.vg` | A swallow that flies every future inside `attempt`, and takes each one back before it picks its move. |
| `vg/duel.vg` | A game for two over a bad line. Each side guesses ahead, draws the guess and takes it back. |
| `vg/plant.vg` | A small drawing program. The page breaks copies of it at random and shows what becomes of them. |
| `vg/box.vg` | A music box. Its holes, rods and ringing overtones are rows, and one line of code changes the tune while it plays. |

It is made for Verdigris 0.3 and has only been run with that version.

## The page

```
node demo/build.mjs
```

writes `demo/dist/index.html`, one file with the compiler, the programs and the fonts in it. It opens straight from disk. With `box-worklet.js` beside it on a server, the sound runs on the audio thread; otherwise the page makes the sound itself.

To work on the page there is nothing to build. Serve the repository and open http://127.0.0.1:8123/demo/

```
python3 -m http.server 8123
```

The button "Play another person" shows only where the page runs as a Claude artifact that declares the `room` capability. Everything else works anywhere.

## The film

`film/film.js` draws any frame of any shot from the real programs, and `film/score.js` lets the music box play the tune. This needs the server from above, Playwright with Chromium, and ffmpeg:

```
cd demo/film
for shot in wires futures duel garden box compiler end; do node shoot.mjs $shot shots/$shot.mkv; done
node score.mjs score.wav
sh cut.sh shots score.wav verdigris.mp4
sh small.sh verdigris.mp4 verdigris-small.mp4
```

Without a graphics card the filming takes about 20 minutes.

## Fonts

Atkinson Hyperlegible Next and Commit Mono, as Fontsource 5.3.1 packs them, both under the SIL Open Font License 1.1: see `fonts/OFL.txt`.
