/**
 * Clips and playlists of the selected replay: what the Clips and Playlists pages show and do. Tested without Companion.
 *
 * Both belong to the replay set (the PGM screen's id). What is cued or played goes to the screen the buttons act on.
 * Times are nanoseconds on the replay's own axis, as decimal strings; they are read from the player that is on that screen.
 */
import type { OpenReplayApi } from './api.js'
import { REPLAY_LENGTHS, screenIdOf, type Screen, type ScreenStatus } from './model.js'

export interface Clip {
	id: string
	number: number
	name: string
	streamId: string
	cameraKey?: string
	inT: string
	outT: string
	rev?: string
	tags?: string[]
	/** The clip's saved speed; left out for 100 %. */
	speed?: number
	audio?: boolean
	/** The camera's audio tracks the clip plays; left out, `audio` says all or none. */
	audioChannels?: number[]
}

export interface AudioTrack {
	index: number
	label: string
	/** A name given in the Studio; it wins over the label. */
	name?: string
}

export interface PlaylistEntry {
	entryId?: string
	clipId: string
	[field: string]: unknown
}

export interface Playlist {
	id: string
	rev: string
	name: string
	autoPlay: boolean
	endAction: EndAction
	items: PlaylistEntry[]
}

export type EndAction = 'freeze' | 'loop' | 'live'

export interface Run {
	playlistId: string
	state: string
	entryId: string | null
	index: number | null
}

export interface Instant {
	t: string
	utc: string | null
}

export const CLIP_SLOTS = 14
/** The keys of the Clips page under its top row: three rows of eight, counted from 1. */
export const CLIPS_KEYS = 24
const ROW = 8
/** What a key of the Play lists page is just now. The page shows either the playlists, or one playlist and its entries. */
export type ListsKey =
	| { kind: 'none' | 'new_list' | 'previous' | 'next_page' | 'play' | 'next' | 'stop' | 'cue' | 'entries_back' | 'entries_forward' }
	| { kind: 'playlist'; playlist: Playlist; onAir: boolean }
	| { kind: 'back'; playlist: Playlist }
	| { kind: 'pause'; paused: boolean }
	| { kind: 'auto'; on: boolean }
	| { kind: 'entry'; index: number; name: string; state: '' | 'playing' | 'next'; selected: boolean }
	| { kind: 'remove'; held: number }

/** How long DELETE has to be held, and how often its key shows how far it has come. */
export const HOLD_MS = 1000
const HOLD_TICK_MS = 100
/** Where the audio tracks start in the clip view's first row, after ← CLIP, CUE, PLAY/PAUSE and SPEED, and how many keys they have. */
const TRACK_AT = 4
const TRACK_KEYS = ROW - TRACK_AT
/** Playlist keys in the clip view's playlist row, before NEW LIST and MORE. */
const ADD_PAGE = 6

/** What a key of the Clips page is just now. The page shows either the clips and their tags, or one clip and what can be done with it. */
export type ClipsKey =
	| { kind: 'none' | 'more_tracks' | 'more_tags' | 'newer' | 'older' | 'cue' | 'play_pause' | 'speed' | 'new_list' | 'more_lists' }
	/** `held` is how far the press has come, 0 to 1. */
	| { kind: 'delete'; held: number }
	| { kind: 'tag' | 'clip_tag'; name: string; on: boolean }
	| { kind: 'clip'; clip: Clip; selected: boolean }
	| { kind: 'back'; clip: Clip }
	| { kind: 'track'; index: number; name: string; on: boolean }
	| { kind: 'add'; playlist: Playlist; added: boolean }
export const PLAYLIST_SLOTS = 6
export const ENTRY_SLOTS = 13
/** The keys of the Play lists page under its top row, and the playlists its list shows at a time. */
export const LISTS_KEYS = 24
const LIST_PAGE = 21
/** The speeds the SPEED key steps through. It starts at 100 %, and both the replay buttons and clips play at what it shows. */
export const SPEEDS: readonly number[] = [1, 0.5, 0.25]
export const DEFAULT_LENGTH = 10
/** Stepping through the marks passes over one this close to where the player is, as in the Studio. */
const MARK_GAP_NS = 300_000_000n
/** A second press within this long confirms Remove. */
export const CONFIRM_MS = 3000
const END_ACTIONS: EndAction[] = ['freeze', 'loop', 'live']
const ACTIVE = ['running', 'paused', 'held']

export const durationText = (c: Pick<Clip, 'inT' | 'outT'>): string => `${(Number((BigInt(c.outT) - BigInt(c.inT)) / 1_000_000n) / 1000).toFixed(1)}s`

/** The time of day of a moment, for a key. */
export function clockText(at: Instant | null): string {
	const ms = at?.utc ? Date.parse(at.utc) : NaN
	return Number.isNaN(ms) ? '' : new Date(ms).toLocaleTimeString('sv-SE', { hour12: false })
}

const instantOf = (v: unknown): Instant | null => {
	const o = v as { t?: unknown; utc?: unknown } | null | undefined
	const t = typeof o?.t === 'string' || typeof o?.t === 'number' ? String(o.t) : ''
	return /^\d+$/.test(t) ? { t, utc: typeof o?.utc === 'string' ? o.utc : null } : null
}

const utcMsOf = (at: Instant, plusNs = 0n): { utcMs?: number } => {
	const ms = at.utc ? Date.parse(at.utc) : NaN
	return Number.isNaN(ms) ? {} : { utcMs: ms + Number(plusNs / 1_000_000n) }
}

export interface Selected {
	replayId: string
	screen: Screen
	status: ScreenStatus
}

export interface LibraryDeps {
	api: () => OpenReplayApi
	/** The selected replay and screen, or null when no replay is selected or the screen is not running. */
	selected: () => Promise<Selected | null>
	log: (level: 'info' | 'warn', message: string) => void
	/** Something a key shows has changed. */
	changed: () => void
	/** The TAMS connection a replay reads. */
	connectionId?: (replayId: string) => string | undefined
	/** The camera last seen on a screen. */
	lastCamera?: (screen: Screen) => number
}

export class Library {
	clips: Clip[] = []
	playlists: Playlist[] = []
	/** From the replay's socket. */
	run: Run | null = null
	clipId: string | null = null
	playlistId: string | null = null
	entry = 0
	speed = 1
	/** Seconds the REPLAY and CLIP keys go back from live; the LENGTH key steps it. */
	length = DEFAULT_LENGTH
	/** The In point that waits for its Out. */
	inPoint: Instant | null = null
	/** The Play lists page shows the open playlist instead of the list. */
	listViewing = false
	private listOffset = 0
	tags: string[] = []
	/** Only clips with this tag are shown. */
	tagFilter: string | null = null
	/** The Clips page shows the selected clip instead of the list. */
	viewing = false
	private tagOffset = 0
	private addOffset = 0
	/** The SPEED key's value from before the clip view opened. */
	private keptSpeed: number | null = null
	/** What a clip does at its end when the panel cues or plays it, as the Studio's "At clip end": the panel's own setting. */
	clipEnd: EndAction = 'freeze'
	private hold: { since: number; timer: ReturnType<typeof setInterval> } | null = null
	private trackOffset = 0
	/** Each camera's audio tracks, by stream id. */
	private tracks = new Map<string, AudioTrack[]>()
	/** The clip this module last put on each group's screen. */
	private readonly loaded = new Map<string, string>()
	/** The entry Remove was pressed once for. */
	armed: { index: number; until: number } | null = null
	private clipOffset = 0
	private playlistOffset = 0
	private replayId: string | null = null

	constructor(
		private readonly deps: LibraryDeps,
		private readonly now: () => number = Date.now,
	) {}

	reset(replayId: string | null): void {
		this.replayId = replayId
		this.clips = []
		this.playlists = []
		this.run = null
		this.clipId = this.playlistId = null
		this.entry = this.clipOffset = this.playlistOffset = 0
		this.inPoint = this.armed = null
		this.tags = []
		this.tagFilter = null
		this.listViewing = false
		this.listOffset = 0
		this.viewing = false
		this.tagOffset = this.addOffset = 0
		this.loaded.clear()
		this.tracks.clear()
		this.trackOffset = 0
		this.speed = 1
		this.clipEnd = 'freeze'
		this.keptSpeed = null
		this.releaseDelete()
		this.length = DEFAULT_LENGTH
	}

	async refresh(): Promise<void> {
		const id = this.replayId
		if (!id) return
		const [clips, playlists, tags] = await Promise.all([this.deps.api().clips(id), this.deps.api().playlists(id), this.deps.api().tags(id)])
		if (this.replayId !== id) return
		this.tags = tags.map((t) => t.name)
		if (this.tagFilter && !this.tags.includes(this.tagFilter)) this.tagFilter = null
		if (this.tagOffset >= this.tags.length) this.tagOffset = 0
		if (this.addOffset >= playlists.length) this.addOffset = 0
		this.clips = [...clips].sort((a, b) => b.number - a.number)
		this.playlists = [...playlists].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
		if (!this.clips.some((c) => c.id === this.clipId)) {
			this.clipId = null
			this.closeClip()
		}
		if (!this.playlists.some((p) => p.id === this.playlistId)) this.listViewing = false
		if (this.listOffset >= this.playlists.length) this.listOffset = 0
		if (!this.playlists.some((p) => p.id === this.playlistId)) this.playlistId = this.playlists[0]?.id ?? null
		this.clipOffset = Math.min(this.clipOffset, Math.max(0, this.shownClips.length - 1))
		this.playlistOffset = Math.min(this.playlistOffset, Math.max(0, this.playlists.length - 1))
		this.entry = Math.min(this.entry, Math.max(0, (this.open?.items.length ?? 0) - 1))
		if (this.viewing && this.selectedClip && !this.tracks.has(this.selectedClip.streamId)) await this.readTracks()
		this.deps.changed()
	}

	/** The store lists its cameras with their tracks. An extra: without it the clip view just has no track keys. */
	async readTracks(): Promise<void> {
		const id = this.replayId
		if (!id) return
		try {
			const streams = await this.deps.api().streams(this.deps.connectionId?.(id))
			if (this.replayId !== id) return
			this.tracks = new Map(streams.map((s) => [s.id, s.channels ?? []]))
			this.deps.changed()
		} catch (err) {
			this.deps.log('warn', `Audio tracks: ${err instanceof Error ? err.message : String(err)}`)
		}
	}

	private tracksOf(clip: Clip): AudioTrack[] {
		return this.tracks.get(clip.streamId) ?? []
	}

	private played(clip: Clip): number[] {
		const all = this.tracksOf(clip).map((t) => t.index)
		return clip.audioChannels ? all.filter((i) => clip.audioChannels!.includes(i)) : clip.audio === false ? [] : all
	}

	private trackKey(at: number, clip: Clip): ClipsKey {
		const tracks = this.tracksOf(clip)
		const more = tracks.length > TRACK_KEYS
		if (more && at === TRACK_KEYS - 1) return { kind: 'more_tracks' }
		const track = tracks[(more ? this.trackOffset : 0) + at]
		if (!track) return { kind: 'none' }
		return { kind: 'track', index: track.index, name: track.name || track.label || `Track ${track.index + 1}`, on: this.played(clip).includes(track.index) }
	}

	/** Turn one of the clip's audio tracks on or off: saved on the clip, and heard at once when the clip is on the screen. */
	async toggleTrack(index: number): Promise<void> {
		await this.act('Audio track', async (sel) => {
			await this.refresh() // the clip may have changed in the Studio
			const clip = this.selectedClip
			if (!clip) throw new Error('Select a clip first.')
			const had = this.played(clip)
			const audioChannels = had.includes(index) ? had.filter((i) => i !== index) : [...had, index].sort((a, b) => a - b)
			await this.deps.api().updateClip(clip.id, { audioChannels, rev: clip.rev })
			if (this.isLoaded(sel.status) && (sel.status.mixer.program ?? 0) >= sel.status.cameras.length)
				await this.deps.api().playerCommand(sel.status.stromPath, sel.status.flowId, `${sel.status.group}-a`, { cmd: 'audio', on: audioChannels.length > 0, audio_tracks: audioChannels })
			await this.refresh()
		})
	}

	// -- what the keys show -------------------------------------------------

	get open(): Playlist | null {
		return this.playlists.find((p) => p.id === this.playlistId) ?? null
	}
	/** The clips the list shows: all, or those with the chosen tag. */
	get shownClips(): Clip[] {
		const tag = this.tagFilter
		return tag ? this.clips.filter((c) => c.tags?.includes(tag)) : this.clips
	}
	get selectedClip(): Clip | null {
		return this.clips.find((c) => c.id === this.clipId) ?? null
	}
	clipAt(slot: number): Clip | null {
		return this.shownClips[this.clipOffset + slot - 1] ?? null
	}
	playlistAt(slot: number): Playlist | null {
		return this.playlists[this.playlistOffset + slot - 1] ?? null
	}
	/** The entries shown are the block of six that holds the selected one. */
	entryIndex(slot: number): number {
		return Math.floor(this.entry / ENTRY_SLOTS) * ENTRY_SLOTS + slot - 1
	}
	get running(): Run | null {
		return this.run && ACTIVE.includes(this.run.state) ? this.run : null
	}

	// -- moving around ------------------------------------------------------

	/** Show a clip's view. The SPEED key takes the clip's saved speed, as the Studio plays it; changing it here saves it on the clip. */
	private openClip(clip: Clip): void {
		this.keptSpeed ??= this.speed
		this.speed = clip.speed ?? 1
		this.clipId = clip.id
		this.viewing = true
		this.trackOffset = 0
	}

	/** Leave the clip view; the SPEED key goes back to what it was. */
	closeClip(): void {
		this.releaseDelete()
		if (this.keptSpeed !== null) this.speed = this.keptSpeed
		this.keptSpeed = null
		this.viewing = false
		this.deps.changed()
	}

	selectClip(slot: number): void {
		const clip = this.clipAt(slot)
		if (!clip) return
		this.openClip(clip)
		this.deps.changed()
	}
	pageClips(dir: 1 | -1): void {
		const next = this.clipOffset + dir * CLIP_SLOTS
		if (next >= 0 && next < this.shownClips.length) this.clipOffset = next
		this.deps.changed()
	}
	// -- the Clips page -----------------------------------------------------

	/** How far a held key has come, 0 to 1. */
	private get held(): number {
		return this.hold ? Math.min(1, (this.now() - this.hold.since) / HOLD_MS) : 0
	}

	/** A key goes down: `then` runs if it is still down after `HOLD_MS`. */
	private startHold(then: () => Promise<void>): void {
		if (this.hold) return
		const timer = setInterval(() => {
			if (!this.hold) return
			if (this.now() - this.hold.since < HOLD_MS) return this.deps.changed()
			this.releaseDelete()
			void then()
		}, HOLD_TICK_MS)
		this.hold = { since: this.now(), timer }
		this.deps.changed()
	}

	/** DELETE goes down: the selected clip is deleted if the key is held. */
	holdDelete(): void {
		const clip = this.selectedClip
		if (clip) this.startHold(() => this.deleteClip(clip))
	}

	/** REMOVE goes down: the selected entry leaves the playlist if the key is held. */
	holdRemove(): void {
		const index = this.entry
		if (!this.open?.items[index]) return this.deps.log('warn', 'Remove: select an entry first.')
		this.startHold(() => this.act('Remove', () => this.patch({ items: this.open?.items.filter((_, i) => i !== index) ?? [] })))
	}

	/** A held key goes up: too early, and nothing happens. */
	releaseDelete(): void {
		if (!this.hold) return
		clearInterval(this.hold.timer)
		this.hold = null
		this.deps.changed()
	}

	private async deleteClip(clip: Clip): Promise<void> {
		await this.act('Delete clip', async () => {
			await this.deps.api().deleteClip(clip.id)
			this.deps.log('info', `Deleted clip ${clip.number}`)
			if (this.clipId === clip.id) {
				this.clipId = null
				this.closeClip()
			}
			await this.refresh()
		})
	}

	/** A row of tags, `width` keys wide; with more tags than that, the last key turns to the next ones. */
	private tagKey(at: number, width: number, kind: 'tag' | 'clip_tag', on: (name: string) => boolean): ClipsKey {
		const more = this.tags.length > width
		if (more && at === width - 1) return { kind: 'more_tags' }
		const name = this.tags[(more ? this.tagOffset : 0) + at]
		return name === undefined ? { kind: 'none' } : { kind, name, on: on(name) }
	}

	/** What the key at `position` (1 to 24, row by row) is. */
	clipsKey(position: number): ClipsKey {
		const row = Math.floor((position - 1) / ROW)
		const at = (position - 1) % ROW
		const clip = this.viewing ? this.selectedClip : null
		if (!clip) {
			if (row === 0) return this.tagKey(at, ROW, 'tag', (name) => name === this.tagFilter)
			const slot = position - ROW
			if (slot === 2 * ROW - 1) return { kind: 'newer' }
			if (slot === 2 * ROW) return { kind: 'older' }
			const c = this.clipAt(slot)
			return c ? { kind: 'clip', clip: c, selected: c.id === this.clipId } : { kind: 'none' }
		}
		if (row === 0 && at >= TRACK_AT) return this.trackKey(at - TRACK_AT, clip)
		if (row === 0) return at === 0 ? { kind: 'back', clip } : { kind: (['cue', 'play_pause', 'speed'] as const)[at - 1] ?? 'none' }
		if (row === 2 && at === ROW - 1) return { kind: 'delete', held: this.held }
		if (row === 2) return this.tagKey(at, ROW - 1, 'clip_tag', (name) => !!clip.tags?.includes(name))
		if (at === ADD_PAGE) return { kind: 'new_list' }
		if (at > ADD_PAGE) return this.playlists.length > ADD_PAGE ? { kind: 'more_lists' } : { kind: 'none' }
		const playlist = this.playlists[this.addOffset + at]
		return playlist ? { kind: 'add', playlist, added: playlist.items.some((i) => i.clipId === clip.id) } : { kind: 'none' }
	}

	/** A press on the Clips page. PLAY/PAUSE is the module's own: it needs the player's state. */
	async pressClipsKey(position: number): Promise<void> {
		const key = this.clipsKey(position)
		switch (key.kind) {
			case 'tag':
				this.tagFilter = key.on ? null : key.name
				this.clipOffset = 0
				return this.deps.changed()
			case 'more_tags': {
				// The clip view's tag row is one key shorter: DELETE has the last one.
				const page = this.viewing && this.selectedClip ? ROW - 2 : ROW - 1
				this.tagOffset = this.tagOffset + page < this.tags.length ? this.tagOffset + page : 0
				return this.deps.changed()
			}
			case 'delete':
				return this.holdDelete()
			case 'clip':
				this.openClip(key.clip)
				this.deps.changed()
				return this.readTracks() // fresh, so that a name given in the Studio shows
			case 'track':
				return this.toggleTrack(key.index)
			case 'more_tracks': {
				const count = this.selectedClip ? this.tracksOf(this.selectedClip).length : 0
				this.trackOffset = this.trackOffset + TRACK_KEYS - 1 < count ? this.trackOffset + TRACK_KEYS - 1 : 0
				return this.deps.changed()
			}
			case 'back':
				return this.closeClip()
			case 'newer':
				return this.pageClips(-1)
			case 'older':
				return this.pageClips(1)
			case 'cue':
				return this.cueClip(false)
			case 'speed':
				return this.cycleSpeed()
			case 'clip_tag':
				return this.toggleTag(key.name)
			case 'add':
				return this.addTo(key.playlist.id)
			case 'more_lists':
				this.addOffset = this.addOffset + ADD_PAGE < this.playlists.length ? this.addOffset + ADD_PAGE : 0
				return this.deps.changed()
			case 'new_list':
				return this.newPlaylist()
		}
	}

	/** Whether the selected clip is the one last put on this screen, so that PLAY/PAUSE pauses it instead of starting it. */
	isLoaded(status: Pick<ScreenStatus, 'group'>): boolean {
		return this.clipId !== null && this.loaded.get(status.group) === this.clipId
	}

	async toggleTag(name: string): Promise<void> {
		await this.act('Tag', async () => {
			await this.refresh() // the clip may have changed in the Studio
			const clip = this.selectedClip
			if (!clip) throw new Error('Select a clip first.')
			const had = clip.tags ?? []
			const tags = had.includes(name) ? had.filter((t) => t !== name) : [...had, name]
			await this.deps.api().updateClip(clip.id, { tags, rev: clip.rev })
			await this.refresh()
		})
	}

	/** Add the selected clip to a playlist, once. */
	async addTo(playlistId: string): Promise<void> {
		await this.act('Add to playlist', async () => {
			await this.refresh()
			const p = this.playlists.find((x) => x.id === playlistId)
			const clipId = this.clipId
			if (!p || !clipId) throw new Error('The clip or the playlist is gone.')
			if (p.items.some((i) => i.clipId === clipId)) return
			await this.deps.api().updatePlaylist(p.id, { items: [...p.items, { clipId }], rev: p.rev })
			await this.refresh()
		})
	}

	// -- the Play lists page ------------------------------------------------

	closeList(): void {
		this.releaseDelete()
		this.listViewing = false
		this.armed = null
		this.deps.changed()
	}

	/** What the key at `position` (1 to 24, row by row) is. */
	listsKey(position: number): ListsKey {
		const p = this.listViewing ? this.open : null
		if (!p) {
			if (position === LIST_PAGE + 1) return { kind: 'new_list' }
			if (position === LIST_PAGE + 2) return { kind: 'previous' }
			if (position === LIST_PAGE + 3) return { kind: 'next_page' }
			const playlist = this.playlists[this.listOffset + position - 1]
			return playlist ? { kind: 'playlist', playlist, onAir: this.running?.playlistId === playlist.id } : { kind: 'none' }
		}
		if (position <= ROW) {
			const keys: ListsKey[] = [
				{ kind: 'back', playlist: p },
				{ kind: 'cue' },
				{ kind: 'play' },
				{ kind: 'pause', paused: this.running?.state === 'paused' },
				{ kind: 'next' },
				{ kind: 'stop' },
				{ kind: 'auto', on: p.autoPlay },
			]
			return keys[position - 1] ?? { kind: 'none' }
		}
		if (position === LISTS_KEYS - 2) return { kind: 'entries_back' }
		if (position === LISTS_KEYS - 1) return { kind: 'entries_forward' }
		if (position === LISTS_KEYS) return { kind: 'remove', held: this.held }
		const index = this.entryIndex(position - ROW)
		const entry = p.items[index]
		if (!entry) return { kind: 'none' }
		const run = this.running?.playlistId === p.id ? this.running : null
		const state = run?.index === index ? 'playing' : run && run.index === index - 1 ? 'next' : ''
		return { kind: 'entry', index, name: this.clips.find((c) => c.id === entry.clipId)?.name ?? 'gone', state, selected: index === this.entry }
	}

	async pressListsKey(position: number): Promise<void> {
		const key = this.listsKey(position)
		switch (key.kind) {
			case 'playlist':
				this.playlistId = key.playlist.id
				this.entry = 0
				this.armed = null
				this.listViewing = true
				return this.deps.changed()
			case 'back':
				return this.closeList()
			case 'new_list':
				return this.newPlaylist()
			case 'previous':
				this.listOffset = Math.max(0, this.listOffset - LIST_PAGE)
				return this.deps.changed()
			case 'next_page':
				if (this.listOffset + LIST_PAGE < this.playlists.length) this.listOffset += LIST_PAGE
				return this.deps.changed()
			case 'play':
				return this.playPlaylist()
			case 'pause':
				return this.pausePlaylist()
			case 'next':
				return this.nextInPlaylist()
			case 'stop':
				return this.stopPlaylist()
			case 'cue':
				return this.cueEntry()
			case 'auto':
				return this.toggleAutoPlay()
			case 'entry':
				return this.selectEntry((key.index % ENTRY_SLOTS) + 1)
			case 'entries_back':
				return this.pageEntries(-1)
			case 'entries_forward':
				return this.pageEntries(1)
			case 'remove':
				return this.holdRemove()
		}
	}

	selectPlaylist(slot: number): void {
		const p = this.playlistAt(slot)
		if (!p) return
		this.playlistId = p.id
		this.entry = 0
		this.armed = null
		this.deps.changed()
	}
	morePlaylists(): void {
		const next = this.playlistOffset + PLAYLIST_SLOTS
		this.playlistOffset = next < this.playlists.length ? next : 0
		this.deps.changed()
	}
	selectEntry(slot: number): void {
		const i = this.entryIndex(slot)
		if (!this.open?.items[i]) return
		this.entry = i
		this.armed = null
		this.deps.changed()
	}
	pageEntries(dir: 1 | -1): void {
		const count = this.open?.items.length ?? 0
		const next = (Math.floor(this.entry / ENTRY_SLOTS) + dir) * ENTRY_SLOTS
		if (next >= 0 && next < count) this.entry = next
		this.deps.changed()
	}
	cycleSpeed(): void {
		this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length] ?? 1
		this.deps.changed()
		const clip = this.viewing ? this.selectedClip : null
		if (clip) void this.saveSpeed(clip, this.speed)
	}

	/** In a clip's view the SPEED key is that clip's speed, so it is saved on it. Without a `rev`, so that quick presses do not collide. */
	private async saveSpeed(clip: Clip, speed: number): Promise<void> {
		clip.speed = speed
		await this.act('Clip speed', async () => {
			await this.deps.api().updateClip(clip.id, { speed })
			await this.refresh()
		})
	}

	cycleClipEnd(): void {
		this.clipEnd = END_ACTIONS[(END_ACTIONS.indexOf(this.clipEnd) + 1) % END_ACTIONS.length] ?? 'freeze'
		this.deps.changed()
	}

	cycleLength(): void {
		this.length = REPLAY_LENGTHS[(REPLAY_LENGTHS.indexOf(this.length) + 1) % REPLAY_LENGTHS.length] ?? DEFAULT_LENGTH
		this.deps.changed()
	}

	/** The camera of the clip that was cued with this In, as the Studio finds the clip on a player; null when no clip starts there. */
	cameraOfCue(status: ScreenStatus, cueIn: string): number | null {
		const at = this.clips.filter((c) => BigInt(c.inT) === BigInt(cueIn))
		const clip = at.find((c) => c.id === this.loaded.get(status.group)) ?? at[0]
		return status.cameras.find((c) => c.flowId === clip?.streamId)?.index ?? null
	}

	// -- making clips -------------------------------------------------------

	/** Where the player on the selected screen is, and the live edge. */
	private async position(sel: Selected, cameras = false): Promise<{ cursor: Instant | null; edge: Instant | null }> {
		const onClip = !cameras && (sel.status.mixer.program ?? 0) >= sel.status.cameras.length
		const group = onClip ? `${sel.status.group}-a` : sel.status.group
		const s = await this.deps.api().replayState(sel.status.stromPath, sel.status.flowId, group)
		const motion = s['motion'] as { cursor?: { at?: unknown } } | undefined
		const range = s['range'] as { live_edge?: unknown } | undefined
		return { cursor: instantOf(motion?.cursor?.at), edge: instantOf(range?.live_edge) }
	}

	/**
	 * The camera a clip is saved from: the one on the selected screen. While a clip is on it, the selected clip's camera, else the camera that
	 * was on the screen before (the one LIVE goes back to).
	 */
	private camera(sel: Selected): { streamId: string; cameraKey?: string } | null {
		const cam = sel.status.cameras.find((c) => c.index === sel.status.mixer.program)
		if (cam?.flowId) return { streamId: cam.flowId, ...(cam.key ? { cameraKey: cam.key } : {}) }
		const clip = this.clips.find((c) => c.id === this.clipId)
		if (!cam && clip) return { streamId: clip.streamId, ...(clip.cameraKey ? { cameraKey: clip.cameraKey } : {}) }
		const before = cam ? undefined : sel.status.cameras.find((c) => c.index === (this.deps.lastCamera?.(sel.screen) ?? 0))
		if (before?.flowId) return { streamId: before.flowId, ...(before.key ? { cameraKey: before.key } : {}) }
		return null
	}

	private async save(sel: Selected, inT: string, outT: string, utc: { utcMs?: number }): Promise<void> {
		const camera = this.camera(sel)
		if (!camera) throw new Error('There is no camera on the screen to save the clip from.')
		// The deck's own speed, also while an open clip has lent the SPEED key its speed.
		const speed = this.keptSpeed ?? this.speed
		const clip = await this.deps.api().createClip({ groupId: sel.replayId, name: 'Clip', ...camera, inT, outT, speed, ...utc })
		await this.deps.api().updateClip(clip.id, { name: `Clip ${clip.number}` })
		this.clipId = clip.id
		this.clipOffset = 0
		this.deps.log('info', `Saved clip ${clip.number} (${durationText({ inT, outT })}, ${Math.round(speed * 100)}%)`)
		await this.refresh()
	}

	async mark(): Promise<void> {
		await this.act('Mark', async (sel) => {
			const { cursor } = await this.position(sel)
			if (!cursor) throw new Error('The time on screen is not known yet.')
			await this.deps.api().createMark({ groupId: sel.replayId, t: cursor.t, ...utcMsOf(cursor) })
			this.deps.log('info', `Mark at ${clockText(cursor) || cursor.t}`)
		})
	}

	/** The mark before (-1) or after (1) where the screen's player is, or null when there is none. */
	async markTarget(dir: 1 | -1): Promise<string | null> {
		let target: string | null = null
		await this.act(dir < 0 ? 'Previous mark' : 'Next mark', async (sel) => {
			const { cursor } = await this.position(sel)
			if (!cursor) throw new Error('The time on screen is not known yet.')
			const marks = await this.deps.api().marks(sel.replayId)
			const at = BigInt(cursor.t)
			const times = marks.map((m) => BigInt(m.t)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
			const found = dir < 0 ? times.reverse().find((t) => t < at - MARK_GAP_NS) : times.find((t) => t > at + MARK_GAP_NS)
			if (found === undefined) throw new Error('No more marks.')
			target = String(found)
		})
		return target
	}

	async setIn(): Promise<void> {
		await this.act('In', async (sel) => {
			const { cursor } = await this.position(sel)
			if (!cursor) throw new Error('The time on screen is not known yet.')
			this.inPoint = cursor
			this.deps.changed()
		})
	}

	async setOut(): Promise<void> {
		await this.act('Out', async (sel) => {
			const from = this.inPoint
			if (!from) throw new Error('Press In first.')
			const { cursor } = await this.position(sel)
			if (!cursor) throw new Error('The time on screen is not known yet.')
			if (BigInt(cursor.t) <= BigInt(from.t)) throw new Error('Out has to be after In.')
			await this.save(sel, from.t, cursor.t, utcMsOf(from))
			this.inPoint = null
			this.deps.changed()
		})
	}

	async clipLast(seconds: number): Promise<void> {
		await this.act('Clip', async (sel) => {
			const { edge } = await this.position(sel, true) // the live edge is the cameras', also while a clip is on the screen
			if (!edge) throw new Error('The live edge is not known yet.')
			const ns = BigInt(Math.round(seconds * 1000)) * 1_000_000n
			const inT = BigInt(edge.t) - ns
			await this.save(sel, String(inT > 0n ? inT : 0n), edge.t, utcMsOf(edge, -ns))
		})
	}

	// -- playing clips ------------------------------------------------------

	async cueClip(play: boolean, clipId: string | null = this.clipId): Promise<void> {
		await this.act(play ? 'Play clip' : 'Cue clip', async (sel) => {
			if (!clipId) throw new Error('Select a clip first.')
			await this.deps.api().cueClip(screenIdOf(sel.replayId, sel.screen), { clipId, play, program: true, speed: this.speed, endAction: this.clipEnd })
			this.loaded.set(sel.status.group, clipId)
		})
	}

	// -- playlists ----------------------------------------------------------

	async newPlaylist(): Promise<void> {
		await this.act('New playlist', async (sel) => {
			let n = 1
			while (this.playlists.some((p) => p.name === `Playlist ${n}`)) n++
			const made = await this.deps.api().createPlaylist({ groupId: sel.replayId, name: `Playlist ${n}` })
			this.playlistId = made.id
			this.entry = 0
			await this.refresh()
		})
	}

	private async patch(fields: Record<string, unknown>): Promise<void> {
		const p = this.open
		if (!p) throw new Error('Open a playlist first.')
		await this.deps.api().updatePlaylist(p.id, { ...fields, rev: p.rev })
		await this.refresh()
	}

	async addToPlaylist(): Promise<void> {
		await this.act('Add to playlist', async () => {
			if (!this.clipId) throw new Error('Select a clip first.')
			await this.refresh() // the list may have changed in the Studio
			await this.patch({ items: [...(this.open?.items ?? []), { clipId: this.clipId }] })
		})
	}

	/** The first press arms, a second one on the same entry within three seconds removes it. */
	async removeEntry(): Promise<void> {
		await this.act('Remove', async () => {
			const index = this.entry
			if (!this.open?.items[index]) throw new Error('Select an entry first.')
			if (this.armed?.index !== index || this.armed.until < this.now()) {
				this.armed = { index, until: this.now() + CONFIRM_MS }
				this.deps.changed()
				return
			}
			this.armed = null
			await this.patch({ items: this.open.items.filter((_, i) => i !== index) })
		})
	}

	/** What Open Replay holds after a change, read back, so that the log shows it was saved. */
	private logSettings(): void {
		const p = this.open
		if (p) this.deps.log('info', `${p.name} saved: at end ${p.endAction}, auto ${p.autoPlay ? 'on' : 'off'}`)
	}

	async cycleEndAction(): Promise<void> {
		await this.act('At end', async () => {
			await this.patch({ endAction: END_ACTIONS[(END_ACTIONS.indexOf(this.open?.endAction ?? 'freeze') + 1) % END_ACTIONS.length] })
			this.logSettings()
		})
	}

	async toggleAutoPlay(): Promise<void> {
		await this.act('Auto next', async () => {
			await this.patch({ autoPlay: !this.open?.autoPlay })
			this.logSettings()
		})
	}

	async cueEntry(): Promise<void> {
		const entry = this.open?.items[this.entry]
		if (!entry) return this.deps.log('warn', 'Cue: the playlist has no entry to cue.')
		await this.cueClip(false, entry.clipId)
	}

	async playPlaylist(): Promise<void> {
		await this.act('Play list', async (sel) => {
			const p = this.open
			if (!p || p.items.length === 0) throw new Error('Open a playlist with clips in it first.')
			await this.deps.api().playPlaylist(screenIdOf(sel.replayId, sel.screen), { playlistId: p.id, program: true, startIndex: this.entry })
		})
	}

	/** Pause, or resume when the run is paused. */
	async pausePlaylist(): Promise<void> {
		const path = this.running?.state === 'paused' ? 'resume' : 'pause'
		await this.act('Pause list', (sel) => this.deps.api().playlistCommand(screenIdOf(sel.replayId, sel.screen), path))
	}
	async nextInPlaylist(): Promise<void> {
		await this.act('Next', (sel) => this.deps.api().playlistCommand(screenIdOf(sel.replayId, sel.screen), 'next'))
	}
	async stopPlaylist(): Promise<void> {
		await this.act('Stop', (sel) => this.deps.api().stopPlaylist(screenIdOf(sel.replayId, sel.screen)))
	}

	private async act(what: string, fn: (sel: Selected) => Promise<void>): Promise<void> {
		try {
			const sel = await this.deps.selected()
			if (!sel) throw new Error('No replay is selected, or the screen is not running.')
			await fn(sel)
		} catch (err) {
			this.deps.log('warn', `${what}: ${err instanceof Error ? err.message : String(err)}`)
		}
	}
}
