import { RequestError } from './validation.mjs'

// Existing records start at zero. A link is editable from either end, so a
// change to it invalidates both forms, including changes made outside the directory.
const bump = (id) => `
  INSERT INTO directory_revisions(id, revision) SELECT ${id}, 1 WHERE ${id} IS NOT NULL
  ON CONFLICT(id) DO UPDATE SET revision=revision+1;`

function linkTriggers(table, first, second) {
  return ['INSERT', 'DELETE', 'UPDATE']
    .map((event) => {
      const rows = event === 'INSERT' ? ['NEW'] : event === 'DELETE' ? ['OLD'] : ['OLD', 'NEW']
      return `
      CREATE TRIGGER IF NOT EXISTS directory_${table}_${event} AFTER ${event} ON ${table}
      BEGIN
        ${rows.map((row) => bump(row + '.' + first) + bump(row + '.' + second)).join('')}
      END;`
    })
    .join('')
}

export const schema = `
  CREATE TABLE IF NOT EXISTS directory_revisions (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS directory_user_update AFTER UPDATE ON users
    WHEN NEW.role IN ('teacher','student','parent') AND
      (OLD.name IS NOT NEW.name OR OLD.email IS NOT NEW.email OR
       OLD.classId IS NOT NEW.classId OR OLD.password IS NOT NEW.password)
    BEGIN ${bump('NEW.id')} END;
  CREATE TRIGGER IF NOT EXISTS directory_class_update AFTER UPDATE ON classes
    WHEN OLD.name IS NOT NEW.name OR OLD.room IS NOT NEW.room
    BEGIN ${bump('NEW.id')} END;
  CREATE TRIGGER IF NOT EXISTS directory_subject_update AFTER UPDATE ON subjects
    WHEN OLD.name IS NOT NEW.name OR OLD.code IS NOT NEW.code
    BEGIN ${bump('NEW.id')} END;
  CREATE TRIGGER IF NOT EXISTS directory_enrollment AFTER INSERT ON users
    WHEN NEW.classId IS NOT NULL BEGIN ${bump('NEW.classId')} END;
  CREATE TRIGGER IF NOT EXISTS directory_transfer AFTER UPDATE OF classId ON users
    WHEN OLD.classId IS NOT NEW.classId
    BEGIN ${bump('OLD.classId')} ${bump('NEW.classId')} END;
  CREATE TRIGGER IF NOT EXISTS directory_user_delete AFTER DELETE ON users
    BEGIN
      ${bump('OLD.classId')}
      DELETE FROM directory_revisions WHERE id=OLD.id;
    END;
  CREATE TRIGGER IF NOT EXISTS directory_class_delete AFTER DELETE ON classes
    BEGIN DELETE FROM directory_revisions WHERE id=OLD.id; END;
  CREATE TRIGGER IF NOT EXISTS directory_subject_delete AFTER DELETE ON subjects
    BEGIN DELETE FROM directory_revisions WHERE id=OLD.id; END;
  ${linkTriggers('subject_classes', 'subjectId', 'classId')}
  ${linkTriggers('teacher_subjects', 'teacherId', 'subjectId')}
  ${linkTriggers('parent_students', 'parentId', 'studentId')}
`

export function readRevisions(db) {
  return Object.fromEntries(
    db
      .prepare('SELECT id,revision FROM directory_revisions')
      .all()
      .map(({ id, revision }) => [id, revision]),
  )
}

export function checkRevision(db, id, revision) {
  const current = db.prepare('SELECT revision FROM directory_revisions WHERE id=?').get(id)?.revision ?? 0
  if (revision !== current)
    throw new RequestError('This record changed. Review the latest details before continuing.', 409)
}
