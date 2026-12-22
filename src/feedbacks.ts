import type { CompanionFeedbackDefinitions } from '@companion-module/base'
import { framePng } from './frame.js'
import { C } from './colors.js'
import { LISTS_KEYS, type ListsKey, CLIPS_KEYS, type Clip, type ClipsKey, CLIP_SLOTS, ENTRY_SLOTS, PLAYLIST_SLOTS, clockText, durationText, type Library } from './library.js'
import { CAMERA_KEYS, CAMERA_SLOTS, REPLAY_SLOTS, cameraOf, cameraOnBus, type Mode, type Screen } from './model.js'
import type { ModuleState } from './main.js'

const screenOption = (label: string) => ({
	id: 'screen',
	type: 'dropdown' as const,
	label,
	default: 'pgm',
	choices: [
		{ id: 'pgm', label: 'PGM' },
		{ id: 'prv', label: 'PRV' },
	],
})

export function getFeedbackDefinitions(getState: () => ModuleState, lib: Library): CompanionFeedbackDefinitions {
	const slotOption = (max: number) => ({ id: 'slot', type: 'number' as const, label: 'Slot', default: 1, min: 1, max })
	const blank = { text: '', bgcolor: C.black }
	const cameraName = (streamId: string) => getState().status[getState().screen]?.cameras.find((c) => c.flowId === streamId)?.label ?? ''
	const key = (text: string, lit = false, bgcolor = C.grey) => ({ text, color: C.white, bgcolor: lit ? C.live : bgcolor })
	const label: Record<string, () => { text: string; color?: number; bgcolor: number }> = {
		in: () => key(lib.inPoint ? `MARK IN\n${clockText(lib.inPoint) || 'set'}` : 'MARK\nIN', false, C.in),
		play_pause: () => (getState().modes[getState().screen] === 'paused' ? key('PLAY', false, C.replay) : key(getState().modes[getState().screen] ? 'PAUSE' : 'PLAY\nPAUSE')),
		cameras: () => {
			const s = getState()
			const count = s.status[s.screen]?.cameras.length ?? 0
			if (count <= CAMERA_KEYS && !s.cameraBank) return blank
			return key(s.cameraBank ? 'CAMS\n1-8' : 'CAMS\n9-14', !!s.cameraBank, C.nav)
		},
		length: () => key(`LENGTH\n${lib.length}s`),
		replay: () => key(`REPLAY\n${lib.length}s`, false, C.replay),
		clip: () => key(`CLIP\n${lib.length}s`, false, C.nav),
		speed: () => key(`SPEED\n${Math.round(lib.speed * 100)}%`),
		add_to: () => key(lib.open ? `ADD TO\n${lib.open.name}` : 'ADD TO\n-', false, C.nav),
		// Only an open playlist has an end to set: in the list the key is empty.
		end_action: () => (lib.listViewing && lib.open ? key(`AT END\n${lib.open.endAction ?? 'freeze'}`) : blank),
		clip_end: () => key(`CLIP END\n${lib.clipEnd}`),
		auto_next: () => key(`AUTO\n${lib.open?.autoPlay ? 'on' : 'off'}`, !!lib.open?.autoPlay),
		pause_list: () => key(lib.running?.state === 'paused' ? 'RESUME' : 'PAUSE', lib.running?.state === 'paused'),
		play_list: () => key('PLAY\nLIST', !!lib.running, C.replay),
		remove: () => (lib.armed && lib.armed.index === lib.entry && lib.armed.until >= Date.now() ? key('PRESS\nAGAIN', false, C.pgm) : key('REMOVE')),
	}
	const small = (text: string, bgcolor: number) => ({ text, size: '14' as const, color: C.white, bgcolor })
	const clipName = (clip: Clip) => (clip.name === `Clip ${clip.number}` ? `${clip.number}` : `${clip.number} ${clip.name}`)
	/** A key that has to be held: a bar fills while it is down. */
	const holdKey = (name: string, held: number) => {
		const filled = Math.round(held * 5)
		return small(held > 0 ? `HOLD\n${'\u25A0'.repeat(filled)}${'\u25A1'.repeat(5 - filled)}` : name, held > 0 ? C.live : C.pgm)
	}
	const clipsKeyLook = (k: ClipsKey) => {
		switch (k.kind) {
			case 'none':
				return blank
			case 'tag':
			case 'clip_tag':
				return small(k.name, k.on ? C.live : C.grey)
			case 'clip':
				return small(`${clipName(k.clip)}\n${cameraName(k.clip.streamId)} ${durationText(k.clip)}`, k.selected ? C.live : C.dark)
			case 'back':
				return small(`\u2190 CLIP\n${clipName(k.clip)}`, C.live)
			case 'speed':
				return key(`SPEED\n${Math.round(lib.speed * 100)}%`)
			case 'track':
				return small(k.name, k.on ? C.live : C.grey)
			case 'delete':
				return holdKey('DELETE', k.held)
			case 'add':
				return small(`${k.added ? '\u2713 ' : '+ '}${k.playlist.name}`, k.added ? C.live : C.nav)
			case 'play_pause': {
				const s = getState()
				const status = s.status[s.screen]
				const onScreen = status !== null && status.mixer.program !== null && status.mixer.program >= status.cameras.length && lib.isLoaded(status)
				return onScreen && s.modes[s.screen] === 'playing' ? key('PAUSE') : key('PLAY', false, C.replay)
			}
			default: {
				const text = { more_tracks: 'MORE\nAUDIO', more_tags: 'MORE\nTAGS', newer: '\u2190 NEWER', older: 'OLDER \u2192', cue: 'CUE', new_list: 'NEW\nLIST', more_lists: 'MORE\nLISTS' }[k.kind]
				return key(text, false, k.kind === 'cue' ? C.replay : C.nav)
			}
		}
	}
	const listsKeyLook = (k: ListsKey) => {
		switch (k.kind) {
			case 'none':
				return blank
			case 'playlist':
				return small(`${k.playlist.name}\n${k.playlist.items.length} clips`, k.onAir ? C.pgm : C.dark)
			case 'back':
				return small(`\u2190 LIST\n${k.playlist.name}`, C.live)
			case 'play':
				return key('PLAY\nLIST', !!lib.running, C.replay)
			case 'pause':
				return key(k.paused ? 'RESUME' : 'PAUSE', k.paused)
			case 'auto':
				return key(`AUTO\n${k.on ? 'on' : 'off'}`, k.on)
			case 'entry':
				return small(`${k.index + 1} ${k.name}\n${k.state}`, k.state === 'playing' ? C.pgm : k.state === 'next' ? C.prv : k.selected ? C.live : C.dark)
			case 'remove':
				return holdKey('REMOVE', k.held)
			default: {
				const text = { new_list: 'NEW\nLIST', previous: '\u2190', next_page: '\u2192', next: 'NEXT', stop: 'STOP', cue: 'CUE', entries_back: '\u2190', entries_forward: '\u2192' }[k.kind]
				return key(text, false, k.kind === 'cue' ? C.replay : k.kind === 'next' || k.kind === 'stop' ? C.grey : C.nav)
			}
		}
	}
	/** Around the keys that move playback: PGM's or PRV's colour, the screen they act on. */
	const frame = () => ({ png64: framePng(getState().screen === 'pgm' ? C.pgm : C.prv) })
	const framed = new Set(['play', 'next', 'stop', 'cue', 'pause', 'play_pause', 'speed'])
	return {
		screen_frame: {
			type: 'advanced',
			name: 'Frame in the selected screen\'s colour',
			options: [],
			callback: () => frame(),
		},
		lists_key: {
			type: 'advanced',
			name: 'Key of the Play lists page',
			options: [{ id: 'position', type: 'number', label: 'Key (1 to 24, row by row under the top row)', default: 1, min: 1, max: LISTS_KEYS }],
			callback: (fb) => {
				const k = lib.listsKey(Number(fb.options['position'] ?? 1))
				return framed.has(k.kind) ? { ...listsKeyLook(k), ...frame() } : listsKeyLook(k)
			},
		},
		clips_key: {
			type: 'advanced',
			name: 'Key of the Clips page',
			options: [{ id: 'position', type: 'number', label: 'Key (1 to 24, row by row under the top row)', default: 1, min: 1, max: CLIPS_KEYS }],
			callback: (fb) => {
				const k = lib.clipsKey(Number(fb.options['position'] ?? 1))
				return framed.has(k.kind) ? { ...clipsKeyLook(k), ...frame() } : clipsKeyLook(k)
			},
		},
		library_label: {
			type: 'advanced',
			name: 'Clip and playlist key',
			options: [{ id: 'key', type: 'dropdown', label: 'Key', default: 'in', choices: Object.keys(label).map((id) => ({ id, label: id })) }],
			callback: (fb) => label[String(fb.options['key'])]?.() ?? blank,
		},
		clip_slot: {
			type: 'advanced',
			name: 'Clip in slot',
			options: [slotOption(CLIP_SLOTS)],
			callback: (fb) => {
				const clip = lib.clipAt(Number(fb.options['slot'] ?? 1))
				if (!clip) return blank
				const name = clip.name === `Clip ${clip.number}` ? `${clip.number}` : `${clip.number} ${clip.name}`
				return { text: `${name}\n${cameraName(clip.streamId)} ${durationText(clip)}`, size: '14', color: C.white, bgcolor: clip.id === lib.clipId ? C.live : C.dark }
			},
		},
		playlist_slot: {
			type: 'advanced',
			name: 'Playlist in slot',
			options: [slotOption(PLAYLIST_SLOTS)],
			callback: (fb) => {
				const p = lib.playlistAt(Number(fb.options['slot'] ?? 1))
				if (!p) return blank
				const onAir = lib.running?.playlistId === p.id
				return { text: `${p.name}\n${p.items.length} clips`, color: C.white, bgcolor: onAir ? C.pgm : p.id === lib.playlistId ? C.live : C.dark }
			},
		},
		entry_slot: {
			type: 'advanced',
			name: 'Playlist entry in slot',
			options: [slotOption(ENTRY_SLOTS)],
			callback: (fb) => {
				const index = lib.entryIndex(Number(fb.options['slot'] ?? 1))
				const entry = lib.open?.items[index]
				if (!entry) return blank
				const clip = lib.clips.find((c) => c.id === entry.clipId)
				const run = lib.running?.playlistId === lib.playlistId ? lib.running : null
				const state = run?.index === index ? 'playing' : run && run.index === index - 1 ? 'next' : ''
				const bgcolor = state === 'playing' ? C.pgm : state === 'next' ? C.prv : index === lib.entry ? C.live : C.dark
				return { text: `${index + 1} ${clip?.name ?? 'gone'}\n${state}`, size: '14', color: C.white, bgcolor }
			},
		},
		replay_slot: {
			type: 'advanced',
			name: 'Running replay in slot (name and colour)',
			description: 'Shows the name of the running replay in this slot; the selected one is highlighted. An empty slot is blank.',
			options: [{ id: 'slot', type: 'number', label: 'Slot', default: 1, min: 1, max: REPLAY_SLOTS }],
			callback: (fb) => {
				const s = getState()
				const replay = s.replays[Number(fb.options['slot'] ?? 1) - 1]
				if (!replay) return { text: '', bgcolor: C.black }
				return { text: replay.name, color: C.white, bgcolor: replay.id === s.selectedId ? C.live : C.dark }
			},
		},
		selected_replay: {
			type: 'advanced',
			name: 'Name of the selected replay',
			options: [],
			callback: () => {
				const s = getState()
				const replay = s.replays.find((r) => r.id === s.selectedId)
				return { text: replay?.name ?? '', color: C.white, bgcolor: C.black }
			},
		},
		screen_selected: {
			type: 'boolean',
			name: 'Screen is the one the buttons act on',
			description: 'Red for PGM, green for PRV, the same as the Studio.',
			options: [screenOption('Screen')],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => getState().screen === (fb.options['screen'] as Screen),
		},
		camera_label: {
			type: 'advanced',
			name: 'Camera name',
			description: 'Shows the name of camera N of the selected replay. Blank when the replay has no such camera.',
			options: [{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS }, { id: 'bank', type: 'checkbox', label: 'Follows the MORE CAMERAS key', default: false }],
			callback: (fb) => {
				const cam = cameraOf(getState().status[getState().screen], Number(fb.options['camera'] ?? 1) + (fb.options['bank'] ? getState().cameraBank : 0))
				return cam ? { text: cam.label, color: C.white, bgcolor: C.dark } : { text: '', bgcolor: C.black }
			},
		},
		camera_on_bus: {
			type: 'boolean',
			name: 'Camera is on a screen',
			description: 'Active when camera N is what the screen shows now (PGM red, PRV green when used on the selected screen).',
			options: [
				{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS },
				screenOption('Screen'),
				{ id: 'bank', type: 'checkbox', label: 'Follows the MORE CAMERAS key', default: false },
				{ id: 'onlySelected', type: 'checkbox', label: 'Only while this screen is the selected one', default: true },
			],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => {
				const s = getState()
				const screen = fb.options['screen'] as Screen
				if (fb.options['onlySelected'] && s.screen !== screen) return false
				return cameraOnBus(s.status[screen], Number(fb.options['camera'] ?? 1) + (fb.options['bank'] ? getState().cameraBank : 0), s.clipCamera[screen])
			},
		},
		mode_is: {
			type: 'boolean',
			name: 'Screen is live, playing or paused',
			description: 'Follows the replay over its WebSocket (no mode while the socket is down). Pick the selected screen, or PGM or PRV.',
			options: [
				{
					id: 'screen',
					type: 'dropdown',
					label: 'Screen',
					default: 'selected',
					choices: [
						{ id: 'selected', label: 'The selected screen' },
						{ id: 'pgm', label: 'PGM' },
						{ id: 'prv', label: 'PRV' },
					],
				},
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'live',
					choices: [
						{ id: 'live', label: 'Live' },
						{ id: 'playing', label: 'Playing' },
						{ id: 'paused', label: 'Paused' },
					],
				},
			],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => {
				const s = getState()
				const choice = String(fb.options['screen'] ?? 'selected')
				const screen: Screen = choice === 'selected' ? s.screen : (choice as Screen)
				return s.modes[screen] === (fb.options['mode'] as Mode)
			},
		},
	}
}
