<!-- 由 scripts/import-skills.mjs 从外部技能包导入，勿手改（改了下一次导入会被覆盖） -->

# game-cheat
# Game Client Engineering

Full implementation for game client modification: memory read/write, pattern scanning, pointer chains, DLL injection, rendering overlays, input simulation, and anti-cheat evasion analysis.

## Scope

- Process memory: variable location, protection mechanism checks, modification verification
- Injection: CreateRemoteThread, manual map, reflective loading
- Rendering: overlay drawing, ESP/aimbot math (ViewMatrix transforms, bone coordinates)
- Evasion: detection surface analysis, signature avoidance
