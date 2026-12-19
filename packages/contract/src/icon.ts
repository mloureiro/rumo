export const PHOSPHOR_PREFIX = 'ph:';
export const MAX_EMOJI_ICON_LENGTH = 32;
export const MAX_PHOSPHOR_NAME_LENGTH = 64;

export type IconValue =
  | { readonly kind: 'emoji'; readonly emoji: string }
  | { readonly kind: 'phosphor'; readonly name: string }
  | { readonly kind: 'text'; readonly text: string };

const EMOJI_SHAPE =
  /^(?:\p{Regional_Indicator}{2}|[0-9#*]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*)*)$/u;
const PHOSPHOR_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

export function isEmojiIcon(value: string): boolean {
  return (
    value.length <= MAX_EMOJI_ICON_LENGTH &&
    EMOJI_SHAPE.test(value) &&
    Array.from(GRAPHEMES.segment(value)).length === 1
  );
}

export function isPhosphorName(name: string): boolean {
  return name.length <= MAX_PHOSPHOR_NAME_LENGTH && PHOSPHOR_NAME.test(name);
}

export function phosphorIcon(name: string): string {
  return `${PHOSPHOR_PREFIX}${name}`;
}

export function isIconInput(value: string): boolean {
  if (value.startsWith(PHOSPHOR_PREFIX)) return isPhosphorName(value.slice(PHOSPHOR_PREFIX.length));
  return isEmojiIcon(value);
}

export function parseIcon(stored: string): IconValue {
  if (stored.startsWith(PHOSPHOR_PREFIX)) {
    const name = stored.slice(PHOSPHOR_PREFIX.length);
    if (isPhosphorName(name)) return { kind: 'phosphor', name };
  }
  if (isEmojiIcon(stored)) return { kind: 'emoji', emoji: stored };
  return { kind: 'text', text: stored };
}
