import { SatProvider } from './sat.js'
import { commandPath, switcherPropertiesPath, screenIdOf, type ReplaySet, type Screen, type ScreenStatus, type StatusReply } from './model.js'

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

	/** The WebSocket address of a path on Open Replay (for example Strom's, which Open Replay proxies), with the headers to open it with. */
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

	/** A command to Strom's replay player of the screen's group (Strom's replay API v3), through Open Replay's Strom proxy. */
	async command(status: ScreenStatus, cmd: Record<string, unknown>): Promise<void> {
		await this.request('POST', commandPath(status), { ...cmd, client_ref: `companion-${Date.now().toString(36)}` })
	}

	/** The strip set of the replay's switcher now (0 is group a, 1 is group b), or null when Strom does not say: which screen the Studio has active. */
	async stripSet(status: ScreenStatus): Promise<number | null> {
		const body = await this.request<{ properties?: Record<string, unknown> }>('GET', switcherPropertiesPath(status))
		const v = body?.properties?.['strip_set']
		const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
		return Number.isInteger(n) ? n : null
	}

	/** Move the replay's strip to the group of a screen, as the Studio does when its active screen changes. */
	async moveStrip(replayId: string, screen: Screen): Promise<void> {
		await this.request('PUT', `/api/v1/replay-sets/${encodeURIComponent(replayId)}/strip`, { screen })
	}
}
