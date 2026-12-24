# Relva for VS Code

[Relva](https://reverbdesigns.github.io/Relva/) is a programming language with undo built in. This extension colours `.rv` files and shows every mistake while you type, with a hint for how to fix it. The compiler is part of the extension, so there is nothing else to install.

```
table Team { name: text }
table Player { name: text, team: Team? }

for p in Player where let t = p.team { print("{p.name} plays for {t.name}") }
```

Files that use other files work too: what you have not saved yet already counts, and a mistake shows in the file it is in.

To run a program, install Relva with `npm install --save-dev relva`, and then use the terminal: `npx relva run game.rv`.

## Other editors

`relva lsp` starts the same language server for any editor that can talk to one. In Neovim 0.11, for example:

```lua
vim.filetype.add({ extension = { rv = 'relva' } })
vim.lsp.config('relva', { cmd = { 'npx', 'relva', 'lsp' }, filetypes = { 'relva' } })
vim.lsp.enable('relva')
```
