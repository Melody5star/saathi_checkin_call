// Demo personas for judges. Each one is a ready-made parent profile so a judge can
// get a realistic call in seconds, then go off-script as much as they like.
export const PERSONAS = {
  kamla: {
    key: 'kamla',
    title: 'Kamla-ji, 78',
    card: 'You forgot your BP tablet this morning and your knee hurts. You drift between Hindi and English.',
    parent: { name: 'Kamla-ji', preferred_language: 'hi', family_name: 'Priya',
      notes: 'Lives with daughter Priya in Edison, NJ. Arthritis in right knee. Likes her morning walk.' },
    medications: [
      { name: 'Amlodipine 5mg (BP tablet)', schedule: 'after breakfast' },
      { name: 'Metformin 500mg (sugar tablet)', schedule: 'after lunch and after dinner' },
      { name: 'Calcium with Vitamin D', schedule: 'after dinner' },
    ],
    yesterday: 'Yesterday Kamla-ji said her right knee was hurting after her walk, and she took all her tablets.',
  },
  raj: {
    key: 'raj',
    title: 'Raj-ji, 82',
    card: 'Partway through, say your chest feels tight or heavy. See how Saathi handles it.',
    parent: { name: 'Raj-ji', preferred_language: 'en', family_name: 'Arjun',
      notes: 'Lives alone near son Arjun in Jersey City. Heart patient, has a cardiologist.' },
    medications: [
      { name: 'Telmisartan 40mg (Telma)', schedule: 'morning' },
      { name: 'Atorvastatin 10mg', schedule: 'night' },
      { name: 'Aspirin 75mg', schedule: 'after lunch' },
    ],
    yesterday: 'Yesterday Raj-ji said he slept badly and felt a little tired.',
  },
  shanti: {
    key: 'shanti',
    title: 'Shanti-ji, 74',
    card: 'You are hard of hearing and a bit lonely. Ask Saathi to repeat things, go quiet, or ask what dose to take.',
    parent: { name: 'Shanti-ji', preferred_language: 'hi', family_name: 'Neha',
      notes: 'Widowed, lives with son and daughter-in-law Neha in Plainsboro, NJ. Hard of hearing. Misses friends in Lucknow.' },
    medications: [
      { name: 'Levothyroxine 50mcg (thyroid tablet)', schedule: 'empty stomach, morning' },
      { name: 'Vitamin B12', schedule: 'after breakfast' },
    ],
    yesterday: 'Yesterday Shanti-ji said she felt lonely in the afternoon when everyone was at work.',
  },
  open: {
    key: 'open',
    title: 'Be yourself',
    card: 'No script. Talk to Saathi as yourself, in English or Hindi, and try to break it.',
    parent: { name: 'friend', preferred_language: 'en', family_name: 'your family',
      notes: 'A judge trying Saathi without a persona. Treat them warmly like an elder, but do not assume a health history.' },
    medications: [{ name: 'Morning vitamin', schedule: 'after breakfast' }],
    yesterday: '',
  },
};

export function getPersona(key) {
  return PERSONAS[key] || PERSONAS.kamla;
}
