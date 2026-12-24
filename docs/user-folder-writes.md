# Writes to user home folders

The user home folders (`~/.claude`, `~/.codex` and `~/.claude.json`) hold agent and project health data. A write to them is wanted when it keeps that health, and it must be informed and reversible.

## Informed write

Before the write, the agent records:

1. the file and the key (or top-level setting) it changes;
2. the old value and the new value;
3. the reason the change is needed.

Then the agent:

4. backs up the file first, to a copy in the agent's own scratch folder, so the original can be restored;
5. makes the change;
6. reads the value back and compares it with the new value. A write that is not read back is not finished.

## Never

- Chat logs and session transcripts are never deleted or overwritten. Copying one is allowed.
- A recursive delete under the user home folder is refused. No tool or agent performs one, for any form of the path.

---

Source: operator direction of 2026-12-23 (layer map), and the informed-write steps and production rule in the machine office's CLAUDE.md, section on the user home folder (operator, 2026-12-02).
