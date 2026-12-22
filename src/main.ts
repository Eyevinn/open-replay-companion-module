import { InstanceBase, InstanceStatus, runEntrypoint, type SomeCompanionConfigField } from '@companion-module/base'
import { getActionDefinitions, type ScreenChoice } from './actions.js'
import { ApiError, OpenReplayApi } from './api.js'
import { getFeedbackDefinitions } from './feedbacks.js'
import { Library } from './library.js'
import { ReplaySocket, behindText, type ReplayView } from './live.js'
import { CAMERA_KEYS, activeReplays, screenIdOf, cameraOf, liveCommand, replayCommand, type Mode, type ReplaySet, type Screen, type ScreenStatus, SCREENS } from './model.js'
import { getPresets } from './presets.js'
import { getVariableDefinitions, variableValues } from './variables.js'

export interface ModuleConfig {
	apiUrl: string
	apiKey?: string
	pat?: string
}

export interface ModuleState {
	/** The replays that run now, by name: the landing page's slots. */
	replays: ReplaySet[]
	selectedId: string | null
	/** The screen the buttons act on. */
	screen: Screen
	/** What each screen of the selected replay shows; null while nothing is selected or the screen is not running. */
	status: Record<Screen, ScreenStatus | null>
	/** Live, playing or paused, from the replay's socket. Null until it has said. */
	modes: Record<Screen, Mode | null>
	/** Added to the number of a camera key: 0, or 8 while the keys show cameras 9 to 14. */
	cameraBank: number
	/** The camera of the clip on each screen, while one is on it. */
	clipCamera: Record<Screen, number | null>
}

const LIST_POLL_MS = 5_000
const STATUS_POLL_MS = 1_500
/** While the replay's socket is up, the status is read this seldom: it is only needed for the camera names. */
const STATUS_CHECK_MS = 10_000
const CLIP_POLL_MS = 500
const LIBRARY_POLL_MS = 5_000
/** Failed reads of the replay list in a row before the connection shows an error. */
const FAILURES_BEFORE_ERROR = 3
const none = <T,>(v: T): Record<Screen, T> => ({ pgm: v, prv: v })

class OpenReplayInstance extends InstanceBase<ModuleConfig> {
	private config: ModuleConfig = { apiUrl: 'http://localhost:3000' }
	private api = new OpenReplayApi({ apiUrl: this.config.apiUrl })
	private listTimer: ReturnType<typeof setInterval> | null = null
	private statusTimer: ReturnType<typeof setInterval> | null = null
	private lastError = ''
	private listFailures = 0

	state: ModuleState = { replays: [], selectedId: null, screen: 'pgm', status: none(null), modes: none(null), cameraBank: 0, clipCamera: none(null) }
	private socket: ReplaySocket | null = null
	private lastStatusAt = 0
	private pausedByKey: Screen | null = null
	private lastBuses = ''
	private lastUnknown = ''
	/** Each screen's mode as the socket says it (its cameras' player), and as read from its clip player while a clip is on it. */
	private socketMode: Record<Screen, Mode | null> = none(null)
	private clipMode: Record<Screen, Mode | null> = none(null)
	private clipTimer: ReturnType<typeof setInterval> | null = null
	private clipBusy = false
	/** The camera last seen on each screen: LIVE goes back to it after a clip. */
	private readonly lastCamera: Record<Screen, number> = { pgm: 0, prv: 0 }
	private libraryTimer: ReturnType<typeof setInterval> | null = null
	private libraryBusy = false
	readonly library = new Library({
		lastCamera: (screen) => this.lastCamera[screen],
		connectionId: (id) => this.state.replays.find((r) => r.id === id)?.connectionId,
		
		api: () => this.api,
		selected: async () => {
			const replayId = this.state.selectedId
			const screen = this.state.screen
			const status = await this.statusOf(screen)
			return replayId && status ? { replayId, screen, status } : null
		},
		log: (level, message) => this.log(level, message),
		changed: () => this.publish(),
	})
	/** A read that is still on its way: a slow Open Replay must not get a new one on top of it. */
	private listBusy = false
	private statusBusy = false
	private statusAgain = false
	/** The active screen Open Replay last told: the buttons follow it when it changes. */
	private sharedScreen: Screen | null = null

	async init(config: ModuleConfig): Promise<void> {
		this.config = config
		this.api.setConfig(config)
		this.setVariableDefinitions(getVariableDefinitions())
		this.setActionDefinitions(
			getActionDefinitions({
				refresh: () => void this.refreshList(),
				selectSlot: (slot) => this.selectSlot(slot),
				back: () => this.back(),
				selectScreen: (screen) => this.selectScreen(screen),
				cut: (screen, camera) => this.cut(screen, camera),
				replay: (screen, seconds, speed) => this.command(screen, () => replayCommand(seconds, speed)),
				live: (screen) => this.goLive(screen),
				pause: (screen) => this.command(screen, () => ({ cmd: 'pause' })),
				play: (screen, speed) => this.command(screen, () => ({ cmd: 'play', speed })),
				library: () => this.library,
				failed: (err) => this.log('warn', err instanceof Error ? err.message : String(err)),
				jump: (screen, ms) => this.jump(screen, ms),
				playPause: (screen) => this.playPause(screen),
				take: () => this.take(),
				clipPlayPause: () => this.clipPlayPause(),
				stepMark: (dir) => this.stepMark(dir),
				moreCameras: () => {
					this.state.cameraBank = this.state.cameraBank ? 0 : CAMERA_KEYS
					this.publish()
				},
				cameraBank: () => this.state.cameraBank,
			}),
		)
		this.setFeedbackDefinitions(getFeedbackDefinitions(() => this.state, this.library))
		this.setPresetDefinitions(getPresets())
		this.publish()
		this.updateStatus(InstanceStatus.Connecting, 'Loading replays')
		this.startPolling()
	}

	async destroy(): Promise<void> {
		this.stopPolling()
		this.closeSocket()
	}

	async configUpdated(config: ModuleConfig): Promise<void> {
		this.config = config
		this.api.setConfig(config)
		this.stopPolling()
		this.closeSocket()
		this.library.reset(null)
		this.state = { replays: [], selectedId: null, screen: this.state.screen, status: none(null), modes: none(null), cameraBank: 0, clipCamera: none(null) }
		this.publish()
		this.updateStatus(InstanceStatus.Connecting, 'Loading replays')
		this.startPolling()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return [
			{
				type: 'textinput',
				id: 'apiUrl',
				label: 'Open Replay URL',
				default: 'http://localhost:3000',
				width: 12,
				tooltip: 'The address of the Open Replay service, for example http://localhost:3000 or the address of your Open Replay on Liivo Cloud',
			},
			{
				type: 'textinput',
				id: 'pat',
				label: 'Liivo access token (for an Open Replay hosted on Liivo Cloud)',
				default: '',
				width: 12,
				tooltip: 'A personal access token from your Liivo Cloud account. A hosted Open Replay is closed to anyone without a token. Leave empty for a local or self-hosted Open Replay.',
			},
			{
				type: 'textinput',
				id: 'apiKey',
				label: 'API key (only if the service has API_KEY set)',
				default: '',
				width: 12,
			},
		]
	}

	// -- polling ---------------------------------------------------------

	private startPolling(): void {
		void this.refreshList()
		this.listTimer = setInterval(() => void this.refreshList(), LIST_POLL_MS)
		this.statusTimer = setInterval(() => void this.refreshStatus(), STATUS_POLL_MS)
		this.clipTimer = setInterval(() => void this.pollClipModes(), CLIP_POLL_MS)
		this.libraryTimer = setInterval(() => void this.refreshLibrary(), LIBRARY_POLL_MS)
	}

	private stopPolling(): void {
		if (this.listTimer) clearInterval(this.listTimer)
		if (this.statusTimer) clearInterval(this.statusTimer)
		if (this.libraryTimer) clearInterval(this.libraryTimer)
		if (this.clipTimer) clearInterval(this.clipTimer)
		this.listTimer = this.statusTimer = this.libraryTimer = null
	}

	/** The selected replay's clips and playlists, so that what the Studio makes shows up too. */
	private async refreshLibrary(): Promise<void> {
		if (this.libraryBusy || !this.state.selectedId) return
		this.libraryBusy = true
		try {
			await this.library.refresh()
		} catch (err) {
			this.failed(err)
		} finally {
			this.libraryBusy = false
		}
	}

	private failed(err: unknown): void {
		const msg = err instanceof Error ? err.message : String(err)
		if (msg !== this.lastError) this.log('warn', msg)
		this.lastError = msg
	}

	/**
	 * The connection's status follows the replay list alone, and only after some reads in a row have failed: a status that is not OK puts a
	 * warning triangle on every button, and one failed request (a passing 500 from the host) is no reason for that.
	 */
	private listFailed(err: unknown): void {
		this.failed(err)
		const refused = err instanceof ApiError && err.status === 401
		if (++this.listFailures < FAILURES_BEFORE_ERROR && !refused) return
		this.updateStatus(refused ? InstanceStatus.AuthenticationFailure : InstanceStatus.ConnectionFailure, this.lastError.slice(0, 120))
	}

	/** The running replays by name. Keeps the selection while that replay still runs; drops it when it stopped. */
	async refreshList(): Promise<void> {
		if (this.listBusy) return
		this.listBusy = true
		try {
			const [sets, running] = await Promise.all([this.api.replaySets(), this.api.running()])
			this.state.replays = activeReplays(sets, running)
			if (this.state.selectedId && !this.state.replays.some((r) => r.id === this.state.selectedId)) this.back()
			this.lastError = ''
			this.listFailures = 0
			this.updateStatus(InstanceStatus.Ok)
			this.publish()
		} catch (err) {
			this.listFailed(err)
		} finally {
			this.listBusy = false
		}
	}

	/** Read both screens of the selected replay. With the event WebSocket up the poll only checks now and then, unless `force`. */
	private async refreshStatus(force = false): Promise<void> {
		const id = this.state.selectedId
		if (!id) return
		if (!force && this.socket?.isUp && Date.now() - this.lastStatusAt < STATUS_CHECK_MS) return
		if (this.statusBusy) {
			if (force) this.statusAgain = true // read again as soon as the one on its way is done
			return
		}
		this.statusBusy = true
		try {
			const [pgm, prv] = await Promise.all(SCREENS.map((s) => this.api.status(id, s)))
			if (this.state.selectedId !== id) return // changed while the answers were on their way
			this.lastStatusAt = Date.now()
			this.state.status = { pgm: pgm?.running ? pgm : null, prv: prv?.running ? prv : null }
			this.overlay()
			this.publish()
		} catch (err) {
			this.failed(err)
		} finally {
			this.statusBusy = false
			if (this.statusAgain) {
				this.statusAgain = false
				void this.refreshStatus(true)
			}
		}
	}

	// -- the replay's socket ------------------------------------------------

	/** One socket to Open Replay for the selected replay: its shared state comes in, the live commands go out. */
	private openSocket(id: string): void {
		this.closeSocket()
		const socket = new ReplaySocket({
			target: () => this.api.wsTarget(`/api/v1/replay-sets/${encodeURIComponent(id)}/ws`),
			onView: (view) => this.onView(view),
			onUp: () => this.log('info', "Connected to the replay's shared state."),
			onDown: (reason) => {
				this.socketMode = none(null)
				this.sharedScreen = null
				this.publish()
				this.log('warn', `The replay's WebSocket is down (${reason}); polling and using HTTP until it is back.`)
			},
		})
		this.socket = socket
		socket.start()
	}

	private closeSocket(): void {
		this.socket?.close()
		this.socket = null
		this.sharedScreen = null
		this.socketMode = none(null)
	}

	/** Put what the socket says on top of the last read status: it is newer than any poll. */
	private overlay(): void {
		const view = this.socket?.view
		if (!view) return
		for (const screen of SCREENS) {
			const st = this.state.status[screen]
			const v = view.screens[screen]
			if (st && st.side === v.side && st.flowId === view.flowId) this.state.status[screen] = { ...st, mixer: { ...st.mixer, program: v.input } }
		}
	}

	private onView(view: ReplayView): void {
		// Followed only when it changes, so that an unrelated message cannot undo a button that is still on its way.
		if (view.activeScreen !== this.sharedScreen) {
			this.sharedScreen = view.activeScreen
			if (this.state.screen !== view.activeScreen) {
				this.log('info', `The active screen is ${view.activeScreen.toUpperCase()}: the buttons follow it.`)
				this.state.screen = view.activeScreen
			}
		}
		for (const screen of SCREENS) this.socketMode[screen] = view.screens[screen].mode.state
		// What the camera keys light from, said when it changes: a screen with no camera input lights none.
		const buses = SCREENS.map((screen) => `${screen.toUpperCase()} group ${view.screens[screen].side} input ${view.screens[screen].input ?? 'none'}`).join(', ')
		if (buses !== this.lastBuses) this.log('info', `Screens: ${buses}`)
		this.lastBuses = buses
		this.library.run = view.playlist ?? null
		this.overlay()
		this.publish()
		// A Take, a restart or a stop changes which cameras and groups the screens have: read them again.
		const stale = SCREENS.some((screen) => {
			const st = this.state.status[screen]
			return st ? !view.running || st.side !== view.screens[screen].side || st.flowId !== view.flowId : view.running
		})
		if (stale) void this.refreshStatus(true)
	}

	private publish(): void {
		const s = this.state
		const selected = s.replays.find((r) => r.id === s.selectedId) ?? null
		const view = this.socket?.view
		for (const screen of SCREENS) s.modes[screen] = this.onClip(s.status[screen]) ? this.clipMode[screen] : this.socketMode[screen]
		for (const screen of SCREENS) {
			const st = s.status[screen]
			const input = st?.mixer.program
			if (st && typeof input === 'number' && input < st.cameras.length) this.lastCamera[screen] = input
		}
		const behind = { pgm: behindText(s.modes.pgm, view?.screens.pgm.mode.behindLiveMs ?? null), prv: behindText(s.modes.prv, view?.screens.prv.mode.behindLiveMs ?? null) }
		this.setVariableValues(variableValues(s.replays, selected, s.screen, s.status[s.screen], { modes: s.modes, behind, push: !!this.socket?.isUp }))
		this.checkFeedbacks('screen_frame', 'replay_slot', 'selected_replay', 'screen_selected', 'camera_label', 'camera_on_bus', 'mode_is', 'clip_slot', 'clips_key', 'lists_key', 'playlist_slot', 'entry_slot', 'library_label')
	}

	// -- what the buttons do ---------------------------------------------

	selectSlot(slot: number): void {
		const replay = this.state.replays[slot - 1]
		if (!replay) return
		this.state.selectedId = replay.id
		this.state.cameraBank = 0
		this.lastBuses = ''
		this.lastUnknown = ''
		this.lastCamera.pgm = this.lastCamera.prv = 0
		this.state.status = none(null)
		this.closeSocket()
		this.library.reset(replay.id)
		this.publish()
		this.openSocket(replay.id)
		void this.refreshLibrary()
		void this.refreshStatus(true)
	}

	back(): void {
		this.state.selectedId = null
		this.library.reset(null)
		this.state.status = none(null)
		this.closeSocket()
		this.publish()
	}

	/** The PGM / PRV buttons. The active screen is shared: the Studio and every other client follow. */
	selectScreen(screen: Screen): void {
		this.state.screen = screen
		this.publish()
		const id = this.state.selectedId
		if (!id) return
		const sent = this.socket?.isUp ? this.socket.command('active_screen', { screen }) : this.api.setActiveScreen(id, screen)
		sent.catch((err: unknown) => {
			this.log('warn', `Could not make ${screen.toUpperCase()} the active screen: ${err instanceof Error ? err.message : String(err)}`)
			const shared = this.socket?.view?.activeScreen
			if (shared) {
				this.state.screen = shared
				this.publish()
			}
		})
	}

	private resolve(choice: ScreenChoice): Screen {
		return choice === 'selected' ? this.state.screen : choice
	}

	/** The status of a screen, read fresh when the poll has not got one yet. Null when no replay is selected or the screen is not running. */
	private async statusOf(screen: Screen): Promise<ScreenStatus | null> {
		const id = this.state.selectedId
		if (!id) return null
		const known = this.state.status[screen]
		if (known) return known
		const fresh = await this.api.status(id, screen)
		return fresh.running ? fresh : null
	}

	private async guard(what: string, fn: () => Promise<void>): Promise<void> {
		try {
			await fn()
		} catch (err) {
			this.log('warn', `${what}: ${err instanceof Error ? err.message : String(err)}`)
		}
	}

	async cut(choice: ScreenChoice, camera: number): Promise<void> {
		await this.guard('Cut camera', async () => {
			const screen = this.resolve(choice)
			const id = this.state.selectedId
			const status = await this.statusOf(screen)
			const cam = cameraOf(status, camera)
			if (!id) return void this.log('warn', `Cut camera ${camera}: no replay is selected.`)
			if (!cam) return void this.log('warn', `Cut camera ${camera} on ${screen.toUpperCase()}: ${status ? `the replay has ${status.cameras.length} cameras` : 'that screen is not running'}.`)
			this.log('info', `Cut camera ${camera} (${cam.label}, input ${cam.index}) on ${screen.toUpperCase()}`)
			if (status && this.onClip(status)) return await this.leaveClip(id, screen, status, cam.index)
			// Sent, not waited for: an Open Replay that is slow must not make the button press fail. Its socket shows the cut as soon as it happens.
			const viaSocket = !!this.socket?.isUp
			const sent = viaSocket ? this.socket!.command('cut', { screen, source: cam.index }) : this.api.cut(id, screen, cam.index)
			void sent
				.then(() => (viaSocket ? undefined : this.refreshStatus(true)))
				.catch((err: unknown) => this.log('warn', `Cut camera ${camera} on ${screen.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`))
		})
	}

	/** Swap PGM and PRV, as the Studio's Take. */
	async take(): Promise<void> {
		await this.guard('Take', async () => {
			const id = this.state.selectedId
			if (!id) return void this.log('warn', 'Take: no replay is selected.')
			this.log('info', 'Take')
			if (this.socket?.isUp) return await this.socket.command('take')
			await this.api.take(id)
			await this.refreshStatus(true)
		})
	}

	/**
	 * Open Replay's socket reads the cameras' players only, so while a clip is on a screen ask its clip player whether it plays or stands still.
	 */
	private async readClipMode(screen: Screen): Promise<void> {
		const status = this.state.status[screen]
		if (!status || !this.onClip(status)) {
			this.state.clipCamera[screen] = null
			return void (this.clipMode[screen] = null)
		}
		try {
			const s = await this.api.replayState(status.stromPath, status.flowId, `${status.group}-a`)
			const motion = s['motion'] as { speed?: unknown; cue?: { in?: { t?: unknown } } } | undefined
			const speed = motion?.speed
			const cueIn = String(motion?.cue?.in?.t ?? '')
			// The Studio's Back to live (N) drops the cue but leaves the clip player on the screen, playing its camera live. Then the player's
			// own source says which camera it is, else it is still the one found before.
			const angles = Array.isArray(s['angles']) ? (s['angles'] as Array<Record<string, unknown>>) : []
			const sources = angles.flatMap((a) => [a['source_id'], a['source'], a['name']])
			const fromSource = status.cameras.find((c) => sources.includes(c.flowId) || sources.includes(c.label))?.index
			const found = /^\d+$/.test(cueIn) ? this.library.cameraOfCue(status, cueIn) : (fromSource ?? null)
			this.state.clipCamera[screen] = found ?? this.state.clipCamera[screen]
			const unknown = this.state.clipCamera[screen] === null ? `${screen}: cue ${cueIn || 'none'}, sources ${JSON.stringify(angles.map((a) => [a['block'], a['name'], a['source'], a['source_id']]))}` : ''
			if (unknown && unknown !== this.lastUnknown) this.log('info', `No camera found for the clip player on ${unknown}`)
			this.lastUnknown = unknown || this.lastUnknown
			this.clipMode[screen] = typeof speed === 'number' ? (speed === 0 ? 'paused' : 'playing') : null
		} catch {
			this.clipMode[screen] = null
		}
	}

	private async pollClipModes(): Promise<void> {
		if (this.clipBusy) return
		this.clipBusy = true
		try {
			const read = () => SCREENS.map((s) => `${this.clipMode[s]} ${this.state.clipCamera[s]}`).join()
			const before = read()
			await Promise.all(SCREENS.map((s) => this.readClipMode(s)))
			if (read() !== before) {
				const lit = SCREENS.filter((s) => this.state.clipCamera[s] !== null).map((s) => `${s.toUpperCase()} input ${this.state.clipCamera[s]}`)
				if (lit.length) this.log('info', `Clip on screen, camera: ${lit.join(', ')}`)
				this.publish()
			}
		} finally {
			this.clipBusy = false
		}
	}

	/** Whether the screen holds the clip player instead of a camera. */
	private onClip(status: ScreenStatus | null): boolean {
		return !!status && status.mixer.program !== null && status.mixer.program >= status.cameras.length
	}

	/**
	 * Put a camera back on a screen that holds a clip or a playlist, live, as the Studio does (Open Replay's ADR-0021): end what plays, cut, and
	 * send `live`, because the cameras followed the clip and would stay at its moment.
	 */
	private async leaveClip(id: string, screen: Screen, status: ScreenStatus, camera: number): Promise<void> {
		const screenId = screenIdOf(id, screen)
		// A running playlist refuses the clear: stop it instead.
		await this.api.clearClip(screenId).catch(() => this.api.stopPlaylist(screenId))
		if (this.socket?.isUp) await this.socket.command('cut', { screen, source: camera })
		else await this.api.cut(id, screen, camera)
		await this.command(screen, () => liveCommand(status))
	}

	/** LIVE: back to the live edge, and from a clip back to the camera that was on the screen. */
	async goLive(choice: ScreenChoice): Promise<void> {
		await this.guard('Live', async () => {
			const screen = this.resolve(choice)
			const id = this.state.selectedId
			const status = await this.statusOf(screen)
			if (!id || !status) return
			if (this.onClip(status)) await this.leaveClip(id, screen, status, this.lastCamera[screen])
			else await this.command(screen, () => liveCommand(status))
		})
	}

	/** Move the player by `ms`, as the Studio's skip buttons do: nothing lies ahead of live, and going back from live pauses first. */
	async jump(choice: ScreenChoice, ms: number): Promise<void> {
		const live = this.state.modes[this.resolve(choice)] === 'live'
		if (live && ms > 0) return
		if (live) await this.command(choice, () => ({ cmd: 'pause' }))
		await this.command(choice, () => ({ cmd: 'seek', to: { rel_ms: ms } }))
	}

	/** Go to the previous or next mark and stand still there, as the Studio does. A clip on the screen is left first. */
	async stepMark(dir: 1 | -1): Promise<void> {
		const t = await this.library.markTarget(dir)
		if (t === null) return
		if (this.onClip(this.state.status[this.resolve('selected')])) await this.goLive('selected')
		await this.command('selected', () => ({ cmd: 'seek', to: { t }, speed: 0 }))
	}

	/** The Clips page's PLAY/PAUSE: start the selected clip when it is not on the screen, else pause or resume it. */
	async clipPlayPause(): Promise<void> {
		const screen = this.resolve('selected')
		const status = await this.statusOf(screen)
		if (status && this.onClip(status) && this.library.isLoaded(status)) await this.playPause(screen)
		else await this.library.cueClip(true)
	}

	/** Play when paused, at the SPEED key's speed; pause otherwise. Without the socket the mode is unknown, so presses take turns. */
	async playPause(choice: ScreenChoice): Promise<void> {
		const screen = this.resolve(choice)
		// A clip player is asked now, so that the press cannot go on an old reading.
		if (this.onClip(this.state.status[screen])) {
			await this.readClipMode(screen)
			this.publish()
			this.log('info', `PLAY/PAUSE on a clip on ${screen.toUpperCase()}: it is ${this.clipMode[screen] ?? 'unknown'}`)
		}
		const mode = this.state.modes[screen]
		const play = mode ? mode === 'paused' : this.pausedByKey === screen
		this.pausedByKey = play ? null : screen
		await this.command(screen, () => (play ? { cmd: 'play', speed: this.library.speed } : { cmd: 'pause' }))
	}

	async command(choice: ScreenChoice, build: (status: ScreenStatus) => Record<string, unknown>): Promise<void> {
		await this.guard('Replay command', async () => {
			const screen = this.resolve(choice)
			const id = this.state.selectedId
			const status = await this.statusOf(screen)
			if (!id || !status) return
			const body = build(status)
			if (!this.socket?.isUp) return await this.api.command(id, screen, body)
			const { cmd, ...fields } = body
			await this.socket.command(String(cmd), { ...fields, screen })
		})
	}
}

runEntrypoint(OpenReplayInstance, [])
