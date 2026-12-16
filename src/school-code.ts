const school = new URLSearchParams(location.search).get('school') || ''
export const schoolCode = school && !/^[a-z][a-z0-9-]{2,31}$/.test(school) ? 'invalid-school-link' : school
export const schoolHeaders: Record<string, string> = schoolCode ? { 'X-Classwell-School': schoolCode } : {}
