# Orca Agent Collaboration - independent coexistence build

- `poc/bot-group-enhanced` tracks upstream main and is synced automatically.
- tag `poc-coexist-v1.4.320` marks the release-tag build used for the standalone Windows PoC.

Official Orca remains at `%LOCALAPPDATA%\Programs\orca` and is restored to pristine 1.4.320. The independent portable app lives at `D:\Users\xjin1\orca\OrcaAgentCollaboration` with a private `profile` directory and a desktop shortcut named `Orca Agent Collaboration`.

Copy a pristine installed Orca directory into a separate folder, keep its executable named `Orca.exe`, overlay `out/renderer` from the tagged fork build into `resources\Orca.asar.unpacked\out\renderer`, and refresh ASAR header sizes/integrity hashes. Never launch from an environment with `ELECTRON_RUN_AS_NODE=1`; use `run-coexist-windows.cmd`.

A profile may be copied locally for continuity but is never committed or uploaded. Only open-source fork assets are distributed.
