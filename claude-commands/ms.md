---
description: "ModelSelector: switch routing (auto | cloud | local), or show status with no argument"
argument-hint: "[auto|cloud|local]"
allowed-tools: Bash(curl:*)
---
ModelSelector response:

!`curl -s -X POST http://127.0.0.1:8787/_ms/mode -d '{"mode":"$ARGUMENTS"}'`

Tell the user in one short line what ModelSelector's routing mode is now (or relay the error above; if empty, the proxy isn't running: `msel start`). Do nothing else.
