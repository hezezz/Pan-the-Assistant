export type EmotionId =
  | 'joyful'
  | 'excited'
  | 'content'
  | 'affectionate'
  | 'grateful'
  | 'proud'
  | 'hopeful'
  | 'curious'
  | 'surprised'
  | 'confused'
  | 'thoughtful'
  | 'focused'
  | 'playful'
  | 'shy'
  | 'embarrassed'
  | 'nervous'
  | 'worried'
  | 'afraid'
  | 'sad'
  | 'crying'
  | 'lonely'
  | 'disappointed'
  | 'frustrated'
  | 'angry'
  | 'bored'
  | 'tired'
  | 'relieved'
  | 'empathetic'
  | 'apologetic'
  | 'calm';

export type AnimationStyle =
  | 'breathe'
  | 'bounce'
  | 'hop'
  | 'lean'
  | 'bow'
  | 'tall'
  | 'sway'
  | 'tilt'
  | 'pop-back'
  | 'wiggle'
  | 'peek'
  | 'fidget'
  | 'crouch'
  | 'droop'
  | 'sob'
  | 'sigh'
  | 'tap'
  | 'shake'
  | 'yawn'
  | 'nod';

export interface EmotionSpec {
  id: EmotionId;
  label: string;
  col: number; // 0..4 in 5x6 grid
  row: number; // 0..5 in 5x6 grid
  animation: AnimationStyle;
  description: string;
}

export const GRID_COLS = 5;
export const GRID_ROWS = 6;

export const EMOTIONS: readonly EmotionSpec[] = [
  // Row 0
  { id: 'joyful', label: 'Joyful', col: 0, row: 0, animation: 'bounce', description: 'Bright eyes, a smile, and a small bounce.' },
  { id: 'excited', label: 'Excited', col: 1, row: 0, animation: 'hop', description: 'Quick little hops and an enthusiastic wave.' },
  { id: 'content', label: 'Content', col: 2, row: 0, animation: 'breathe', description: 'Relaxed eyes, gentle breathing, and a soft smile.' },
  { id: 'affectionate', label: 'Affectionate', col: 3, row: 0, animation: 'lean', description: 'Warm eyes, paws held together, and a gentle lean forward.' },
  { id: 'grateful', label: 'Grateful', col: 4, row: 0, animation: 'bow', description: 'A smile followed by a small bow.' },
  // Row 1
  { id: 'proud', label: 'Proud', col: 0, row: 1, animation: 'tall', description: 'Stands a little taller and lifts paws.' },
  { id: 'hopeful', label: 'Hopeful', col: 1, row: 1, animation: 'sway', description: 'Looks upward with bright eyes and a subtle sway.' },
  { id: 'curious', label: 'Curious', col: 2, row: 1, animation: 'tilt', description: 'Tilts head and looks from side to side.' },
  { id: 'surprised', label: 'Surprised', col: 3, row: 1, animation: 'pop-back', description: 'Widens eyes and makes a small backward hop.' },
  { id: 'confused', label: 'Confused', col: 4, row: 1, animation: 'tilt', description: 'Tilts head, blinks, and raises a paw.' },
  // Row 2
  { id: 'thoughtful', label: 'Thoughtful', col: 0, row: 2, animation: 'sway', description: 'Looks upward and rests a paw near face.' },
  { id: 'focused', label: 'Focused', col: 1, row: 2, animation: 'breathe', description: 'Looks forward with a steady, gentle breathing loop.' },
  { id: 'playful', label: 'Playful', col: 2, row: 2, animation: 'wiggle', description: 'Wiggles, waves, and makes a small sideways hop.' },
  { id: 'shy', label: 'Shy', col: 3, row: 2, animation: 'peek', description: 'Looks down briefly, blushes, and peeks back up.' },
  { id: 'embarrassed', label: 'Embarrassed', col: 4, row: 2, animation: 'peek', description: 'Blushes, covers face with paws, then peeks out.' },
  // Row 3
  { id: 'nervous', label: 'Nervous', col: 0, row: 3, animation: 'fidget', description: 'Fidgets gently and glances to the side.' },
  { id: 'worried', label: 'Worried', col: 1, row: 3, animation: 'droop', description: 'Tilts ears downward and holds paws close.' },
  { id: 'afraid', label: 'Afraid', col: 2, row: 3, animation: 'crouch', description: 'Crouches slightly and widens eyes.' },
  { id: 'sad', label: 'Sad', col: 3, row: 3, animation: 'droop', description: 'Lowers head and lets ears droop.' },
  { id: 'crying', label: 'Crying', col: 4, row: 3, animation: 'sob', description: 'Sobs softly as two tears fall, then rests in a sad pose.' },
  // Row 4
  { id: 'lonely', label: 'Lonely', col: 0, row: 4, animation: 'droop', description: 'Looks around slowly and sits with lowered ears.' },
  { id: 'disappointed', label: 'Disappointed', col: 1, row: 4, animation: 'sigh', description: 'Sighs, looks down, and settles back into a resting pose.' },
  { id: 'frustrated', label: 'Frustrated', col: 2, row: 4, animation: 'tap', description: 'Furrows brows, makes a tiny foot tap, and exhales.' },
  { id: 'angry', label: 'Angry', col: 3, row: 4, animation: 'shake', description: 'Furrows brows and folds paws briefly.' },
  { id: 'bored', label: 'Bored', col: 4, row: 4, animation: 'sigh', description: 'Blinks slowly, stretches, and looks around.' },
  // Row 5
  { id: 'tired', label: 'Tired', col: 0, row: 5, animation: 'yawn', description: 'Yawns, droops gently, and closes eyes briefly.' },
  { id: 'relieved', label: 'Relieved', col: 1, row: 5, animation: 'sigh', description: 'Releases a small sigh and relaxes posture.' },
  { id: 'empathetic', label: 'Empathetic', col: 2, row: 5, animation: 'nod', description: 'Softens eyes and gives a gentle nod.' },
  { id: 'apologetic', label: 'Apologetic', col: 3, row: 5, animation: 'bow', description: 'Lowers head and offers a small bow.' },
  { id: 'calm', label: 'Calm', col: 4, row: 5, animation: 'breathe', description: 'Blinks occasionally and breathes gently.' },
] as const;

export const EMOTION_MAP: Record<EmotionId, EmotionSpec> = Object.fromEntries(
  EMOTIONS.map((e) => [e.id, e]),
) as Record<EmotionId, EmotionSpec>;
