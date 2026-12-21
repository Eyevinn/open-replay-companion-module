# Open Replay

Control [Open Replay](https://github.com/Eyevinn/open-replay) live replays from Companion.

## Connection

- **Open Replay URL**: the address of the Open Replay service.
- **API key**: only when the service has `API_KEY` set.

## Layout

Import `open-replay-default.companionconfig` for the two-page layout, or place the presets yourself.

**Page 1** lists the replays that run now. Press one to select it and go to page 2.

**Page 2** has PGM and PRV at the top. They choose the screen the other buttons act on. Then the cameras (cut to the selected screen), replay buttons for the last 5, 10, 15 and 30 seconds at 50 % speed, and Pause, Play and Live.

## Actions

Select replay, choose screen, cut camera, replay the last seconds, go live, pause, play, refresh.

## Feedbacks

Running replay name per slot, selected screen (PGM red, PRV green), camera name, camera on a screen.

## Variables

`replay_count`, `replay_N_name`, `selected_replay_name`, `selected_screen`, `cam_N_name`.
