# claude-mods

Two mods for Claude Code, made for the desktop app and the terminal.

| Mod | What it does |
| --- | --- |
| [black-lab](mods/black-lab) | A computer-lab theme: soft lilac by day, near-black by night, with an animated lab backdrop. |
| [lab-monitor](mods/lab-monitor) | A dashboard pane: Claude's 5-hour and weekly usage, context, Mac CPU, memory, network, top processes, battery, and a pixel character who works at a desk while Claude works and leans back to rest when it's idle. |

## Install

At the prompt of a terminal session:

```
/plugin install black-lab --marketplace prestige-kim/claude-mods
/plugin install lab-monitor --marketplace prestige-kim/claude-mods
```

Answer `y` to add the marketplace, then pick a scope (user scope installs it for every session).

From a shell:

```bash
claude plugin install lab-monitor --marketplace prestige-kim/claude-mods
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `prestige-kim/claude-mods`, then **Add plugin**.

## Notes

- lab-monitor reads CPU, memory, network, battery and thermal state with macOS tools (`iostat`, `vm_stat`, `netstat`, `ps`, `pmset`). On other systems those parts stay empty; usage, context and the desk scene still work.
- Neither mod spends tokens: usage comes from the rate-limit figures each response already carries.

## License

MIT. See [LICENSE](LICENSE).
