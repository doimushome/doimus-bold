# doimus-bold

Doimus native plugin for Bold Smart Locks. A Bold Connect hub is required.

## Setup

1. Install via hub: `POST /api/v1/plugins/install` with `"package": "doimushome/doimus-bold", "source": "github", "native": true`
2. Requires a Bold Connect hub and a Bold account.
3. Requires the Doimus Bold OAuth client (`client_id` in `package.json`). When the issued client has a secret, set `BOLD_CLIENT_SECRET` on the hub.

## Config

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `showControllerAsLock` | boolean | `false` | Show Bold Connect hub as lock instead of switch |

## Devices

| Device | Capabilities |
|---|---|
| Lock | `locked` (true=locked), `active` (true while activated) |
| Bold Connect hub | `on` (true when activated) |

## License

MIT — see [LICENSE.md](./LICENSE.md).
Based on [homebridge-bold](https://github.com/StefanNienhuis/homebridge-bold) by Stefan Nienhuis (MIT).