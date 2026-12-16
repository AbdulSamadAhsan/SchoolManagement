import { RequestError } from './validation.mjs'

// Small, reviewed lesson set for schools that keep all prompts on-site.
// Match a concept, then ask a transfer question rather than grading the learner.
const lessons = [
  [
    'Fractions',
    'fraction numerator denominator simplify maths math',
    'A fraction counts equal parts of a whole. The denominator tells you how many parts make one whole, and the numerator counts the parts you have. Three slices of a pizza cut into eight equal pieces make 3/8.',
    'Two identical bars each have six equal sections. You eat three sections from one bar and one from the other. What fraction of one bar did you eat?',
    'Four sections give 4/6 of one bar. Divide both numbers by two to simplify the fraction to 2/3.',
  ],
  [
    'Percentages',
    'percent percentage discount ratio',
    'A percentage is a fraction out of one hundred. To find 15% of 80, calculate 10% of 80 and add half that amount. The result is 8 + 4 = 12.',
    'A jacket costs 60 before a 25% discount. What is the new price?',
    'A quarter of 60 is 15. Subtract the discount from the price to get 45.',
  ],
  [
    'Linear equations',
    'algebra equation variable',
    'An equation is a balance. To find a variable, undo the operations in reverse order and apply each change to both sides. For 2x + 3 = 13, subtract 3 to get 2x = 10, then divide by 2 to get x = 5.',
    'Solve 3x − 4 = 17. Check your result.',
    'Adding 4 makes 3x = 21. Dividing by 3 gives x = 7. Substituting back gives 3 × 7 − 4 = 17.',
  ],
  [
    'Area and perimeter',
    'geometry rectangle area perimeter',
    'Area measures the surface inside a shape. Perimeter is the distance around it. A 3 m by 4 m rectangle has area 12 m² and perimeter 14 m.',
    'Find the area and perimeter of a 5 cm by 8 cm rectangle.',
    'The area is 5 × 8 = 40 cm². The perimeter is 2 × (5 + 8) = 26 cm.',
  ],
  [
    'Pythagorean theorem',
    'pythagoras pythagorean hypotenuse triangle',
    'In a right triangle, the squares of the two shorter sides add up to the square of the hypotenuse. Legs of length 3 and 4 give a hypotenuse of 5 because 9 + 16 = 25.',
    'What is the hypotenuse of a right triangle with legs 5 cm and 12 cm?',
    'The sum of the squares is 25 + 144 = 169. Its square root is 13 cm.',
  ],
  [
    'Mean and median',
    'average statistics median mean data mode',
    'The mean is the sum of the values divided by the number of values. The median is the middle value after sorting, or the average of the middle pair. For 1, 3 and 8 the mean is 4 and the median is 3.',
    'Find the mean and median of 8, 1, 4 and 11.',
    'The sum is 24 so the mean is 6. The middle values after sorting are 4 and 8, giving a median of 6.',
  ],
  [
    'Photosynthesis',
    'photosynthesis sunlight leaves plant chlorophyll science',
    'Plants use light energy to turn water and carbon dioxide into sugars, releasing oxygen. Chlorophyll in the leaves absorbs light. For example, a healthy leaf in bright sunlight can make sugars that fuel growth.',
    'Why does a plant kept in darkness make less sugar even if it has enough water?',
    'Water alone cannot supply the energy needed for photosynthesis. The plant also needs light.',
  ],
  [
    'Water cycle',
    'water cycle evaporation condensation precipitation rain geography',
    'Sunlight warms water and some evaporates. As moist air rises and cools, water vapor condenses into tiny drops. When drops in clouds grow heavy enough, they fall as precipitation.',
    'Why do droplets form on the outside of a cold glass?',
    'Water vapor in the surrounding air cools and condenses on the glass.',
  ],
  [
    'Forces and motion',
    'force motion newton physics acceleration inertia gravity',
    'A net force changes the velocity of an object. Newton’s second law links force, mass and acceleration through F = ma. A net force of 6 N on a 2 kg cart gives it an acceleration of 3 m/s².',
    'A net force of 12 N acts on a 4 kg cart. How fast does its velocity change?',
    'Acceleration equals force divided by mass. The cart accelerates at 3 m/s² in the direction of the force.',
  ],
  [
    'Atoms',
    'atom chemistry element matter electron',
    'An atom has a nucleus containing protons and usually neutrons, surrounded by electrons. The number of protons determines the element. A carbon atom has six protons.',
    'What number distinguishes carbon from oxygen?',
    'The number of protons, also called the atomic number. Carbon has six and oxygen has eight.',
  ],
  [
    'Circuits',
    'electricity circuit voltage resistance current ohm',
    'Current flows through a closed circuit. For a resistor of constant resistance, voltage equals current times resistance. A 6 V source across a 3 ohm resistor produces a current of 2 A.',
    'How much current flows through a 4 ohm resistor with 12 V across it?',
    'Divide the voltage by resistance to get 12 ÷ 4 = 3 A.',
  ],
  [
    'Solar system',
    'planet orbit earth sun moon astronomy',
    'Gravity keeps planets in orbit around the Sun. Earth rotates on its axis once in roughly one day and orbits the Sun once in roughly one year.',
    'Why can two cities experience sunrise at different times?',
    'Earth rotates, so cities at different longitudes turn toward the Sun at different times.',
  ],
  [
    'Food chains',
    'food chain ecosystem habitat ecology environment',
    'A food chain follows energy from one organism to another. Producers such as grass capture energy from sunlight. In a grass, rabbit and fox chain, energy passes from grass to rabbit to fox.',
    'What could happen to rabbits if there were much less grass?',
    'Rabbits might have less food, leading to a decline in their population if no alternatives are available.',
  ],
  [
    'Parts of speech',
    'noun verb adjective adverb grammar english speech',
    'A noun names something, a verb expresses an action or state, and an adjective describes a noun. In “The small bird sings”, small describes bird, and sings tells us what it does.',
    'Identify a noun, verb and adjective in “The red kite rises.”',
    'Kite is a noun, rises is a verb, and red is an adjective.',
  ],
  [
    'Metaphor and simile',
    'metaphor simile poetry literature comparison',
    'A simile makes an explicit comparison using a word such as “like” or “as”. A metaphor presents one thing as another. “The road was a ribbon” is a metaphor.',
    'Is “The river shone like silver” a metaphor or a simile? Explain.',
    'It is a simile because the word “like” compares the river to silver.',
  ],
  [
    'Historical evidence',
    'history source evidence primary secondary',
    'Primary sources give direct evidence from an event or period. Secondary sources interpret that evidence. A diary kept during an expedition is primary evidence, while a later textbook interpreting the diary is secondary.',
    'Why might a historian read two diaries about the same event?',
    'Writers may have seen different parts of the event. Comparing them helps identify gaps and possible bias.',
  ],
  [
    'Algorithms',
    'computer programming algorithm coding python javascript loops',
    'An algorithm is a sequence of precise steps for a task. A loop repeats steps. To count positive numbers, start a counter at zero, inspect each number, and add one when the number is positive.',
    'What is the final count for 3, −2, 0 and 4 if the counter starts at zero and counts positive values?',
    'Only 3 and 4 are positive. Each adds one, so the result is 2.',
  ],
  [
    'Study skills',
    'revision revise studying study test exams memorize remember',
    'Use retrieval practice to recall information without looking at notes. Review the gaps you find, then try again after a delay. Five focused questions today and a repeat tomorrow give you two chances to notice what you forget.',
    'How can you check whether you remember a new topic without rereading the whole chapter?',
    'Close the book, explain it in your own words and then check your explanation against the text.',
  ],
]

const operators = [
  { terms: /\b(add|addition|plus|sum)\b/i, symbol: '+', apply: (x, y) => x + y },
  { terms: /\b(subtract|subtraction|minus|difference)\b/i, symbol: '−', apply: (x, y) => x - y },
  { terms: /\b(multiply|multiplication|times|product)\b/i, symbol: '×', apply: (x, y) => x * y },
  { terms: /\b(divide|division|quotient)\b/i, symbol: '÷', apply: (x, y) => x / y },
]
function arithmetic(data, topic) {
  const normalized = topic
    .toLowerCase()
    .replace(/^(?:what is|calculate|solve|compute)\s+/, '')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\b(?:times|multiplied by)\b|×/g, '*')
    .replace(/\bdivided by\b|÷/g, '/')
    .replace('−', '-')
  const expression = normalized.match(/^(\d{1,5})\s*([+\-*/])\s*(\d{1,5})[?.! ]*$/)
  if (!expression && /\b(fractions?|percentages?|equations?)\b/i.test(topic)) return
  const op = expression
    ? operators['+-*/'.indexOf(expression[2])]
    : operators.find((item) => item.terms.test(topic))
  if (!op) return
  const size = { Easy: 1, Standard: 3, Challenge: 9 }[data.level] || 1
  function problem(i) {
    const right = 3 + i * size
    const left = op.symbol === '÷' ? right * (size + 2 + i) : size * (8 + 2 * i)
    return {
      prompt: 'Calculate ' + left + ' ' + op.symbol + ' ' + right + '.',
      answer: String(op.apply(left, right)),
    }
  }
  if (data.kind === 'drafts') return { drafts: Array.from({ length: data.count }, (_, i) => problem(i)) }
  if (!expression && /\d/.test(topic))
    throw new RequestError('Use two whole numbers and an operation, such as 24 ÷ 3.')
  const left = expression ? Number(expression[1]) : 12,
    right = expression ? Number(expression[3]) : 3
  const value = op.apply(left, right)
  const explanation = {
    '+': 'Addition combines two amounts. You can count forward from the first number by the second.',
    '−': 'Subtraction finds the difference. Count back from the first number by the second.',
    '×': 'Multiplication combines equal groups. Use the first number as the number of groups and the second as the size of each group.',
    '÷': 'Division finds the share that each group receives when dividing equally.',
  }[op.symbol]
  const worked = Number.isFinite(value)
    ? left + ' ' + op.symbol + ' ' + right + ' = ' + value + '.'
    : 'Division by zero is undefined.'
  const next = problem(1)
  return {
    explanation: explanation + ' ' + (expression ? '' : 'For example, ') + worked,
    practice: next.prompt,
    answer: next.answer,
  }
}

const common = new Set(
  'why what how explain tell about when where does that this those from with there which these have were will what your into their give help study define could would please'.split(
    ' ',
  ),
)
function terms(s) {
  return Array.from(
    new Set(
      (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
        .filter((k) => !common.has(k))
        .map((k) => (k.length > 4 ? k.replace(/s$/, '') : k)),
    ),
  )
}
function rank(topic, lines) {
  const words = terms(topic)
  return lines
    .map((line) => {
      const tokens = terms(line)
      return { line, score: words.reduce((sum, w) => sum + Number(tokens.includes(w)), 0) }
    })
    .sort((a, b) => b.score - a.score)
}

function cloze(passage, level, requested) {
  const result = []
  for (const line of passage) {
    // Select a different content word for each practice item, skipping short
    // fragments and common function words. Use actual text as the answer key.
    const tokens = Array.from(new Set(line.match(/\p{L}{4,}/gu) || []))
      .filter((w) => !common.has(w.toLowerCase()))
      .sort((a, b) => b.length - a.length)
    for (const word of tokens) {
      const sentence = line.replace(new RegExp('(?<!\\p{L})' + word + '(?!\\p{L})', 'giu'), '_____')
      if (sentence === line) continue
      const review = level === 'Challenge'
      const prompt =
        (review
          ? 'Complete the sentence and explain the missing term in context.'
          : 'Supply the missing word.') +
        '\n' +
        sentence
      if (result.some((q) => q.prompt.toLowerCase() === prompt.toLowerCase())) continue
      result.push({
        prompt,
        answer: review ? word + ' — ' + line : word,
      })
      if (result.length === requested) return result
    }
  }
  return result
}

export function localCoach(data) {
  const topic = data.kind === 'drafts' ? data.topic : data.question
  let sample, passage
  if (data.notes) {
    const lines = data.notes
      .split(/\n+|(?<=[.!?])\s+/u)
      .map((t) => t.trim())
      .filter((t) => t.length >= 16 && t.length <= 520)
    passage = rank(topic, lines).map((r) => r.line)
  } else {
    const math = arithmetic(data, topic)
    if (math) return math
    const best = rank(
      topic,
      lessons.map(([name, keywords]) => name + ' ' + keywords),
    )[0]
    if (best.score) {
      sample = lessons.find(([name]) => best.line.startsWith(name + ' '))
      passage = sample[2].split(/(?<=[.!?])\s+/u)
    }
  }
  if (!passage?.length)
    throw new RequestError(
      'Add a short lesson passage to work from. Use sentences between 16 and 520 characters, or choose an example topic.',
    )
  if (data.kind === 'study') {
    if (sample) return { explanation: sample[2], practice: sample[3], answer: sample[4] }
    const [practice] = cloze(passage, null, 1)
    if (!practice)
      throw new RequestError('Add a longer passage with key terms to create a practice question.')
    return {
      explanation: 'From your notes\n' + passage.slice(0, 3).join(' '),
      practice: practice.prompt,
      answer: practice.answer,
    }
  }
  const questions = sample
    ? [
        { prompt: sample[3], answer: sample[4] },
        { prompt: 'Explain ' + sample[0].toLowerCase() + ' using an example.', answer: sample[2] },
      ]
    : []
  const drafts = questions.concat(cloze(passage, data.level, data.count)).slice(0, data.count)
  if (drafts.length !== data.count) throw new RequestError('Add more notes or request fewer questions.')
  return { drafts }
}
