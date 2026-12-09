# Lab Monitor

A dashboard pane for Claude Code that opens on its own at the start of every session, on the right.

- **Claude usage**: the 5-hour and weekly limits as a percentage, a meter, time to reset, a marker for how much of the window has passed, and a pace hint. Read from the rate-limit figures each response already carries, so it spends no tokens; the newest reading from any session is shared with all of them.
- **Context**: how full the current context window is.
- **Mac CPU and memory**: totals, a two-minute history, and memory split into app, wired and compressed, with pressure and swap.
- **Network, top processes, battery and thermal state.**
- **Desk**: a small pixel character who types at a computer while Claude works (code scrolling on the screen), waits with a "?" when Claude needs you, and tips the chair back to doze when Claude is idle. On desktop it is a CSS animation; in the terminal it is half-block pixel art.

System figures come from macOS's `iostat`, `vm_stat`, `netstat`, `ps` and `pmset`, sampled only while the pane is open. Minimize the pane to keep a small widget beside the chat; once closed, a **▦ Lab Monitor** button above the prompt reopens it on desktop, and `/lab-monitor` reopens it in the terminal.

The system figures need macOS; on other systems they stay empty.
