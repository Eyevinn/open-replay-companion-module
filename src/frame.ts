/**
 * A coloured frame for a key, as a 72 x 72 PNG with nothing in the middle. Companion's buttons have no border of their own, so the keys that
 * move playback get this image, in the colour of the screen they act on.
 */
import { crc32, deflateSync } from 'node:zlib'

const SIZE = 72
const THICKNESS = 3
const made = new Map<number, string>()

function chunk(type: string, data: Buffer): Buffer {
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
	const out = Buffer.alloc(body.length + 8)
	out.writeUInt32BE(data.length, 0)
	body.copy(out, 4)
	out.writeUInt32BE(crc32(body), body.length + 4)
	return out
}

/** `rgb` as Companion's colours are: 0xRRGGBB. */
export function framePng(rgb: number): string {
	const known = made.get(rgb)
	if (known) return known
	const header = Buffer.alloc(13)
	header.writeUInt32BE(SIZE, 0)
	header.writeUInt32BE(SIZE, 4)
	header.set([8, 6, 0, 0, 0], 8) // 8 bits, RGBA
	// Each row is a filter byte (none) and its pixels; what stays zero is transparent.
	const rows = Buffer.alloc(SIZE * (1 + SIZE * 4))
	for (let y = 0; y < SIZE; y++)
		for (let x = 0; x < SIZE; x++)
			if (x < THICKNESS || y < THICKNESS || x >= SIZE - THICKNESS || y >= SIZE - THICKNESS)
				rows.set([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, 255], y * (1 + SIZE * 4) + 1 + x * 4)
	const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
	made.set(rgb, png)
	return png
}
