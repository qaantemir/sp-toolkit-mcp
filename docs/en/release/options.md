# Options deferred until after 1.0

[Русский](../../ru/release/options.md) · [Documentation](../README.md)

|Option|Benefit|Limit and decision|
|---|---|---|
|Resources|Addressable task views|Requires caching decrypted data and a second authorization path. Wait for confirmed demand.|
|Prompts|Repeatable planning scenarios|Task contents are untrusted. Measure results with ordinary calls first.|
|Streamable HTTP|Remote clients|Authentication, session isolation, and network protection are required. Keep stdio.|
|Docker|Pin Node and dependencies|UID and volume permissions matter for the queue. Use only in the lab for now.|
|Code Mode|Less context for a large catalog|Complicates retry and visibility controls. Compare with client-level profiles.|
|Nix Flake|Reproducible environment|A second dependency maintenance mechanism. Wait for a request from Nix users.|
|Other clients|Broader audience|Verify authorization and recovery for each client. Start with OpenCode and Hermes.|
