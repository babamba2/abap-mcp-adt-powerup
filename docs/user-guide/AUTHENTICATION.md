# Authentication & Destinations

For on-premise systems, use basic authentication through [`.env`](#env-authentication) or [HTTP headers](#httpsse-headers).

> **Cloud systems are not supported.** SAP BTP ABAP Environment and S/4HANA Cloud Public Edition are excluded from the supported scope. The service-key options described below (destinations, `--mcp`, `--auth-broker`) still exist in the code but are not supported.

## Destinations (service keys, not supported)

A **destination** is simply the **filename** of a service key stored in the service-keys directory.

- Put service keys here:
  - Linux/macOS: `~/.config/mcp-abap-adt/service-keys`
  - Windows: `%USERPROFILE%\Documents\mcp-abap-adt\service-keys`
- The filename (without extension) becomes the destination name.

Example:

```
~/.config/mcp-abap-adt/service-keys/TRIAL.json
```

Use it like this:

```bash
mcp-abap-adt --transport=stdio --mcp=TRIAL
```

The server will load the matching service key and manage tokens automatically.
When `--mcp=<destination>` is specified, automatic fallback loading of local `./.env` is skipped.

## .env Authentication

You can also provide credentials via `.env`:

- In the current directory: `.env`
- By destination: `--env <destination>` (resolved to sessions `<destination>.env`)
- Or explicitly: `--env-path /path/to/.env`

**Note:** `SAP_SYSTEM_TYPE` defaults to `onprem`. Versions up to 4.19.0 fall back to `cloud`, which is not supported and hides on-premise-only tools (e.g., Programs); add `SAP_SYSTEM_TYPE=onprem` to your `.env` file there.

**.env comments rule:** only full-line comments are supported (lines that start with `#`).  
Inline comments are not parsed, so keep comments on separate lines.

### Generate .env from Service Key (not supported)

```bash
npm install -g @mcp-abap-adt/connection
mcp-auth auth -k path/to/service-key.json
```

This writes JWT details to `.env`.

If browser-based OAuth callback port is occupied, override it:

```bash
mcp-abap-adt --transport=http --mcp=TRIAL --browser-auth-port=5100
```

## HTTP/SSE Headers

For HTTP/SSE transports, you can supply auth per request using headers:

- JWT: `x-sap-url`, `x-sap-client`, `x-sap-auth-type=jwt`, `x-sap-jwt-token`
- Basic: `x-sap-url`, `x-sap-client`, `x-sap-login`, `x-sap-password`

Header-based auth is useful for proxy setups or dynamic routing.

## Related Docs

- Client setup: `docs/user-guide/CLIENT_CONFIGURATION.md`
- Service key example: `docs/installation/examples/SERVICE_KEY_SETUP.md`
- Server CLI options: `docs/user-guide/CLI_OPTIONS.md`
