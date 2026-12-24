@echo off
setlocal
rem Launch a portable Orca Agent Collaboration build with its own profile.
rem Clear ELECTRON_RUN_AS_NODE when starting from an editor/agent terminal that sets it.
set "ELECTRON_RUN_AS_NODE="
start "" "%~dp0Orca.exe" --user-data-dir="%~dp0profile" --orca-background-open