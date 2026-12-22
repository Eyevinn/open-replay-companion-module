import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Library } from '../src/library.ts'

const status = {
	running: true as const,
	flowId: 'f',
	state: 'playing',
	group: 'studio-r',
	stromPath: '/api/v1/strom',
	onAir: 'a' as const,
	side: 'a' as const,
	cameras: [{ index: 0, label: 'Cam 1', flowId: 's1', key: 'k1' }],
	mixer: { program: 0 },
	liveMarginMs: null,
}

function setup() {
	const calls: unknown[][] = []
	let at = '5000000000'
	const playlists = [{ id: 'playlist:1', rev: '1', name: 'Playlist 1', autoPlay: false, endAction: 'freeze', items: [{ entryId: 'e1', clipId: 'clip:1' }] }]
	let clips: unknown[] = []
	const api = new Proxy(
		{},
		{
			get: (_t, name: string) => async (...args: unknown[]) => {
				calls.push([name, ...args])
				if (name === 'replayState') return { motion: { cursor: { at: { t: at, utc: '2026-01-01T12:00:00Z' } } }, range: { live_edge: { t: '20000000000', utc: null } } }
				if (name === 'clips') return clips
				if (name === 'playlists') return playlists
				if (name === 'streams') return [{ id: 's1', channels: [{ index: 0, label: 'Ambient' }, { index: 1, label: 'SRC', name: 'Commentary' }] }]
				if (name === 'marks') return [{ t: '9000000000' }, { t: '2000000000' }, { t: '5100000000' }]
				if (name === 'tags') return [{ name: 'goal' }, { name: 'foul' }]
				if (name === 'createClip') return { id: 'clip:9', number: 9 }
				return undefined
			},
		},
	)
	const warnings: string[] = []
	let time = 1000
	const lib = new Library(
		{ api: () => api as never, selected: async () => ({ replayId: 'r', screen: 'prv', status }), log: (l, m) => void (l === 'warn' && warnings.push(m)), changed: () => {} },
		() => time,
	)
	lib.reset('r')
	const of = (name: string) => calls.filter((c) => c[0] === name)
	return { lib, of, warnings, moveTo: (t: string) => (at = t), later: (ms: number) => (time += ms), setClips: (c: unknown[]) => (clips = c) }
}

test('In and Out save a clip of the camera on the screen and name it by its number', async () => {
	const s = setup()
	await s.lib.setIn()
	s.moveTo('8000000000')
	await s.lib.setOut()
	assert.deepEqual(s.of('createClip')[0]?.[1], { groupId: 'r', name: 'Clip', streamId: 's1', cameraKey: 'k1', inT: '5000000000', outT: '8000000000', speed: 1, utcMs: Date.parse('2026-01-01T12:00:00Z') })
	assert.deepEqual(s.of('updateClip')[0]?.slice(1), ['clip:9', { name: 'Clip 9' }])
	assert.equal(s.lib.inPoint, null)
})

test('Out before In is refused and keeps the In point', async () => {
	const s = setup()
	await s.lib.setIn()
	s.moveTo('4000000000')
	await s.lib.setOut()
	assert.equal(s.of('createClip').length, 0)
	assert.match(s.warnings[0]!, /after In/)
	assert.ok(s.lib.inPoint)
})

test('Clip last 10 s ends at the live edge', async () => {
	const s = setup()
	await s.lib.clipLast(10)
	const body = s.of('createClip')[0]?.[1] as { inT: string; outT: string }
	assert.deepEqual([body.inT, body.outT], ['10000000000', '20000000000'])
})

test('a clip is played on the selected screen, at the panel speed when one is chosen', async () => {
	const s = setup()
	s.lib.clipId = 'clip:1'
	s.lib.cycleSpeed()
	await s.lib.cueClip(true)
	assert.deepEqual(s.of('cueClip')[0]?.slice(1), ['r-prv', { clipId: 'clip:1', play: true, program: true, speed: 0.5, endAction: 'freeze' }])
})

test('adding a clip keeps the entries that are there', async () => {
	const s = setup()
	s.setClips([{ id: 'clip:2', number: 2, name: 'Clip 2', streamId: 's1', inT: '1', outT: '2' }])
	await s.lib.refresh()
	s.lib.selectClip(1)
	await s.lib.addToPlaylist()
	assert.deepEqual(s.of('updatePlaylist')[0]?.[2], { items: [{ entryId: 'e1', clipId: 'clip:1' }, { clipId: 'clip:2' }], rev: '1' })
})

test('remove needs a second press on the same entry within three seconds', async () => {
	const s = setup()
	await s.lib.refresh()
	await s.lib.removeEntry()
	s.later(4000)
	await s.lib.removeEntry()
	assert.equal(s.of('updatePlaylist').length, 0)
	await s.lib.removeEntry()
	assert.deepEqual(s.of('updatePlaylist')[0]?.[2], { items: [], rev: '1' })
})

test('the Clips page lists clips by tag, and a press shows one clip with its playlists and tags', async () => {
	const { lib: library, of, setClips } = setup()
	setClips([
		{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000', tags: ['goal'] },
		{ id: 'clip:2', rev: 'r2', number: 2, name: 'Clip 2', streamId: 's1', inT: '0', outT: '1000000000' },
	])
	library.reset('r')
	await library.refresh()
	const kinds = (from: number, count: number) => Array.from({ length: count }, (_, i) => library.clipsKey(from + i).kind)
	assert.deepEqual(kinds(1, 3), ['tag', 'tag', 'none'])
	assert.deepEqual(kinds(9, 3), ['clip', 'clip', 'none'])
	assert.deepEqual(kinds(23, 2), ['newer', 'older'])

	await library.pressClipsKey(1)
	assert.equal(library.tagFilter, 'goal')
	assert.deepEqual(kinds(9, 2), ['clip', 'none'])

	await library.pressClipsKey(9)
	assert.deepEqual(kinds(1, 4), ['back', 'cue', 'play_pause', 'speed'])
	assert.deepEqual(kinds(9, 7), ['add', 'none', 'none', 'none', 'none', 'none', 'new_list'])
	assert.deepEqual(library.clipsKey(17), { kind: 'clip_tag', name: 'goal', on: true })

	await library.pressClipsKey(18)
	assert.deepEqual(of('updateClip')[0], ['updateClip', 'clip:1', { tags: ['goal', 'foul'], rev: 'r1' }])

	// Already in the playlist: nothing is sent.
	await library.pressClipsKey(9)
	assert.equal(of('updatePlaylist').length, 0)

	await library.pressClipsKey(1)
	assert.equal(library.viewing, false)
})

test('the clip view has a key per audio track, and a press turns it off on the clip', async () => {
	const { lib: library, of, setClips } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000' }])
	library.reset('r')
	await library.refresh()
	await library.pressClipsKey(9)
	assert.deepEqual(library.clipsKey(5), { kind: 'track', index: 0, name: 'Ambient', on: true })
	assert.deepEqual(library.clipsKey(6), { kind: 'track', index: 1, name: 'Commentary', on: true })
	assert.equal(library.clipsKey(7).kind, 'none')
	await library.pressClipsKey(6)
	assert.deepEqual(of('updateClip')[0], ['updateClip', 'clip:1', { audioChannels: [0], rev: 'r1' }])
	// The clip is not on the screen: nothing goes to the player.
	assert.equal(of('playerCommand').length, 0)
})

test('opening a clip takes its saved speed, and leaving it gives the SPEED key back', async () => {
	const { lib: library, of, setClips } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000', speed: 0.5 }])
	library.reset('r')
	await library.refresh()
	await library.pressClipsKey(9)
	assert.equal(library.speed, 0.5)
	library.cycleSpeed()
	assert.equal(library.speed, 0.25)
	await new Promise((r) => setTimeout(r, 10))
	assert.deepEqual(of('updateClip')[0], ['updateClip', 'clip:1', { speed: 0.25 }])
	await library.pressClipsKey(1)
	assert.equal(library.speed, 1)
})

test('DELETE has to be held for a second: letting go earlier keeps the clip', async () => {
	const { lib: library, of, setClips, later } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000' }])
	library.reset('r')
	await library.refresh()
	await library.pressClipsKey(9)
	const tick = () => new Promise((r) => setTimeout(r, 150))

	await library.pressClipsKey(24)
	later(500)
	assert.deepEqual(library.clipsKey(24), { kind: 'delete', held: 0.5 })
	library.releaseDelete()
	await tick()
	assert.equal(of('deleteClip').length, 0)

	await library.pressClipsKey(24)
	later(1000)
	await tick()
	assert.deepEqual(of('deleteClip')[0], ['deleteClip', 'clip:1'])
	assert.equal(library.viewing, false)
})

test('stepping goes to the mark before or after the player, passing over one it stands on', async () => {
	const { lib: library, warnings, moveTo } = setup()
	moveTo('5000000000')
	assert.equal(await library.markTarget(-1), '2000000000')
	assert.equal(await library.markTarget(1), '9000000000')
	moveTo('9000000000')
	assert.equal(await library.markTarget(1), null)
	assert.equal(warnings.length, 1)
})

test('the Play lists page lists the playlists, and a press opens one with its entries', async () => {
	const { lib: library, setClips } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000' }])
	library.reset('r')
	await library.refresh()
	assert.equal(library.listsKey(1).kind, 'playlist')
	assert.deepEqual([library.listsKey(2).kind, library.listsKey(22).kind], ['none', 'new_list'])
	await library.pressListsKey(1)
	assert.deepEqual([library.listsKey(1).kind, library.listsKey(2).kind, library.listsKey(24).kind], ['back', 'cue', 'remove'])
	assert.deepEqual(library.listsKey(9), { kind: 'entry', index: 0, name: 'Clip 1', state: '', selected: true })
	await library.pressListsKey(1)
	assert.equal(library.listViewing, false)
})

test('CLIP END goes with the cue, CUE sits before PLAY LIST, and REMOVE has to be held', async () => {
	const { lib: library, of, setClips, later } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '0', outT: '1000000000' }])
	library.reset('r')
	await library.refresh()
	library.cycleClipEnd()
	await library.pressClipsKey(9)
	await library.pressClipsKey(2)
	assert.equal((of('cueClip')[0]?.[2] as { endAction: string }).endAction, 'loop')

	await library.pressListsKey(1)
	assert.deepEqual([library.listsKey(2).kind, library.listsKey(3).kind], ['cue', 'play'])
	await library.pressListsKey(24)
	later(1000)
	await new Promise((r) => setTimeout(r, 150))
	assert.deepEqual(of('updatePlaylist')[0], ['updatePlaylist', 'playlist:1', { items: [], rev: '1' }])
})

test('a new clip is saved at the SPEED key\'s speed', async () => {
	const { lib: library, of } = setup()
	library.reset('r')
	library.cycleSpeed()
	await library.clipLast(10)
	assert.equal((of('createClip')[0]?.[1] as { speed: number }).speed, 0.5)
})

test('CLIP works while a clip is on the screen: it takes the camera that was there before', async () => {
	const { lib: library, of, warnings } = setup()
	library.reset('r')
	status.mixer.program = 1
	try {
		await library.clipLast(10)
	} finally {
		status.mixer.program = 0
	}
	assert.equal(warnings.length, 0)
	assert.equal((of('createClip')[0]?.[1] as { streamId: string }).streamId, 's1')
	assert.equal(of('replayState')[0]?.[3], 'studio-r')
})

test('a clip on a screen is traced to its camera by the cue In', async () => {
	const { lib: library, setClips } = setup()
	setClips([{ id: 'clip:1', rev: 'r1', number: 1, name: 'Clip 1', streamId: 's1', inT: '7', outT: '9' }])
	library.reset('r')
	await library.refresh()
	assert.equal(library.cameraOfCue(status, '7'), 0)
	assert.equal(library.cameraOfCue(status, '8'), null)
})
