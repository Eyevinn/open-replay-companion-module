import { SatProvider } from './sat.js'
import type { AudioTrack, Clip, Playlist } from './library.js'
import { screenIdOf, type ReplaySet, type Screen, type StatusReply } from './model.js'

export interface ApiConfig {
	apiUrl: string
	/** The service's `API_KEY`, when it has one: sent as `X-API-Key`. */
	apiKey?: string
	/** A Liivo Cloud personal access token, for an Open Replay hosted there: exchanged for a service token and sent as a bearer token. */
	pat?: string
}

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message)
	}
}

type Fetch = typeof fetch

const TIMEOUT_MS = 6000
/** A cut may take long when Open Replay is busy: it is sent and not waited for, so a longer wait costs the operator nothing. */
const CUT_TIMEOUT_MS = 20_000

/** A small client of the Open Replay API (`/api/v1`). No state: every call goes out when it is made. */
export class OpenReplayApi {
	constructor(
		private cfg: ApiConfig,
		private readonly doFetch: Fetch = fetch,
		private readonly sat: SatProvider = new SatProvider(doFetch),
	) {}

	setConfig(cfg: ApiConfig): void {
		this.cfg = cfg
	}

	private url(path: string): string {
		return `${this.cfg.apiUrl.trim().replace(/\/+$/, '')}${path}`
	}

	/** The headers that authenticate a call: the API key, and the bearer token when a Liivo access token is set. Throws an ApiError when the token is refused. */
	async authHeaders(): Promise<Record<string, string>> {
		const headers: Record<string, string> = {}
		if (this.cfg.apiKey) headers['x-api-key'] = this.cfg.apiKey
		if (this.cfg.pat) {
			try {
				const token = await this.sat.get(this.cfg.pat)
				if (token) headers['authorization'] = `Bearer ${token}`
			} catch (err) {
				throw new ApiError(err instanceof Error ? err.message : String(err), 401)
			}
		}
		return headers
	}

	/** The WebSocket address of a path on Open Replay (the replay's socket), with the headers to open it with. */
	async wsTarget(path: string): Promise<{ url: string; headers: Record<string, string> }> {
		return { url: this.url(path).replace(/^http/i, 'ws'), headers: await this.authHeaders() }
	}

	private async request<T>(method: string, path: string, body?: unknown, retried = false, timeoutMs = TIMEOUT_MS): Promise<T> {
		const headers = await this.authHeaders()
		headers['accept'] = 'application/json'
		if (body !== undefined) headers['content-type'] = 'application/json'
		let res: Response
		try {
			res = await this.doFetch(this.url(path), {
				method,
				headers,
				redirect: 'manual', // a hosted instance without a valid token redirects to a sign-in page: that is an error, not an answer
				...(body !== undefined ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(timeoutMs),
			})
		} catch (err) {
			throw new ApiError(`Could not reach Open Replay: ${err instanceof Error ? err.message : String(err)}`, 0)
		}
		const signedOut = res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)
		if (signedOut && this.cfg.pat && !retried) {
			this.sat.invalidate() // a token that was just refused: get a new one once
			return this.request<T>(method, path, body, true, timeoutMs)
		}
		if (signedOut) {
			throw new ApiError(this.cfg.pat ? 'Open Replay did not accept the access token.' : 'Open Replay asks for a sign-in. Enter a Liivo access token in the connection (a hosted Open Replay needs one), or the API key.', 401)
		}
		const text = await res.text()
		let json: unknown = null
		if (text) {
			try {
				json = JSON.parse(text)
			} catch {
				json = null
			}
		}
		if (!res.ok) {
			const e = (json as { error?: unknown } | null)?.error
			const msg = typeof e === 'string' ? e : e && typeof e === 'object' ? JSON.stringify(e).slice(0, 200) : `${res.status} ${res.statusText}`
			throw new ApiError(msg, res.status)
		}
		return json as T
	}

	/** Every replay set (a replay's cameras and name), saved or not. */
	replaySets(): Promise<ReplaySet[]> {
		return this.request<ReplaySet[]>('GET', '/api/v1/replay-sets')
	}

	/** The ids of the replays that run on Strom now, in one call. */
	async running(): Promise<string[]> {
		return (await this.request<{ groups: string[] }>('GET', '/api/v1/playback/running')).groups
	}

	/** One screen of a replay: whether it runs, its cameras and what its bus shows. */
	status(replayId: string, screen: Screen): Promise<StatusReply> {
		return this.request<StatusReply>('GET', `/api/v1/groups/${encodeURIComponent(screenIdOf(replayId, screen))}/playback`)
	}

	/** Cut a camera (its input index in the replay's group) to the screen's bus: PGM's program, PRV's preview. */
	async cut(replayId: string, screen: Screen, input: number): Promise<void> {
		await this.request('PUT', `/api/v1/groups/${encodeURIComponent(screenIdOf(replayId, screen))}/playback/program`, { source: input }, false, CUT_TIMEOUT_MS)
	}

	/** A transport command (play, pause, live, seek, ...) to the player on the screen's bus: the fallback for the socket. */
	async command(replayId: string, screen: Screen, cmd: Record<string, unknown>): Promise<void> {
		await this.request('POST', `/api/v1/groups/${encodeURIComponent(screenIdOf(replayId, screen))}/playback/command`, cmd, false, CUT_TIMEOUT_MS)
	}

	/** Take: what is on PRV goes on air and what was on air goes to PRV. The fallback for the socket. */
	async take(replayId: string): Promise<void> {
		await this.request('POST', `/api/v1/replay-sets/${encodeURIComponent(replayId)}/take`, undefined, false, CUT_TIMEOUT_MS)
	}

	/** Make a screen the active one for every client of the replay (it moves the strip too): the fallback for the socket. */
	async setActiveScreen(replayId: string, screen: Screen): Promise<void> {
		await this.request('PUT', `/api/v1/replay-sets/${encodeURIComponent(replayId)}/active-screen`, { screen })
	}

	/** Strom's replay state through Open Replay, as the Studio reads it: where a player is and the live edge. */
	replayState(stromPath: string, flowId: string, group: string): Promise<Record<string, unknown>> {
		return this.request('GET', `${stromPath}/api/replay/${encodeURIComponent(flowId)}/${encodeURIComponent(group)}/state`)
	}

	clips(replayId: string): Promise<Clip[]> {
		return this.request('GET', `/api/v1/clips?limit=1000&groupId=${encodeURIComponent(replayId)}`)
	}

	playlists(replayId: string): Promise<Playlist[]> {
		return this.request('GET', `/api/v1/playlists?limit=1000&groupId=${encodeURIComponent(replayId)}`)
	}

	createClip(body: Record<string, unknown>): Promise<Clip> {
		return this.request('POST', '/api/v1/clips', body)
	}

	async updateClip(id: string, body: Record<string, unknown>): Promise<void> {
		await this.request('PATCH', `/api/v1/clips/${encodeURIComponent(id)}`, body)
	}

	/** The tags of a replay's clips, by name. */
	tags(groupId: string): Promise<Array<{ name: string }>> {
		return this.request('GET', `/api/v1/groups/${encodeURIComponent(groupId)}/tags`)
	}

	/** The recorded cameras of a store, with their audio tracks. */
	streams(connectionId?: string): Promise<Array<{ id: string; channels?: AudioTrack[] }>> {
		return this.request('GET', `/api/v1/streams${connectionId && connectionId !== 'default' ? `?connection=${encodeURIComponent(connectionId)}` : ''}`)
	}

	/** A replay command straight to one of Strom's players, through Open Replay, as the Studio sends them. */
	async playerCommand(stromPath: string, flowId: string, group: string, body: Record<string, unknown>): Promise<void> {
		await this.request('POST', `${stromPath}/api/replay/${encodeURIComponent(flowId)}/${encodeURIComponent(group)}/command`, body)
	}

	/** Delete a clip. Open Replay takes it out of the playlists too, and refuses while a playlist is playing it. */
	async deleteClip(id: string): Promise<void> {
		await this.request('DELETE', `/api/v1/clips/${encodeURIComponent(id)}`)
	}

	marks(groupId: string): Promise<Array<{ t: string }>> {
		return this.request('GET', `/api/v1/marks?limit=1000&groupId=${encodeURIComponent(groupId)}`)
	}

	async createMark(body: Record<string, unknown>): Promise<void> {
		await this.request('POST', '/api/v1/marks', body)
	}

	createPlaylist(body: Record<string, unknown>): Promise<Playlist> {
		return this.request('POST', '/api/v1/playlists', body)
	}

	async updatePlaylist(id: string, body: Record<string, unknown>): Promise<void> {
		await this.request('PATCH', `/api/v1/playlists/${encodeURIComponent(id)}`, body)
	}

	private playback(screenId: string, what: string): string {
		return `/api/v1/groups/${encodeURIComponent(screenId)}/playback/${what}`
	}

	/** Put a clip on the screen, held on its first frame or playing. */
	async cueClip(screenId: string, body: Record<string, unknown>): Promise<void> {
		await this.request('PUT', this.playback(screenId, 'clip'), body, false, CUT_TIMEOUT_MS)
	}

	/** Take the clip off the screen's clip player. Open Replay refuses (409) while a playlist plays there. */
	async clearClip(screenId: string): Promise<void> {
		await this.request('DELETE', this.playback(screenId, 'clip'), undefined, false, CUT_TIMEOUT_MS)
	}

	async playPlaylist(screenId: string, body: Record<string, unknown>): Promise<void> {
		await this.request('PUT', this.playback(screenId, 'playlist'), body, false, CUT_TIMEOUT_MS)
	}

	async stopPlaylist(screenId: string): Promise<void> {
		await this.request('DELETE', this.playback(screenId, 'playlist'), undefined, false, CUT_TIMEOUT_MS)
	}

	async playlistCommand(screenId: string, path: 'pause' | 'resume' | 'next'): Promise<void> {
		await this.request('POST', this.playback(screenId, `playlist/${path}`), undefined, false, CUT_TIMEOUT_MS)
	}
}
