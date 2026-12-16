import { EMOTE_COUNT } from '@shared/protocol';

/**
 * The preset quick-chat messages. Only the NUMBER travels over the network, and the server checks it,
 * so nobody can send free text. The first six are free; the rest unlock as your level grows.
 */
export interface Emote { icon: string; text: string; level: number }
export const EMOTES: Emote[] = [
  { icon: '👍', text: 'Nice!', level: 1 },
  { icon: '👋', text: 'Hello!', level: 1 },
  { icon: '😂', text: 'Haha!', level: 1 },
  { icon: '🎉', text: 'GG!', level: 1 },
  { icon: '😅', text: 'Oops!', level: 1 },
  { icon: '🏁', text: "Let's race!", level: 1 },
  { icon: '😮', text: 'Wow!', level: 2 },
  { icon: '🔥', text: 'On fire!', level: 3 },
  { icon: '🙏', text: 'Sorry!', level: 4 },
  { icon: '😎', text: 'Too easy!', level: 6 },
  { icon: '⚡', text: 'Catch me!', level: 8 },
  { icon: '🤝', text: 'Rematch?', level: 10 },
];
if (EMOTES.length !== EMOTE_COUNT) throw new Error('EMOTES must have EMOTE_COUNT entries');
