# Relva

**Code that can change its mind.** [Relva](https://github.com/ReverbDesigns/Relva) is a programming language with undo built in. This package brings the whole compiler and the `relva` command to people who install things with `pip`.

You need [Node](https://nodejs.org) 20 or newer, because the compiler runs in it. With `gcc`, on Linux, Windows or a Mac, programs become fast native ones. Without it, they run as WebAssembly.

```sh
pip install relva
relva run game.rv
```

From Python, `relva.run` starts the same command and takes the options of `subprocess.run`:

```python
import relva

done = relva.run("run", "game.rv", capture_output=True, text=True)
print(done.stdout)
```

[The guide](https://github.com/ReverbDesigns/Relva/blob/main/docs/guide.md) has the whole language on one page, and [the playground](https://reverbdesigns.github.io/Relva/) runs it in your browser. This is an early version, so please don't build anything important on it yet.
