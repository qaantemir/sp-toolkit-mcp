# SP Toolkit MCP 1.0.1

[Русский](../../ru/release/notes-1.0.1.md) · [Documentation](../README.md)

Journal replay no longer stops with `DELTA` on supported remote `sync` settings
updates. Device-local settings such as the sync provider are preserved.
Unknown fields still stop replay. The source checkout includes a read-only
diagnostic script to locate rejected updates without printing their contents.

Change the package pin to `sp-toolkit-mcp@1.0.1` and restart your MCP client.
