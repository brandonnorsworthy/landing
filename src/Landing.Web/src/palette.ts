/** The fixed palette (keys match Palette.Keys on the server). */
export const PALETTE = ['terra', 'amber', 'moss', 'teal', 'plum', 'rose', 'sky', 'clay'] as const
export type PaletteKey = (typeof PALETTE)[number]
