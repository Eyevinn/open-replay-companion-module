import { InstanceBase, InstanceStatus, runEntrypoint, type SomeCompanionConfigField } from '@companion-module/base'
import { getActionDefinitions, type ScreenChoice } from './actions.js'
import { ApiError, OpenReplayApi } from './api.js'
import { getFeedbackDefinitions } from './feedbacks.js'
import { LiveSocket, behindText, modeOf, parseReplayState, parseSwitcherChange, type ReplayMotion } from './live.js'
import { activeReplays, cameraOf, liveCommand, localInput, replayCommand, screenOfStrip, type Mode, type ReplaySet, type Screen, type ScreenStatus, SCREENS } from './model.js'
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
	/** Live, playing or paused, from each screen's replay WebSocket. Null until it has said. */
	modes: Record<Screen, Mode | null>
}

const LIST_POLL_MS = 5_000
const STATUS_POLL_MS = 1_500
/** While Strom's event WebSocket is up, the status is read this seldom: only as a check on the events. */
const STATUS_CHECK_MS = 10_000
/** How long after an event the status is read once, to confirm it. */
const RECHECK_MS = 300

const none = <T,>(v: T): Record<Screen, T> => ({ pgm: v, prv: v })

class OpenReplayInstance extends InstanceBase<ModuleConfig> {
	private config: ModuleConfig = { apiUrl: 'http://localhost:3000' }
	private api = new OpenReplayApi({ apiUrl: this.config.apiUrl })
	private listTimer: ReturnType<typeof setInterval> | null = null
	private statusTimer: ReturnType<typeof setInterval> | null = null
	private lastError = ''

	state: ModuleState = { replays: [], selectedId: null, screen: 'pgm', status: none(null), modes: none(null) }
	private motion: Record<Screen, ReplayMotion | null> = none(null)
	private events: LiveSocket | null = null
	private replaySockets: Record<Screen, LiveSocket | null> = none(null)
	private socketKey = ''
	private lastStatusAt = 0
	/** A read that is still on its way: a slow Open Replay must not get a new one on top of it. */
	private listBusy = false
	private statusBusy = false
	private statusAgain = false
	private recheckTimer: ReturnType<typeof setTimeout> | undefined
	/** The camera the last event put on each screen, to compare with what Open Replay says afterwards. */
	private eventCamera: Record<Screen, number | null> = none(null)
	private sawEvent = false
	/** The strip set Strom has now: 0 is group a, 1 is group b. It says which screen the Studio has active. */
	private stripSet: number | null = null
	/** After the module moved the strip itself, Strom's own report of the old strip set is not taken as the Studio's choice for a moment. */
	private holdStripUntil = 0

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
				live: (screen) => this.command(screen, (st) => liveCommand(st)),
				pause: (screen) => this.command(screen, () => ({ cmd: 'pause' })),
				play: (screen, speed) => this.command(screen, () => ({ cmd: 'play', speed })),
			}),
		)
		this.setFeedbackDefinitions(getFeedbackDefinitions(() => this.state))
		this.setPresetDefinitions(getPresets())
		this.publish()
		this.updateStatus(InstanceStatus.Connecting, 'Loading replays')
		this.startPolling()
	}

	async destroy(): Promise<void> {
		this.stopPolling()
		this.closeSockets()
	}

	async configUpdated(config: ModuleConfig): Promise<void> {
		this.config = config
		this.api.setConfig(config)
		this.stopPolling()
		this.closeSockets()
		this.state = { replays: [], selectedId: null, screen: this.state.screen, status: none(null), modes: none(null) }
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
	}

	private stopPolling(): void {
		if (this.listTimer) clearInterval(this.listTimer)
		if (this.statusTimer) clearInterval(this.statusTimer)
		this.listTimer = this.statusTimer = null
	}

	private failed(err: unknown): void {
		const msg = err instanceof Error ? err.message : String(err)
		if (msg !== this.lastError) this.log('warn', msg)
		this.lastError = msg
		this.updateStatus(err instanceof ApiError && err.status === 401 ? InstanceStatus.AuthenticationFailure : InstanceStatus.ConnectionFailure, msg.slice(0, 120))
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
			this.updateStatus(InstanceStatus.Ok)
			this.publish()
		} catch (err) {
			this.failed(err)
		} finally {
			this.listBusy = false
		}
	}

	/** Read both screens of the selected replay. With the event WebSocket up the poll only checks now and then, unless `force`. */
	private async refreshStatus(force = false): Promise<void> {
		const id = this.state.selectedId
		if (!id) return
		if (!force && this.events?.isUp && Date.now() - this.lastStatusAt < STATUS_CHECK_MS) return
		if (this.statusBusy) {
			if (force) this.statusAgain = true // read again as soon as the one on its way is done
			return
		}
		this.statusBusy = true
		try {
			const [pgm, prv] = await Promise.all(SCREENS.map((s) => this.api.status(id, s)))
			if (this.state.selectedId !== id) return // changed while the answers were on their way
			this.lastStatusAt = Date.now()
			const next = { pgm: pgm?.running ? pgm : null, prv: prv?.running ? prv : null }
			for (const screen of SCREENS) {
				const said = this.eventCamera[screen]
				const got = next[screen]?.mixer.program ?? null
				if (said !== null && next[screen]) {
					if (said === got) this.log('debug', `${screen.toUpperCase()}: the event and Open Replay agree on camera index ${got}`)
					else this.log('warn', `${screen.toUpperCase()}: Strom's event put camera index ${said} on the bus, but Open Replay says ${got === null ? 'none' : got}`)
				}
				this.eventCamera[screen] = null
			}
			this.state.status = next
			this.publish()
			this.syncSockets()
			if (this.stripSet === null || !this.events?.isUp) void this.readStrip()
			else this.applyStrip()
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

	// -- the WebSockets ----------------------------------------------------

	/** Make the screen the buttons act on the one the Studio has active, which Strom shows by where the strip is. */
	private applyStrip(): void {
		if (Date.now() < this.holdStripUntil) return
		const { pgm, prv } = this.state.status
		const screen = screenOfStrip(this.stripSet, pgm?.side ?? null, prv?.side ?? null)
		if (!screen || screen === this.state.screen) return
		this.log('info', `The Studio's active screen is ${screen.toUpperCase()}: the buttons follow it.`)
		this.state.screen = screen
		this.publish()
	}

	/** Read the strip set over HTTP: at the start, and as a check while the event socket is down. */
	private async readStrip(): Promise<void> {
		const st = this.state.status.pgm ?? this.state.status.prv
		if (!st) return
		try {
			const n = await this.api.stripSet(st)
			if (this.state.status.pgm === null && this.state.status.prv === null) return
			this.stripSet = n
			this.applyStrip()
		} catch (err) {
			this.log('debug', `Could not read the strip set: ${err instanceof Error ? err.message : String(err)}`)
		}
	}

	private closeSockets(): void {
		this.events?.close()
		for (const s of SCREENS) this.replaySockets[s]?.close()
		this.events = null
		this.replaySockets = none(null)
		this.socketKey = ''
		clearTimeout(this.recheckTimer)
		this.motion = none(null)
		this.state.modes = none(null)
		this.sawEvent = false
		this.eventCamera = none(null)
		this.stripSet = null
	}

	/** Keep the sockets for the selected replay: one for Strom's events and one per screen's replay group. Reopened when the replay, its flow or its groups change. */
	private syncSockets(): void {
		const { pgm, prv } = this.state.status
		const any = pgm ?? prv
		const key = this.state.selectedId && any ? [this.state.selectedId, any.flowId, any.stromPath, pgm?.group ?? '', prv?.group ?? ''].join('|') : ''
		if (key === this.socketKey) return
		this.closeSockets()
		this.socketKey = key
		if (!key || !any) return
		const stromPath = any.stromPath.replace(/\/+$/, '')
		this.events = new LiveSocket({
			target: () => this.api.wsTarget(`${stromPath}/api/ws`),
			onMessage: (data) => this.onStromEvent(data),
			onUp: () => {
				this.log('info', 'Strom event WebSocket connected: camera changes now arrive at once.')
				this.publish()
				void this.refreshStatus(true)
			},
			onDown: (reason) => {
				this.log('warn', `Strom event WebSocket lost (${reason}); reading the cameras by polling again.`)
				this.publish()
			},
		})
		this.events.start()
		for (const screen of SCREENS) {
			const st = this.state.status[screen]
			if (!st) continue
			const path = `${stromPath}/api/replay/${encodeURIComponent(st.flowId)}/${encodeURIComponent(st.group)}/ws?state_ms=250`
			const socket = new LiveSocket({
				target: () => this.api.wsTarget(path),
				onMessage: (data) => this.onReplayState(screen, data),
				onUp: () => this.log('info', `${screen.toUpperCase()}: replay WebSocket connected.`),
				onDown: (reason) => {
					this.motion[screen] = null
					this.state.modes[screen] = null
					this.publish()
					this.log('warn', `${screen.toUpperCase()}: replay WebSocket lost (${reason}).`)
				},
			})
			this.replaySockets[screen] = socket
			socket.start()
		}
	}

	/** A cut of the strip switcher in the selected replay's flow: PGM is `program`, PRV is `preview`. */
	private onStromEvent(raw: string): void {
		const change = parseSwitcherChange(raw)
		if (!change) return
		const { pgm, prv } = this.state.status
		const flowId = (pgm ?? prv)?.flowId
		if (!flowId || change.flowId !== flowId) return
		if (change.property === 'strip_set') {
			// The strip moved: the Studio changed its active screen, or a Take moved the roles. Follow it, and read the screens again, as their groups may have swapped.
			this.stripSet = change.value
			this.applyStrip()
			clearTimeout(this.recheckTimer)
			this.recheckTimer = setTimeout(() => void this.refreshStatus(true), RECHECK_MS)
			return
		}
		const screen: Screen = change.property === 'program' ? 'pgm' : 'prv'
		const st = this.state.status[screen]
		const local = st ? localInput(st.side, change.value, st.cameras.length) : null
		this.log('debug', `Strom event: ${change.property} is now switcher input ${change.value} (element ${change.elementId}), camera index here ${local ?? 'none (the other group)'}`)
		if (!this.sawEvent) {
			this.sawEvent = true
			this.log('info', `First cut event from Strom: ${change.property} = input ${change.value} on element ${change.elementId}.`)
		}
		if (st && local !== null) {
			this.state.status[screen] = { ...st, mixer: { ...st.mixer, program: local } }
			this.eventCamera[screen] = local
			this.publish()
		}
		// An input of the other group means the roles changed (a Take): read the screens again. Otherwise read once to confirm the event.
		clearTimeout(this.recheckTimer)
		this.recheckTimer = setTimeout(() => void this.refreshStatus(true), RECHECK_MS)
	}

	private onReplayState(screen: Screen, raw: string): void {
		const motion = parseReplayState(raw)
		if (!motion) return
		const before = this.state.modes[screen]
		const beforeText = this.motion[screen] ? behindText(before, this.motion[screen]!.behindLiveMs) : ''
		this.motion[screen] = motion
		const mode = modeOf(motion)
		this.state.modes[screen] = mode
		if (before === null && mode !== null) this.log('info', `${screen.toUpperCase()}: first state: live=${motion.live}, speed=${motion.speed}, behind live=${motion.behindLiveMs} ms, ready=${motion.ready}`)
		if (mode !== before || behindText(mode, motion.behindLiveMs) !== beforeText) this.publish()
	}

	private publish(): void {
		const s = this.state
		const selected = s.replays.find((r) => r.id === s.selectedId) ?? null
		const behind = { pgm: behindText(s.modes.pgm, this.motion.pgm?.behindLiveMs ?? null), prv: behindText(s.modes.prv, this.motion.prv?.behindLiveMs ?? null) }
		this.setVariableValues(variableValues(s.replays, selected, s.screen, s.status[s.screen], { modes: s.modes, behind, push: !!this.events?.isUp }))
		this.checkFeedbacks('replay_slot', 'selected_replay', 'screen_selected', 'camera_label', 'camera_on_bus', 'mode_is')
	}

	// -- what the buttons do ---------------------------------------------

	selectSlot(slot: number): void {
		const replay = this.state.replays[slot - 1]
		if (!replay) return
		this.state.selectedId = replay.id
		this.state.status = none(null)
		this.closeSockets()
		this.publish()
		void this.refreshStatus(true)
	}

	back(): void {
		this.state.selectedId = null
		this.state.status = none(null)
		this.closeSockets()
		this.publish()
	}

	/** The PGM / PRV buttons. The strip is moved with it, as the Studio does, so that the Studio's strip and the buttons agree. */
	selectScreen(screen: Screen): void {
		this.state.screen = screen
		this.holdStripUntil = Date.now() + 4_000
		this.publish()
		const id = this.state.selectedId
		if (!id) return
		this.api.moveStrip(id, screen).catch((err: unknown) => this.log('warn', `Could not move the strip to ${screen.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`))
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
			// Sent, not waited for: an Open Replay that is slow must not make the button press fail. Strom's event shows the cut as soon as it happens.
			void this.api
				.cut(id, screen, cam.index)
				.then(() => {
					const st = this.state.status[screen]
					if (this.state.selectedId === id && st) {
						this.state.status[screen] = { ...st, mixer: { ...st.mixer, program: cam.index } }
						this.publish()
					}
					void this.refreshStatus(true)
				})
				.catch((err: unknown) => this.log('warn', `Cut camera ${camera} on ${screen.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`))
		})
	}

	async command(choice: ScreenChoice, build: (status: ScreenStatus) => Record<string, unknown>): Promise<void> {
		await this.guard('Replay command', async () => {
			const status = await this.statusOf(this.resolve(choice))
			if (!status) return
			await this.api.command(status, build(status))
		})
	}
}

runEntrypoint(OpenReplayInstance, [])
