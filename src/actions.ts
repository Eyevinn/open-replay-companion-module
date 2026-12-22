import type { CompanionActionDefinitions, SomeCompanionActionInputField } from '@companion-module/base'
import { LISTS_KEYS, CLIPS_KEYS, CLIP_SLOTS, ENTRY_SLOTS, PLAYLIST_SLOTS, type Library } from './library.js'
import { CAMERA_SLOTS, REPLAY_LENGTHS, REPLAY_SLOTS, type Screen } from './model.js'

/** Which screen an action acts on: the selected one (the PGM / PRV buttons), or one fixed screen. */
export type ScreenChoice = 'selected' | Screen

export interface ActionCallbacks {
	refresh(): void
	selectSlot(slot: number): void
	back(): void
	selectScreen(screen: Screen): void
	cut(screen: ScreenChoice, camera: number): Promise<void>
	replay(screen: ScreenChoice, seconds: number, speed: number): Promise<void>
	live(screen: ScreenChoice): Promise<void>
	pause(screen: ScreenChoice): Promise<void>
	play(screen: ScreenChoice, speed: number): Promise<void>
	library(): Library
	/** An action could not be carried out. */
	failed(err: unknown): void
	jump(screen: ScreenChoice, ms: number): Promise<void>
	playPause(screen: ScreenChoice): Promise<void>
	moreCameras(): void
	take(): Promise<void>
	clipPlayPause(): Promise<void>
	stepMark(dir: 1 | -1): Promise<void>
	cameraBank(): number
}

const screenChoice: SomeCompanionActionInputField = {
	id: 'screen',
	type: 'dropdown',
	label: 'Screen',
	default: 'selected',
	choices: [
		{ id: 'selected', label: 'The selected screen (PGM / PRV button)' },
		{ id: 'pgm', label: 'PGM' },
		{ id: 'prv', label: 'PRV' },
	],
}

const speedChoice: Extract<SomeCompanionActionInputField, { type: 'dropdown' }> = {
	id: 'speed',
	type: 'dropdown',
	label: 'Speed',
	default: 1,
	choices: [
		{ id: 1, label: '100 %' },
		{ id: 0.5, label: '50 %' },
		{ id: 0.25, label: '25 %' },
	],
}

const screenOf = (o: Record<string, unknown>): ScreenChoice => (o['screen'] === 'pgm' || o['screen'] === 'prv' ? o['screen'] : 'selected')
const numberOf = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

export function getActionDefinitions(cb: ActionCallbacks): CompanionActionDefinitions {
	return atOnce(definitions(cb), (err) => cb.failed(err))
}

/**
 * Companion draws a play icon on a key for as long as its action has not returned. Each action is started and left to run: what goes wrong is
 * logged, and what it changed shows on the keys.
 */
function atOnce(actions: CompanionActionDefinitions, failed: (err: unknown) => void): CompanionActionDefinitions {
	for (const action of Object.values(actions)) {
		if (!action) continue
		const run = action.callback
		action.callback = (...args) => void Promise.resolve(run(...args)).catch(failed)
	}
	return actions
}

function definitions(cb: ActionCallbacks): CompanionActionDefinitions {
	const lib = () => cb.library()
	const simple = (name: string, run: () => unknown) => ({ name, options: [], callback: async () => void (await run()) })
	const slot = (name: string, max: number, run: (slot: number) => void) => ({
		name,
		options: [{ id: 'slot', type: 'number' as const, label: 'Slot', default: 1, min: 1, max }],
		callback: (a: { options: Record<string, unknown> }) => run(numberOf(a.options['slot'], 1)),
	})
	return {
		mark: simple('Set a mark at the time on screen', () => lib().mark()),
		set_in: simple('Clip: set In', () => lib().setIn()),
		set_out: simple('Clip: set Out and save', () => lib().setOut()),
		clip_last: {
			name: 'Clip the last seconds',
			options: [{ id: 'seconds', type: 'number', label: 'Seconds (0: the LENGTH key)', default: 0, min: 0, max: 120 }],
			callback: (a) => lib().clipLast(numberOf(a.options['seconds'], 0) || lib().length),
		},
		clips_key_up: simple('Let go of a held key', () => lib().releaseDelete()),
		mark_previous: simple('Go to the previous mark', () => cb.stepMark(-1)),
		mark_next: simple('Go to the next mark', () => cb.stepMark(1)),
		clip_end: simple('Next "at clip end": freeze, loop or live', () => lib().cycleClipEnd()),
		close_clip: simple('Leave an open clip or playlist: back to the lists', () => {
			lib().closeClip()
			lib().closeList()
		}),
		lists_key: {
			name: 'Press a key of the Play lists page',
			options: [{ id: 'position', type: 'number', label: 'Key (1 to 24, row by row under the top row)', default: 1, min: 1, max: LISTS_KEYS }],
			callback: async (a) => lib().pressListsKey(numberOf(a.options['position'], 1)),
		},
		clips_key: {
			name: 'Press a key of the Clips page',
			options: [{ id: 'position', type: 'number', label: 'Key (1 to 24, row by row under the top row)', default: 1, min: 1, max: CLIPS_KEYS }],
			callback: async (a) => {
				const position = numberOf(a.options['position'], 1)
				const kind = lib().clipsKey(position).kind
				if (kind === 'play_pause') return cb.clipPlayPause()
				await lib().pressClipsKey(position)
			},
		},
		select_clip: slot('Select the clip in a slot', CLIP_SLOTS, (n) => lib().selectClip(n)),
		clips_newer: simple('Newer clips', () => lib().pageClips(-1)),
		clips_older: simple('Older clips', () => lib().pageClips(1)),
		cue_clip: simple('Cue the selected clip', () => lib().cueClip(false)),
		play_clip: simple('Play the selected clip', () => lib().cueClip(true)),
		take: simple('Take: swap PGM and PRV', () => cb.take()),
		more_cameras: simple('More cameras: the camera keys show 9 to 14, or 1 to 8', () => cb.moreCameras()),
		jump: {
			name: 'Skip back or forward',
			options: [{ id: 'seconds', type: 'number', label: 'Seconds (negative: back)', default: -10, min: -120, max: 120 }, screenChoice],
			callback: (a) => cb.jump(screenOf(a.options), numberOf(a.options['seconds'], -10) * 1000),
		},
		play_pause: {
			name: 'Play or pause',
			options: [screenChoice],
			callback: (a) => cb.playPause(screenOf(a.options)),
		},
		replay_length: simple('Next replay and clip length', () => lib().cycleLength()),
		clip_speed: simple('Next clip speed', () => lib().cycleSpeed()),
		add_to_playlist: simple('Add the selected clip to the open playlist', () => lib().addToPlaylist()),
		select_playlist: slot('Open the playlist in a slot', PLAYLIST_SLOTS, (n) => lib().selectPlaylist(n)),
		more_playlists: simple('More playlists', () => lib().morePlaylists()),
		new_playlist: simple('New playlist', () => lib().newPlaylist()),
		select_entry: slot('Select the playlist entry in a slot', ENTRY_SLOTS, (n) => lib().selectEntry(n)),
		entries_back: simple('Earlier entries', () => lib().pageEntries(-1)),
		entries_forward: simple('Later entries', () => lib().pageEntries(1)),
		cue_entry: simple('Cue the selected entry', () => lib().cueEntry()),
		play_playlist: simple('Play the playlist from the selected entry', () => lib().playPlaylist()),
		pause_playlist: simple('Pause or resume the playlist', () => lib().pausePlaylist()),
		next_entry: simple('Next entry', () => lib().nextInPlaylist()),
		stop_playlist: simple('Stop the playlist', () => lib().stopPlaylist()),
		auto_next: simple('Auto next on or off', () => lib().toggleAutoPlay()),
		end_action: simple('At end: freeze, loop or live', () => (lib().listViewing ? lib().cycleEndAction() : undefined)),
		remove_entry: simple('Remove the selected entry (press twice)', () => lib().removeEntry()),
		refresh_replays: {
			name: 'Refresh the list of running replays',
			options: [],
			callback: () => cb.refresh(),
		},
		select_replay_slot: {
			name: 'Select the running replay in a slot',
			description: 'The landing page buttons. An empty slot does nothing.',
			options: [{ id: 'slot', type: 'number', label: 'Slot', default: 1, min: 1, max: REPLAY_SLOTS }],
			callback: (a) => cb.selectSlot(numberOf(a.options['slot'], 1)),
		},
		back_to_replays: {
			name: 'Back to the list of replays',
			options: [],
			callback: () => cb.back(),
		},
		select_screen: {
			name: 'Choose the screen the buttons act on (PGM or PRV)',
			options: [
				{
					id: 'screen',
					type: 'dropdown',
					label: 'Screen',
					default: 'pgm',
					choices: [
						{ id: 'pgm', label: 'PGM' },
						{ id: 'prv', label: 'PRV' },
					],
				},
			],
			callback: (a) => cb.selectScreen(a.options['screen'] === 'prv' ? 'prv' : 'pgm'),
		},
		cut_camera: {
			name: 'Cut a camera to the screen',
			description: "Puts camera N of the selected replay on the screen's bus: PGM's program, PRV's preview.",
			options: [
				{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS },
				{ id: 'bank', type: 'checkbox', label: 'Follows the MORE CAMERAS key', default: false },
				screenChoice,
			],
			callback: (a) => cb.cut(screenOf(a.options), numberOf(a.options['camera'], 1) + (a.options['bank'] ? cb.cameraBank() : 0)),
		},
		replay_last: {
			name: 'Replay the last seconds',
			description: 'Plays back from this many seconds before the live edge, at the chosen speed.',
			options: [
				{ id: 'seconds', type: 'number', label: 'Seconds back (0: the LENGTH key)', default: 0, min: 0, max: 120 },
				{ ...speedChoice, default: 'key', choices: [{ id: 'key', label: 'The SPEED key' }, ...speedChoice.choices] },
				screenChoice,
			],
			callback: (a) => cb.replay(screenOf(a.options), numberOf(a.options['seconds'], 0) || cb.library().length, numberOf(a.options['speed'], cb.library().speed)),
		},
		go_live: {
			name: 'Go live',
			description: "Plays from the live edge (the replay's own live margin).",
			options: [screenChoice],
			callback: (a) => cb.live(screenOf(a.options)),
		},
		pause: {
			name: 'Pause',
			options: [screenChoice],
			callback: (a) => cb.pause(screenOf(a.options)),
		},
		play: {
			name: 'Play',
			description: 'Plays from where the replay is, at the chosen speed.',
			options: [speedChoice, screenChoice],
			callback: (a) => cb.play(screenOf(a.options), numberOf(a.options['speed'], 1)),
		},
	}
}

export { REPLAY_LENGTHS }
