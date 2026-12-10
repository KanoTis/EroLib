# live-record (Go / pion)

Browserless Otobanana live recorder using [pion/webrtc](https://github.com/pion/webrtc).

Implements the 2026-12 Cloudflare Realtime SFU listener flow:

`GET /api/livestreams/{streamId}` (roomId) → `POST /api/rtc/rooms/{roomId}/sessions`
→ `GET .../tracks` → `POST .../sessions/{sid}/tracks` (remote mic, returns offer)
→ answer → `PUT .../renegotiate` → Opus RTP → Ogg file.

Auth is the browser Cookie header (`access_token`, `refresh_token`, `device_id`),
not the removed old-site access token.

## Build

```bash
cd apps/live-record
go build -o live-record .
# Windows:
go build -o live-record.exe .
```

## Smoke

```bash
# Cookie header from otobanana.com (adult account)
./live-record -cookie "$OTOBANANA_COOKIE" -pick-live -max-sec 25 -out /tmp/smoke.ogg

./live-record -cookie "$OTOBANANA_COOKIE" \
  -stream-id "<livestream uuid>" -max-sec 60 -out ./audio.ogg
```

## Server integration

Node `live-recorder` **requires** this binary (native-only; no browser fallback):

| Env | Meaning |
|-----|---------|
| `LIVE_RECORDER_BIN` | Optional explicit path. Docker default: `/usr/local/bin/live-record` |

If unset, the server searches `/usr/local/bin/live-record`, monorepo
`apps/live-record/live-record(.exe)`, and `live-record` on `PATH`.

Missing binary → live record job `failed` with a build / `LIVE_RECORDER_BIN` hint.

## Network requirement

Media uses WebRTC/ICE: the host must reach the Cloudflare Realtime SFU
(`141.101.90.0:1473/udp`) or a TURN relay from `iceServers`. If the log shows
`ice=checking` then `ice=failed`, UDP/ICE is blocked on that host and the
native recorder cannot receive audio; browser capture is the only verified
fallback on such networks.
