/**
 * The platform's service access token (SAT) for an Open Replay hosted on Liivo Cloud.
 *
 * A hosted instance is closed to anyone without a token: without one it answers with a redirect to a sign-in page.
 * The module exchanges the user's personal access token (PAT) for a short-lived SAT, keeps it, and renews it
 * five minutes before it ends. Without a PAT (a local or self-hosted Open Replay) there is no token and nothing is sent.
 */

export const TOKEN_URL = 'https://token.svc.prod.osaas.io/servicetoken'
export const SERVICE_ID = 'eyevinn-open-replay'
const REFRESH_BUFFER_MS = 5 * 60 * 1000

interface Cached {
	pat: string
	token: string
	expiresAt: number
}

type Fetch = typeof fetch

export class SatProvider {
	private cache: Cached | null = null

	constructor(private readonly doFetch: Fetch = fetch) {}

	/** A valid token for the PAT, or undefined when there is no PAT. Throws when the exchange fails (a wrong PAT, no network). */
	async get(pat: string | undefined, now: number = Date.now()): Promise<string | undefined> {
		if (!pat) return undefined
		if (this.cache && this.cache.pat === pat && now < this.cache.expiresAt - REFRESH_BUFFER_MS) return this.cache.token
		const res = await this.doFetch(TOKEN_URL, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json', 'x-pat-jwt': `Bearer ${pat}` },
			body: JSON.stringify({ serviceId: SERVICE_ID }),
			signal: AbortSignal.timeout(8000),
		})
		if (!res.ok) throw new Error(`The token service refused the access token (${res.status}). Check the access token in the connection.`)
		const data = (await res.json()) as { token?: string; expiry?: number }
		if (!data.token || typeof data.expiry !== 'number') throw new Error('The token service gave no token.')
		this.cache = { pat, token: data.token, expiresAt: data.expiry * 1000 }
		return data.token
	}

	/** Forget the token, after the service did not accept it. */
	invalidate(): void {
		this.cache = null
	}
}
