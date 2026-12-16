export type StatementLine = { date: string; reference: string; description: string; amountMinor: number }
export function parseStatement(text: string): StatementLine[]
