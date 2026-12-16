const adjectives = [
  'Happy', 'Sleepy', 'Grumpy', 'Cheerful', 'Mysterious', 'Clever', 'Witty',
  'Calm', 'Energetic', 'Peaceful', 'Bright', 'Gentle', 'Wild', 'Quiet',
  'Loud', 'Friendly', 'Silly', 'Wise', 'Brave', 'Shy'
];

const nouns = [
  'Wanderer', 'Dreamer', 'Explorer', 'Thinker', 'Adventurer', 'Spirit',
  'Soul', 'Traveler', 'Seeker', 'Observer', 'Artist', 'Poet', 'Dancer',
  'Maker', 'Creator', 'Hunter', 'Warrior', 'Scholar', 'Sage', 'Friend'
];

export function generateRandomName(): string {
  const adjective = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  return `${adjective} ${noun}`;
} 