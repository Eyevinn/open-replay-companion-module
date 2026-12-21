import type { CompanionActionDefinitions, SomeCompanionActionInputField } from '@companion-module/base'
import { CAMERA_SLOTS, REPLAY_LENGTHS, REPLAY_SLOTS, REPLAY_SPEED, type Screen } from './model.js'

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

const speedChoice: SomeCompanionActionInputField = {
	id: 'speed',
	type: 'dropdown',
	label: 'Speed',
	default: REPLAY_SPEED,
	choices: [
		{ id: 1, label: '100 %' },
		{ id: 0.5, label: '50 %' },
		{ id: 0.25, label: '25 %' },
	],
}

const screenOf = (o: Record<string, unknown>): ScreenChoice => (o['screen'] === 'pgm' || o['screen'] === 'prv' ? o['screen'] : 'selected')
const numberOf = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

export function getActionDefinitions(cb: ActionCallbacks): CompanionActionDefinitions {
	return {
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
			options: [{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS }, screenChoice],
			callback: (a) => cb.cut(screenOf(a.options), numberOf(a.options['camera'], 1)),
		},
		replay_last: {
			name: 'Replay the last seconds',
			description: 'Plays back from this many seconds before the live edge, at the chosen speed.',
			options: [
				{ id: 'seconds', type: 'number', label: 'Seconds back', default: 10, min: 1, max: 120 },
				speedChoice,
				screenChoice,
			],
			callback: (a) => cb.replay(screenOf(a.options), numberOf(a.options['seconds'], 10), numberOf(a.options['speed'], REPLAY_SPEED)),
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
