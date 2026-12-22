# companion-module-eyevinn-open-replay

Bitfocus Companion module for [Open Replay](https://github.com/Eyevinn/open-replay), Eyevinn's live replay and slow-motion tool.

First version. From a Stream Deck or any Companion surface you can pick a running replay, choose the **PGM** or **PRV** screen, cut cameras to it and play the last seconds as a replay.

## Requirements

| Requirement | Version |
|---|---|
| Bitfocus Companion | 3.x or later |
| Open Replay | `main` (with the replay set socket `/api/v1/replay-sets/:id/ws` and `POST /api/v1/groups/:id/playback/command`; releases up to v0.1.1 do not have them) |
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
[REPLAYS] [ PRV ] [ PGM ] [ TAKE ] [ SPEED ] [ CAMERAS ] [ CLIPS ] [ PLAY LISTS ]
[ CAM 1 ] [ CAM 2 ] [ CAM 3 ] [ CAM 4 ] [ CAM 5 ] [ CAM 6 ] [ CAM 7 ] [ CAM 8 ]
[ -10s ] [ -1s ] [ PLAY/PAUSE ] [ +1s ] [ +10s ] [ LIVE ] [      ] [ CAMS 9-14 ]
[ LENGTH ] [ REPLAY ] [ CLIP ] [ MARK IN ] [ MARK OUT ] [ MARK ] [ ← MARK ] [ MARK → ]
```

**LIVE**, or a camera key, on a screen that shows a clip ends the clip or playlist, puts the camera back and goes live.

**TAKE** swaps PGM and PRV.

**CAMS 9-14** shows only for a replay with more than eight cameras and turns the camera keys.

- **PGM / PRV** choose the screen every other button acts on. PGM lights red, PRV green, the same colours as the Studio.
- **CAM 1 to 14** cut that camera to the selected screen: PGM's program bus, or PRV's preview bus. The camera that is on that bus lights in the screen's colour. Names come from the replay.
- **LENGTH** steps through 5, 10, 15 and 30 s (it starts at 10). **REPLAY** plays that many seconds back from the live edge at the **SPEED** key's speed, on the selected screen; **CLIP** saves them as a clip.
- **PLAY/PAUSE** (plays at the SPEED value) and **LIVE** (the replay's own live margin).

### Pages 3 and 4: Clips and Playlists

The top row of pages 2 to 4 has **CAMERAS**, **CLIPS** and **PLAY LISTS**. What is cued or played goes to the selected screen.

- **MARK IN** and then **MARK OUT** save a clip of the camera on the screen, from the times on screen. **CLIP** saves the last seconds (**LENGTH**). **MARK** sets a mark.
- **Clips page:** a row of tags and 14 clips, newest first. A tag shows only its clips; press it again for all. Pressing a clip shows that clip
  instead: **← CLIP** (back), **CUE**, **PLAY/PAUSE**, **SPEED**, a key per audio track (on or off for this clip), a key per playlist that adds the clip, **NEW LIST**, and a key
  per tag that sets or removes it, and **DELETE** (hold for a second) at the bottom right. **CLIP END** at the top sets
  what a clip the panel cues does at its end: freeze, loop or live. New tags are made in the Studio. Opening a clip sets **SPEED** to the clip's saved speed, and changing it there saves it on the clip; leaving puts **SPEED** back. **SPEED** steps the speed clips play at.
- **Play lists page:** the playlists, with **NEW LIST** and two arrows at the bottom right. Pressing one opens it: **← LIST** (back), **CUE**, **PLAY LIST**
  (from the selected entry), **PAUSE**, **NEXT**, **STOP**, **AUTO**, then its entries, and **REMOVE** (hold for a second) at the
  bottom right. **AT END** at the top shows inside a playlist only, and sets what it does at its end. **CLIPS** and **PLAY LISTS** at the top always go back to the list.

Renaming and reordering are in the Studio. A waiting In point is the panel's own; the Studio does not see it.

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

The replay list is polled every 5 seconds. Inside a replay the module uses Open Replay's socket for that replay set (below) and HTTP when the socket is down. It never talks to Strom. The PGM screen's id is the replay's id, the PRV screen's is `<id>-prv`.

## Not in this version

starting and stopping a replay, and the Studio's live margin and speed fader.

## Develop

```bash
npm install
npm run check        # typecheck, tests, build
npm run build:config # rebuilds config/open-replay-default.companionconfig
```

Load the built module in Companion's developer mode, pointing at this folder.

## Licence

Apache-2.0, see `LICENSE`.

## Live updates (WebSocket)

Which replays run is read by polling (every 5 s). Selecting a replay opens `GET /api/v1/replay-sets/:id/ws` on Open Replay:

- **State in:** the camera on PGM and PRV, the active screen, and each screen's mode (live, playing or paused) and time behind live. The camera buttons, the PGM / PRV buttons, the variables `mode`, `mode_pgm`, `mode_prv`, `behind_live` and the feedback "Screen is live, playing or paused" follow it.
- **Commands out:** camera cut, the active screen, replay, live, pause and play. The active screen is shared, so PGM / PRV on the panel moves the Studio too, and the other way round.

While the socket is down the module polls the status every 1.5 s and sends the same commands over HTTP, without mode or shared active screen (the variable `updates` says `push` or `poll`). A command that was in flight when the socket dropped is not sent again. Camera names are still read over HTTP.
