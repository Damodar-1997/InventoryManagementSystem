import type { Translate } from '@ims/shared'
import type { AccentChoice, Look, StyleChoice, TextChoice } from './theme'

/** The English names of the look choices (translated where they are shown). */
export const accentNames: Record<AccentChoice, string> = { blue: 'Blue', green: 'Green', orange: 'Orange', purple: 'Purple' }
export const textNames: Record<TextChoice, string> = { normal: 'Normal', large: 'Large', larger: 'Larger' }
/** The five styles (the website has the same ones). */
export const styleNames: Record<StyleChoice, { name: string; hint: string }> = {
  flat: { name: 'Flat', hint: 'Plain and clear' },
  soft: { name: 'Soft', hint: 'Raised, soft shadows' },
  glass: { name: 'Glass', hint: 'See-through cards' },
  liquid: { name: 'Liquid glass', hint: 'Clear glass, bright edges' },
  bento: { name: 'Bento', hint: 'Rounded tile grid' },
}

/** "Glass · Blue · Normal": the look in a few words, for the row on More. */
export function lookSummary(t: Translate, look: Look): string {
  return `${t(styleNames[look.style].name)} · ${t(accentNames[look.accent])} · ${t(textNames[look.text])}`
}
