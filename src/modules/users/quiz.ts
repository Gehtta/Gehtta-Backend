/**
 * Compatibility scoring. The frontend's src/lib/style.ts holds the same
 * questions, weights and wording so she sees her result at once; this copy is
 * the one that counts. Change both together.
 */

export const QUALITIES = [
  "curiosity",
  "warmth",
  "ambition",
  "groundedness",
  "adventurousness",
  "presence",
  "pace",
] as const;

export type Quality = (typeof QUALITIES)[number];

export const QUIZ_QUESTIONS: { question: string; options: string[] }[] = [
  {
    question: "What are you most open to discovering?",
    options: [
      "A real friendship",
      "A lasting partnership",
      "Someone who surprises me",
      "A connection that grows slowly",
    ],
  },
  {
    question: "What kind of support feels right?",
    options: ["A listening ear", "Practical help", "A nudge forward", "Time to think"],
  },
  {
    question: "What makes you feel most understood?",
    options: ["Being listened to closely", "Shared laughter", "Helpful actions", "Honest words"],
  },
  {
    question: "In a group, your natural role is...",
    options: ["The listener", "The connector", "The storyteller", "The calm anchor"],
  },
  {
    question: "Your best conversations tend to be...",
    options: ["Thoughtful and curious", "Light and playful", "Big-picture and bold", "Gentle and personal"],
  },
  {
    question: "A little disagreement is best handled by...",
    options: [
      "Talking it through kindly",
      "Taking a pause first",
      "Finding common ground",
      "Being direct but fair",
    ],
  },
  {
    question: "Your ideal first evening feels like...",
    options: ["Deep one-on-one talks", "A lively group", "Somewhere quiet", "Trying something new"],
  },
  {
    question: "What quality earns your attention first?",
    options: ["Kindness", "Confidence", "Humour", "Curiosity"],
  },
  {
    question: "You feel most cared for when someone...",
    options: [
      "Remembers small details",
      "Makes time for you",
      "Encourages your goals",
      "Shows up when it matters",
    ],
  },
  {
    question: "What helps you trust someone?",
    options: ["Consistency", "Honesty", "Emotional maturity", "Respect for boundaries"],
  },
];

// What each answer says about a person, in the same order as the questions and
// options in QUIZ_QUESTIONS.
const WEIGHTS: Partial<Record<Quality, number>>[][] = [
  // Q1: What are you most open to discovering?
  [
    { warmth: 3, groundedness: 1 }, // A real friendship
    { pace: 3, groundedness: 1 }, // A lasting partnership
    { curiosity: 2, adventurousness: 3 }, // Someone who surprises me
    { groundedness: 2, presence: 2 }, // A connection that grows slowly
  ],
  // Q2: What kind of support feels right?
  [
    { warmth: 3, presence: 2 }, // A listening ear
    { groundedness: 2, ambition: 2 }, // Practical help
    { ambition: 3, adventurousness: 1 }, // A nudge forward
    { groundedness: 2, presence: 1 }, // Time to think
  ],
  // Q3: What makes you feel most understood?
  [
    { warmth: 2, presence: 3 }, // Being listened to closely
    { warmth: 2, adventurousness: 1 }, // Shared laughter
    { groundedness: 2, ambition: 1 }, // Helpful actions
    { pace: 2, groundedness: 1 }, // Honest words
  ],
  // Q4: In a group, your natural role is...
  [
    { warmth: 3, presence: 2 }, // The listener
    { warmth: 2, curiosity: 1, adventurousness: 1 }, // The connector
    { adventurousness: 2, curiosity: 1, ambition: 1 }, // The storyteller
    { groundedness: 3, presence: 1 }, // The calm anchor
  ],
  // Q5: Your best conversations tend to be...
  [
    { curiosity: 3, presence: 1 }, // Thoughtful and curious
    { adventurousness: 2, warmth: 1 }, // Light and playful
    { ambition: 3, curiosity: 1 }, // Big-picture and bold
    { warmth: 3, presence: 1 }, // Gentle and personal
  ],
  // Q6: A little disagreement is best handled by...
  [
    { warmth: 3, groundedness: 1 }, // Talking it through kindly
    { groundedness: 3, presence: 1 }, // Taking a pause first
    { warmth: 2, groundedness: 1, ambition: 1 }, // Finding common ground
    { ambition: 2, pace: 2 }, // Being direct but fair
  ],
  // Q7: Your ideal first evening feels like...
  [
    { presence: 3, warmth: 1 }, // Deep one-on-one talks
    { adventurousness: 2, warmth: 1 }, // A lively group
    { groundedness: 2, presence: 1 }, // Somewhere quiet
    { adventurousness: 3, curiosity: 2 }, // Trying something new
  ],
  // Q8: What quality earns your attention first?
  [
    { warmth: 3 }, // Kindness
    { ambition: 3, pace: 1 }, // Confidence
    { adventurousness: 2, warmth: 1 }, // Humour
    { curiosity: 3 }, // Curiosity
  ],
  // Q9: You feel most cared for when someone...
  [
    { presence: 3, warmth: 1 }, // Remembers small details
    { presence: 2, warmth: 2 }, // Makes time for you
    { ambition: 3, warmth: 1 }, // Encourages your goals
    { groundedness: 2, warmth: 1, pace: 1 }, // Shows up when it matters
  ],
  // Q10: What helps you trust someone?
  [
    { groundedness: 3 }, // Consistency
    { pace: 2, groundedness: 1 }, // Honesty
    { groundedness: 2, presence: 1 }, // Emotional maturity
    { groundedness: 2, warmth: 1 }, // Respect for boundaries
  ],
];

/** How likely each total is for one quality, if every answer were a coin toss. */
function chances(quality: Quality): number[] {
  let spread = [1];
  for (const options of WEIGHTS) {
    const next: number[] = [];
    for (const option of options) {
      const points = option[quality] ?? 0;
      spread.forEach((chance, total) => {
        next[total + points] = (next[total + points] ?? 0) + chance / options.length;
      });
    }
    spread = Array.from(next, (chance) => chance ?? 0);
  }
  return spread;
}

// Some qualities come up in more questions than others, so raw points aren't
// comparable. A score is instead where the total sits among every possible set
// of answers: 50 is the middle, 90 is higher than about 90% of them.
const SCALE = Object.fromEntries(
  QUALITIES.map((quality) => {
    let below = 0;
    const scores = chances(quality).map((chance) => {
      const score = Math.round((below + chance / 2) * 100);
      below += chance;
      return score;
    });
    return [quality, scores];
  }),
) as Record<Quality, number[]>;

export const LABELS: Record<Quality, string> = {
  curiosity: "Curious",
  warmth: "Warm",
  ambition: "Ambitious",
  groundedness: "Grounded",
  adventurousness: "Adventurous",
  presence: "Present",
  pace: "Intentional",
};

const LEADS: Record<Quality, { title: string; text: string; lookFor: string }> = {
  curiosity: {
    title: "You lead with calm curiosity.",
    text: "You ask the second question, not just the first. How someone thinks interests you more than how they look.",
    lookFor: "someone who answers honestly, then asks you something back",
  },
  warmth: {
    title: "You lead with quiet warmth.",
    text: "People relax around you. You notice feelings early, and kindness is how you get close.",
    lookFor: "someone who is kind to people who can do nothing for them",
  },
  ambition: {
    title: "You lead with quiet ambition.",
    text: "You like things to move forward. You're drawn to people with plans, and you want yours taken seriously.",
    lookFor: "someone who is proud of your wins",
  },
  groundedness: {
    title: "You lead with a steady heart.",
    text: "You're steady, and you look for steady. Consistency says more to you than big words.",
    lookFor: "someone who does what they said they would do",
  },
  adventurousness: {
    title: "You lead with a sense of adventure.",
    text: "You bring the spark. You'd rather try the new place, laugh about it and see where the night goes.",
    lookFor: "someone who says yes before knowing the whole plan",
  },
  presence: {
    title: "You lead with real presence.",
    text: "You give people your full attention, and you notice when it comes back. One real talk beats ten small ones.",
    lookFor: "someone who puts the phone away",
  },
  pace: {
    title: "You lead with clear intention.",
    text: "You know what you're here for, and you say it plainly. You'd rather find out early than wonder for months.",
    lookFor: "someone who can tell you what they are looking for",
  },
};

const SECONDS: Record<Quality, string> = {
  curiosity: "You're curious too, so a conversation with you rarely stays on the surface.",
  warmth: "There's real warmth there too, so people feel safe opening up to you.",
  ambition: "You've got drive as well, and you like to see effort matched.",
  groundedness: "You stay level when things get tense, which makes you easy to trust.",
  adventurousness: "You've got a playful side too, so it never gets too serious.",
  presence: "You listen closely as well, and people remember that about you.",
  pace: "You're clear about what you want too, so nobody is left guessing.",
};

export type StyleResult = {
  title: string;
  text: string;
  lookFor: string;
  tags: string[];
  /** Every quality, strongest first */
  scores: { quality: Quality; label: string; score: number }[];
};

/**
 * The style comes from the strongest quality and the runner-up, so there are
 * 42 different results. `answers` maps the question's position (0 to 9) to the
 * exact text picked. All ten are needed, or the scores wouldn't be comparable.
 */
export function styleFor(answers: Record<string, string>): StyleResult {
  const totals = Object.fromEntries(QUALITIES.map((q) => [q, 0])) as Record<Quality, number>;

  QUIZ_QUESTIONS.forEach(({ options }, index) => {
    const picked = options.indexOf(answers[String(index)]);
    if (picked === -1) throw new Error(`Question ${index + 1} needs one of its own answers.`);
    for (const quality of QUALITIES) totals[quality] += WEIGHTS[index][picked][quality] ?? 0;
  });

  const share = (q: Quality) => totals[q] / (SCALE[q].length - 1);
  const ranked = [...QUALITIES].sort(
    (a, b) => SCALE[b][totals[b]] - SCALE[a][totals[a]] || share(b) - share(a),
  );
  const [first, second] = ranked;

  return {
    title: LEADS[first].title,
    text: `${LEADS[first].text} ${SECONDS[second]}`,
    lookFor: LEADS[first].lookFor,
    tags: ranked.slice(0, 3).map((q) => LABELS[q]),
    scores: ranked.map((q) => ({ quality: q, label: LABELS[q], score: SCALE[q][totals[q]] })),
  };
}
