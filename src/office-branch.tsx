import type { School } from './model'

export function BranchField({ school }: { school: School }) {
  if (school.officeAccess?.branch) return <small>Branch · {school.officeAccess.branch}</small>
  if (!school.officeBranches?.length) return null
  return (
    <label>
      Branch
      <select name="branchId">
        <option value="">School-wide</option>
        {school.officeBranches.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </select>
      <small>
        Only this branch and school-wide staff with access can use the record. This choice is permanent.
      </small>
    </label>
  )
}
export function branchName(school: School, id?: string | null) {
  return id ? school.officeBranches?.find((b) => b.id === id)?.name : ''
}
