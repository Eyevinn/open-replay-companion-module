import type { CompanionButtonPresetDefinition, CompanionButtonStyleProps, CompanionPresetDefinitions } from '@companion-module/base'
import { C } from './colors.js'
import { LISTS_KEYS, CLIPS_KEYS, CLIP_SLOTS, ENTRY_SLOTS, PLAYLIST_SLOTS } from './library.js'
import { CAMERA_KEYS, CAMERA_SLOTS, REPLAY_SLOTS } from './model.js'

const base = (text: string, bgcolor: number, size: CompanionButtonStyleProps['size'] = '14'): CompanionButtonStyleProps => ({ text, size, color: C.white, bgcolor, alignment: 'center:center', show_topbar: false })

function button(category: string, name: string, style: CompanionButtonPresetDefinition['style'], down: Array<{ actionId: string; options: Record<string, string | number | boolean> }>, feedbacks: CompanionButtonPresetDefinition['feedbacks'] = []): CompanionButtonPresetDefinition {
	return { type: 'button', category, name, style, feedbacks, steps: [{ down, up: [] }] }
}

const LANDING = '1. Replays'
const SCREEN = '2. Screen'
const CAMERAS = '3. Cameras'
const REPLAY = '4. Replay'
const CLIPPING = '5. Clipping'
const CLIPS = '6. Clips'
const PLAYLISTS = '7. Playlists'

/** Every preset by id. The default layout (`layout.ts`) places them on the two pages by these ids. */
export function getPresets(): CompanionPresetDefinitions {
	const p: CompanionPresetDefinitions = {}

	p['refresh'] = button(LANDING, 'Refresh', base('REFRESH', C.nav), [{ actionId: 'refresh_replays', options: {} }])
	for (let slot = 1; slot <= REPLAY_SLOTS; slot++) {
		p[`replay_slot_${slot}`] = button(
			LANDING,
			`Running replay ${slot}`,
			base('', C.black),
			[{ actionId: 'select_replay_slot', options: { slot } }],
			[{ feedbackId: 'replay_slot', options: { slot } }],
		)
	}

	p['back'] = button(SCREEN, 'Back to the replays', base('REPLAYS\n\u2190', C.nav), [{ actionId: 'back_to_replays', options: {} }])
	p['selected_replay'] = button(SCREEN, 'Selected replay (name)', base('', C.black), [], [{ feedbackId: 'selected_replay', options: {} }])
	p['screen_pgm'] = button(
		SCREEN,
		'PGM',
		base('PGM', C.dark, '24'),
		[{ actionId: 'select_screen', options: { screen: 'pgm' } }],
		[{ feedbackId: 'screen_selected', options: { screen: 'pgm' }, style: { bgcolor: C.pgm, color: C.white } }],
	)
	p['screen_prv'] = button(
		SCREEN,
		'PRV',
		base('PRV', C.dark, '24'),
		[{ actionId: 'select_screen', options: { screen: 'prv' } }],
		[{ feedbackId: 'screen_selected', options: { screen: 'prv' }, style: { bgcolor: C.prv, color: C.white } }],
	)

	for (let camera = 1; camera <= CAMERA_SLOTS; camera++) {
		p[`camera_${camera}`] = button(
			CAMERAS,
			`Camera ${camera}`,
			base('', C.black),
			[{ actionId: 'cut_camera', options: { camera, bank: camera <= CAMERA_KEYS, screen: 'selected' } }],
			[
				{ feedbackId: 'camera_label', options: { camera, bank: camera <= CAMERA_KEYS } },
				{ feedbackId: 'camera_on_bus', options: { camera, bank: camera <= CAMERA_KEYS, screen: 'pgm', onlySelected: true }, style: { bgcolor: C.pgm, color: C.white } },
				{ feedbackId: 'camera_on_bus', options: { camera, bank: camera <= CAMERA_KEYS, screen: 'prv', onlySelected: true }, style: { bgcolor: C.prv, color: C.white } },
			],
		)
	}

	const lit = (mode: string, bgcolor: number) => [{ feedbackId: 'mode_is', options: { screen: 'selected', mode }, style: { bgcolor, color: C.white } }]
	p['live'] = button(REPLAY, 'Go live (lit while live)', base('LIVE', C.live), [{ actionId: 'go_live', options: { screen: 'selected' } }], lit('live', C.pgm))
	p['pause'] = button(REPLAY, 'Pause (lit while paused)', base('PAUSE', C.grey), [{ actionId: 'pause', options: { screen: 'selected' } }], lit('paused', C.replay))
	p['play'] = button(REPLAY, 'Play (lit while playing)', base('PLAY', C.grey), [{ actionId: 'play', options: { speed: 1, screen: 'selected' } }], lit('playing', C.replay))
	p['mode_status'] = button(SCREEN, 'Mode and time behind live (selected screen)', base('$(OpenReplay:mode)\n$(OpenReplay:behind_live)', C.black, '14'), [])

	for (const [id, text] of [['tab_cameras', 'CAMERAS'], ['tab_clips', 'CLIPS'], ['tab_playlists', 'PLAY\nLISTS']] as const) p[id] = button(SCREEN, `Page: ${text.replace('\n', '')}`, base(text, C.nav), [{ actionId: 'close_clip', options: {} }])

	const key = (id: string, category: string, name: string, text: string, actionId: string, color: number = C.grey, options: Record<string, number> = {}, live?: string) => {
		p[id] = button(category, name, base(text, color), [{ actionId, options }], live ? [{ feedbackId: 'library_label', options: { key: live } }] : [])
	}
	key('mark', CLIPPING, 'Mark', 'MARK', 'mark')
	key('in', CLIPPING, 'Clip: Mark In', 'MARK\nIN', 'set_in', C.nav, {}, 'in')
	key('out', CLIPPING, 'Clip: Mark Out and save', 'MARK\nOUT', 'set_out', C.nav)
	key('clip_last', CLIPPING, 'Clip the last seconds (LENGTH)', 'CLIP', 'clip_last', C.nav, { seconds: 0 }, 'clip')
	for (const [id, seconds] of [['back_10', -10], ['back_1', -1], ['forward_1', 1], ['forward_10', 10]] as const) key(id, REPLAY, `Skip ${seconds} s`, `${seconds > 0 ? '+' : ''}${seconds}s`, 'jump', C.grey, { seconds })
	key('play_pause', REPLAY, 'Play or pause', 'PLAY\nPAUSE', 'play_pause', C.grey, {}, 'play_pause')
	p['take'] = button(SCREEN, 'Take (swap PGM and PRV)', base('TAKE', C.grey, '18'), [{ actionId: 'take', options: {} }])
	key('more_cameras', CAMERAS, 'More cameras (9 to 14)', '', 'more_cameras', C.black, {}, 'cameras')
	key('length', REPLAY, 'Replay and clip length', 'LENGTH', 'replay_length', C.grey, {}, 'length')
	p['replay'] = button(REPLAY, 'Replay the last seconds (LENGTH, SPEED)', base('REPLAY', C.replay), [{ actionId: 'replay_last', options: { seconds: 0, speed: 'key', screen: 'selected' } }], [{ feedbackId: 'library_label', options: { key: 'replay' } }])
	for (let slot = 1; slot <= CLIP_SLOTS; slot++) p[`clip_${slot}`] = button(CLIPS, `Clip ${slot}`, base('', C.black), [{ actionId: 'select_clip', options: { slot } }], [{ feedbackId: 'clip_slot', options: { slot } }])
	for (let position = 1; position <= CLIPS_KEYS; position++)
		p[`clips_key_${position}`] = button(CLIPS, `Clips page key ${position}`, base('', C.black), [{ actionId: 'clips_key', options: { position } }], [{ feedbackId: 'clips_key', options: { position } }])
	key('clip_end', CLIPS, 'What a clip does at its end', 'CLIP END', 'clip_end', C.grey, {}, 'clip_end')
	// The bottom right key of the clip view is DELETE, which has to be held: it hears the key go up too.
	const last = p[`clips_key_${CLIPS_KEYS}`] as { steps: Array<{ up: unknown[] }> } | undefined
	if (last?.steps[0]) last.steps[0].up = [{ actionId: 'clips_key_up', options: {} }]
	for (let position = 1; position <= LISTS_KEYS; position++)
		p[`lists_key_${position}`] = button(PLAYLISTS, `Play lists page key ${position}`, base('', C.black), [{ actionId: 'lists_key', options: { position } }], [{ feedbackId: 'lists_key', options: { position } }])
	// REMOVE, the bottom right key of an open playlist, is held too.
	const remove = p[`lists_key_${LISTS_KEYS}`] as { steps: Array<{ up: unknown[] }> } | undefined
	if (remove?.steps[0]) remove.steps[0].up = [{ actionId: 'clips_key_up', options: {} }]
	key('mark_previous', REPLAY, 'Previous mark', '\u2190 MARK', 'mark_previous', C.grey)
	key('mark_next', REPLAY, 'Next mark', 'MARK \u2192', 'mark_next', C.grey)
	key('clips_newer', CLIPS, 'Newer clips', '\u2190 NEWER', 'clips_newer', C.nav)
	key('clips_older', CLIPS, 'Older clips', 'OLDER \u2192', 'clips_older', C.nav)
	key('cue_clip', CLIPS, 'Cue the clip', 'CUE', 'cue_clip', C.replay)
	key('play_clip', CLIPS, 'Play the clip', 'PLAY\nCLIP', 'play_clip', C.replay)
	key('speed', CLIPS, 'Clip speed', 'SPEED', 'clip_speed', C.grey, {}, 'speed')
	key('add_to', CLIPS, 'Add to the open playlist', 'ADD TO', 'add_to_playlist', C.nav, {}, 'add_to')
	for (let slot = 1; slot <= PLAYLIST_SLOTS; slot++) p[`playlist_${slot}`] = button(PLAYLISTS, `Playlist ${slot}`, base('', C.black), [{ actionId: 'select_playlist', options: { slot } }], [{ feedbackId: 'playlist_slot', options: { slot } }])
	key('new_playlist', PLAYLISTS, 'New playlist', 'NEW\nLIST', 'new_playlist')
	key('more_playlists', PLAYLISTS, 'More playlists', 'MORE \u2192', 'more_playlists', C.nav)
	for (let slot = 1; slot <= ENTRY_SLOTS; slot++) p[`entry_${slot}`] = button(PLAYLISTS, `Entry ${slot}`, base('', C.black), [{ actionId: 'select_entry', options: { slot } }], [{ feedbackId: 'entry_slot', options: { slot } }])
	key('entries_back', PLAYLISTS, 'Earlier entries', '\u2190', 'entries_back', C.nav)
	key('entries_forward', PLAYLISTS, 'Later entries', '\u2192', 'entries_forward', C.nav)
	key('cue_entry', PLAYLISTS, 'Cue the entry', 'CUE', 'cue_entry', C.replay)
	key('play_playlist', PLAYLISTS, 'Play the playlist', 'PLAY\nLIST', 'play_playlist', C.replay, {}, 'play_list')
	key('pause_playlist', PLAYLISTS, 'Pause the playlist', 'PAUSE', 'pause_playlist', C.grey, {}, 'pause_list')
	key('next_entry', PLAYLISTS, 'Next entry', 'NEXT', 'next_entry')
	key('stop_playlist', PLAYLISTS, 'Stop the playlist', 'STOP', 'stop_playlist')
	key('auto_next', PLAYLISTS, 'Auto next', 'AUTO', 'auto_next', C.grey, {}, 'auto_next')
	key('end_action', PLAYLISTS, 'At end', '', 'end_action', C.grey, {}, 'end_action')
	key('remove_entry', PLAYLISTS, 'Remove the entry (press twice)', 'REMOVE', 'remove_entry', C.grey, {}, 'remove')

	// Keys that move playback wear the selected screen's colour; TAKE is red; marks, In and Out have the Studio's colours.
	for (const id of ['back_10', 'back_1', 'play_pause', 'forward_1', 'forward_10', 'live', 'replay', 'speed', 'mark_previous', 'mark_next'])
		(p[id] as unknown as { feedbacks: Array<{ feedbackId: string; options: Record<string, never> }> }).feedbacks.push({ feedbackId: 'screen_frame', options: {} })
	for (const [id, bgcolor, color] of [['take', C.pgm, C.white], ['mark', C.mark, C.ink], ['mark_previous', C.mark, C.ink], ['mark_next', C.mark, C.ink], ['in', C.in, C.white], ['out', C.out, C.ink]] as const) {
		const style = (p[id] as unknown as { style: { bgcolor: number; color: number } }).style
		style.bgcolor = bgcolor
		style.color = color
	}
	return p
}
