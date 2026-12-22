import { combineRgb } from '@companion-module/base'

/** PGM red and PRV green are the Studio's own screen colours. */
export const C = {
	black: combineRgb(0, 0, 0),
	white: combineRgb(255, 255, 255),
	dark: combineRgb(34, 34, 34),
	grey: combineRgb(70, 70, 70),
	nav: combineRgb(0, 30, 80),
	pgm: combineRgb(220, 38, 38),
	prv: combineRgb(22, 163, 74),
	replay: combineRgb(120, 70, 0),
	live: combineRgb(0, 90, 120),
	// The Studio's timeline colours: marks amber, In red, Out light grey with dark text.
	mark: combineRgb(255, 197, 49),
	in: combineRgb(239, 75, 75),
	out: combineRgb(212, 216, 222),
	ink: combineRgb(21, 24, 28),
}
