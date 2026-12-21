# companion-module-eyevinn-open-replay

Bitfocus Companion module for [Open Replay](https://github.com/Eyevinn/open-replay), Eyevinn's live replay and slow-motion tool.

First version. From a Stream Deck or any Companion surface you can pick a running replay, choose the **PGM** or **PRV** screen, cut cameras to it and play the last seconds as a replay.

## Requirements

| Requirement | Version |
|---|---|
| Bitfocus Companion | 3.x or later |
| Open Replay | `main` (the replay sets, `GET /api/v1/playback/running` and the Strom proxy at `/api/v1/strom`) |
| Node.js (to build) | 22 or later |

## Use

1. Add the **Open Replay** connection and enter the Open Replay URL (for example `http://localhost:3000`, or the address of your Open Replay on Liivo Cloud).
   - An Open Replay hosted on Liivo Cloud is closed to anyone without a token: enter a **Liivo access token** (a personal access token from your account). The module exchanges it for a short-lived service token and renews it itself. Without one, a hosted Open Replay answers with a redirect to a sign-in page and the connection shows an error.
   - Enter the API key only if the service has `API_KEY` set (it is sent as `X-API-Key`).
2. Import `config/open-replay-default.companionconfig` with *Import / Export*, after naming the connection `OpenReplay`. Or place the presets yourself from the connection's preset list.

### Page 1: Replays

One button per replay that runs on Strom now (up to 31), by name, and a **REFRESH** button. Pressing a replay selects it and goes to page 2. The list refreshes every 5 seconds.

### Page 2: Replay

```
[REPLAYS ←] [  PGM  ] [  PRV  ] [ replay name ] [      ] [       ] [       ] [       ]
[  CAM 1  ] [ CAM 2  ] [ CAM 3 ] [  CAM 4  ] [ CAM 5 ] [ CAM 6 ] [ CAM 7 ] [ CAM 8 ]
[ REPLAY 5s ] [REPLAY 10s] [REPLAY 15s] [REPLAY 30s] [    ] [ PAUSE ] [ PLAY ] [ LIVE ]
[  CAM 9  ] [ CAM 10 ] [ CAM 11 ] [ CAM 12 ] [ CAM 13 ] [ CAM 14 ] [      ] [      ]
```

- **PGM / PRV** choose the screen every other button acts on. PGM lights red, PRV green, the same colours as the Studio.
- **CAM 1 to 14** cut that camera to the selected screen: PGM's program bus, or PRV's preview bus. The camera that is on that bus lights in the screen's colour. Names come from the replay.
- **REPLAY 5 / 10 / 15 / 30 s** play from that many seconds before the live edge at 50 % speed, on the selected screen.
- **PAUSE**, **PLAY** (100 %) and **LIVE** (the replay's own live margin).

## Actions, feedbacks and variables

| Actions | |
|---|---|
| `select_replay_slot`, `refresh_replays`, `back_to_replays` | the landing page |
| `select_screen` | PGM or PRV: what the buttons act on |
| `cut_camera` | camera N to a screen (the selected one, or PGM, or PRV) |
| `replay_last` | the last N seconds at 100, 50 or 25 % |
| `go_live`, `pause`, `play` | the screen's replay player |

| Feedbacks | |
|---|---|
| `replay_slot` | the name of the running replay in a slot; the selected one is highlighted |
| `screen_selected` | the PGM or PRV button, lit when selected |
| `camera_label`, `camera_on_bus` | a camera's name, and whether it is on a screen |
| `selected_replay` | the selected replay's name |

Variables: `replay_count`, `replay_1_name` to `replay_31_name`, `selected_replay_name`, `selected_screen`, `cam_1_name` to `cam_14_name`.

## How it talks to Open Replay

Over HTTP, by polling (no WebSocket yet): the replay list every 5 seconds, the selected replay's two screens every 1.5 seconds. A camera cut is `PUT /api/v1/groups/<screen>/playback/program`; replay, live, pause and play are Strom replay commands sent through Open Replay's Strom proxy (`POST /api/v1/strom/api/replay/<flow>/<group>/command`), the same ones the Studio sends. The PGM screen's id is the replay's id, the PRV screen's is `<id>-prv`.

## Not in this version

Saving a clip from the live edge, playing clips and playlists, Take (swap PGM and PRV), starting and stopping a replay, the Studio's live margin and speed fader, and live feedback over WebSocket.

## Develop

```bash
npm install
npm run check        # typecheck, tests, build
npm run build:config # rebuilds config/open-replay-default.companionconfig
```

Load the built module in Companion's developer mode, pointing at this folder.

## Licence

Apache-2.0, see `LICENSE`.

## Live updates (WebSockets)

Which replays run is read by polling (every 5 s). Inside a selected replay the module opens WebSockets through Open Replay's Strom proxy:

- **Strom's event WebSocket** (`/api/ws`) reports a cut of the strip switcher (a write of `active_input` on its `selector` element for PGM, `selector_prv` for PRV; Strom names the element it wrote, not the block's `program`), so the camera buttons change at once. The module reads the screens over HTTP once, 0.3 s after an event, to confirm it, and logs a warning if Strom's event and Open Replay disagree. While this socket is up the HTTP status is only read every 10 s.
- **Strom's replay WebSocket** of each screen's group reports live, speed and how far behind live: the variables `mode`, `mode_pgm`, `mode_prv`, `behind_live`, and the feedback "Screen is live, playing or paused" (LIVE, PAUSE and PLAY light up).

If a socket is down the module falls back to polling the status every 1.5 s (the variable `updates` says `push` or `poll`). Set the connection's log level to debug to see every event.
