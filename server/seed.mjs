const teachers = [
  'Sarah Johnson',
  'Daniel Chen',
  'Emily Davis',
  'James Wilson',
  'Sophia Martinez',
  'Michael Brown',
  'Grace Kim',
  'Oliver Clark',
  'Priya Sharma',
  'Ethan Walker',
  'Lily Foster',
  'Noah Allen',
  'Benjamin Lee',
  'Maya Patel',
  'Ella Rivera',
  'Gabriel Torres',
  'Aisha Khan',
  'David Miller',
  'Chloe Bennett',
  'Amir Hassan',
  'Hannah Moore',
  'Isabella Scott',
  'Lucas King',
  'Aria Campbell',
]

const subjects = [
  ['Mathematics', 'MATH'],
  ['English', 'ENG'],
  ['Science', 'SCI'],
  ['Art', 'ART'],
  ['Physical Education', 'PE'],
  ['Music', 'MUS'],
  ['Social Studies', 'SS'],
  ['Computer Science', 'CS'],
  ['Geography', 'GEO'],
  ['History', 'HIST'],
  ['French', 'FRE'],
  ['Drama', 'DRA'],
  ['Spanish', 'SPA'],
  ['Literature', 'LIT'],
  ['Environmental Science', 'ENV'],
  ['Robotics', 'ROB'],
]

const firstNames = [
  'Ava',
  'Kai',
  'Ellie',
  'Elias',
  'Isla',
  'Arjun',
  'Louise',
  'Levi',
  'Zoe',
  'Mason',
  'Mila',
  'Aiden',
  'Nora',
  'Liam',
  'Amelia',
  'Sebastian',
  'Hana',
  'Henry',
  'Yasmin',
  'Leo',
  'Sofia',
  'Jack',
  'Nina',
  'Hugo',
  'Luna',
  'Noah',
  'Isabel',
  'Theo',
  'Chloe',
  'Owen',
  'Mei',
  'Wyatt',
  'Maya',
  'Lucas',
  'Sadie',
  'Ravi',
  'Naomi',
  'Felix',
  'Sara',
  'Jonah',
  'Olive',
]
const lastNames = [
  'Thompson',
  'García',
  'Brooks',
  'Khan',
  'Nguyen',
  'Cooper',
  'Wood',
  'Morris',
  'Reed',
  'Kim',
  'Mitchell',
  'Martinez',
  'Lee',
  'Morgan',
  'Clark',
  'White',
  'Jones',
  'Wang',
  'Hill',
  'Ford',
  'Robinson',
  'Bell',
  'Walker',
  'Thomas',
  'Lopez',
  'Murray',
  'Davis',
  'Jain',
  'Carter',
  'Evans',
  'Williams',
  'Perez',
  'Brown',
  'Patel',
  'Hall',
  'Rivera',
  'Chan',
  'Johnson',
  'Moore',
  'Nelson',
  'Stewart',
  'Dawson',
  'Graham',
  'Allen',
  'Lewis',
  'Roberts',
  'Edwards',
  'Chen',
  'Taylor',
]

export function seedSchool(db, nextId) {
  const addPerson = db.prepare(`
    INSERT INTO users (id,role,name,email,avatar,classId) VALUES (?,?,?,?,?,?)
  `)
  function person(role, name, avatar = null, classId = null) {
    const id = nextId(role)
    const address = name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(' ', '.')
    addPerson.run(id, role, name, address + '@greenfield.example', avatar, classId)
    return id
  }
  person('admin', 'Olivia Bennett', '/avatars/admin.jpg')

  const sizes = [28, 26, 30, 25, 29, 27, 24, 31, 26, 28, 27, 27]
  const classIds = sizes.map((_, i) => {
    const id = nextId('class')
    const grade = Math.floor(i / 2) + 1
    db.prepare('INSERT INTO classes VALUES (?,?,?)').run(
      id,
      'Grade ' + grade + (i % 2 ? 'B' : 'A'),
      String(100 * grade + (i % 2) + 1),
    )
    return id
  })
  const subjectIds = subjects.map(([name, code]) => {
    const id = nextId('subject')
    db.prepare('INSERT INTO subjects VALUES (?,?,?)').run(id, name, code)
    return id
  })
  const specializations = [
    ['MATH', 'SCI'],
    ['CS', 'ROB'],
    ['ENG', 'LIT'],
    ['PE'],
    ['ART', 'MUS'],
    ['SS', 'HIST'],
    ['FRE', 'SPA'],
    ['GEO', 'ENV'],
    ['DRA', 'LIT'],
    ['MATH'],
    ['SCI', 'ENV'],
    ['MUS'],
  ]
  const byCode = new Map(subjects.map(([, code], i) => [code, subjectIds[i]]))
  const teach = db.prepare('INSERT INTO teacher_subjects (teacherId,subjectId) VALUES (?,?)')
  teachers.forEach((name, i) => {
    const id = person('teacher', name, i < 6 ? '/avatars/' + (i + 1) + '.jpg' : null)
    for (const code of specializations[i % specializations.length]) teach.run(id, byCode.get(code))
  })
  const electives = [
    [5],
    [5, 6],
    [6, 7, 5],
    [6, 7],
    [6, 8, 9],
    [6, 8, 11],
    [7, 9, 10, 13],
    [7, 8, 12, 13],
    [7, 10, 14],
    [7, 11, 12],
    [7, 8, 14, 15],
    [7, 9, 13, 15],
  ]
  electives.forEach((extras, i) => {
    for (const j of [0, 1, 2, 3, 4, ...extras]) {
      db.prepare('INSERT INTO subject_classes VALUES (?,?)').run(subjectIds[j], classIds[i])
    }
  })

  const students = []
  sizes.forEach((size, i) => {
    for (let j = 0; j < size; j++) {
      // Vary names and surnames independently across the class roster.
      const n = students.length
      const name = firstNames[n % firstNames.length] + ' ' + lastNames[(n * 13) % lastNames.length]
      students.push({ name, id: person('student', name, null, classIds[i]) })
    }
  })
  const parents = ['Emma', 'Marcus', 'Natalie', 'Alex', 'Paul', 'Anna', 'Samuel', 'Joseph', 'Alina', 'Julia']
  parents.forEach((first, i) => {
    const index = i * 30
    const last = students[index].name.split(' ')[1]
    const id = person('parent', first + ' ' + last)
    const link = db.prepare('INSERT INTO parent_students VALUES (?,?)')
    link.run(id, students[index].id)
    if (i === 2 || i === 5) link.run(id, students[index + lastNames.length].id)
  })

  const activity = [
    ['student', students[0].name, 'was enrolled in Grade 1A', 5],
    ['teacher', teachers[2], 'was added as a new teacher', 18],
    ['subject', 'Robotics', 'was added as a new subject', 42],
    ['class', 'Grade 6B', 'was created', 67],
    ['student', students[151].name, 'was enrolled in Grade 3B', 126],
    ['teacher', teachers[1], 'was added as a new teacher', 195],
    ['student', students[195].name, 'was enrolled in Grade 4B', 230],
    ['subject', 'Literature', 'was assigned to Grade 6B', 270],
    ['class', 'Grade 6A', 'was created', 390],
    ['teacher', teachers[0], 'was added as a new teacher', 420],
    ['parent', 'Emma Thompson', 'was added as a parent', 1450],
    ['student', students[62].name, 'was enrolled in Grade 2A', 1720],
  ]
  const addActivity = db.prepare('INSERT INTO activity (kind,name,action,time) VALUES (?,?,?,?)')
  for (const [kind, name, action, minutes] of activity.reverse()) {
    addActivity.run(kind, name, action, new Date(Date.now() - minutes * 60_000).toISOString())
  }
}
