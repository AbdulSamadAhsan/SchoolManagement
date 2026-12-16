import { PDFDocument, StandardFonts, rgb, type RGB } from 'pdf-lib'
import { displayAmount, displayDate } from './billing'
import type { AcademicSession } from './model'
import { colors, type Branding } from './school-brand'
import { monthName, salaryMethodLabel } from './staff'
import type { SalarySlip } from './teacher-salary'

// This module loads only when the teacher requests a download. It needs no
// network service or public link to the teacher's pay information.
export async function makeSalaryPdf(slip: SalarySlip, session: AcademicSession, school: Branding) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const normal = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const month = monthName(slip.month)
  doc.setTitle('Salary slip · ' + month + ' · ' + slip.id)
  doc.setAuthor(school.name)
  const shade = (hex: string) =>
    rgb(
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
    )
  const accent = shade(colors[school.accent])
  const dark = shade('#18343a'),
    muted = shade('#496069'),
    line = shade('#d8e2e0')
  const box = (x: number, top: number, width: number, height: number, color: RGB) =>
    page.drawRectangle({ x, y: 842 - top - height, width, height, color })
  function text(
    value: string,
    x: number,
    top: number,
    size = 11,
    strong = false,
    color = dark,
    right = false,
  ) {
    const font = strong ? bold : normal
    page.drawText(value, {
      x: right ? x - font.widthOfTextAtSize(value, size) : x,
      y: 842 - top - size,
      size,
      font,
      color,
    })
  }

  // Keep normal text searchable. For scripts outside WinAnsi, let the browser
  // shape the text using its own fonts, embedding only the affected value.
  async function field(raw: string, x: number, top: number, width: number, size = 12, strong = false) {
    const value = raw.replace(/\s+/g, ' ').trim()
    const font = strong ? bold : normal
    const supported = Array.from(value).every((ch) => font.getCharacterSet().includes(ch.codePointAt(0)!))
    let ctx: CanvasRenderingContext2D | null = null
    const style = (s: number) => (strong ? '700 ' : '400 ') + s + 'px sans-serif'
    if (!supported) {
      ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('Text rendering unavailable')
      ctx.font = style(size)
    }
    const widthOf = (s: string) => (ctx ? ctx.measureText(s).width : font.widthOfTextAtSize(s, size))
    const lines: string[] = []
    let current = ''
    for (const word of value.split(' ')) {
      if (current && widthOf(current + ' ' + word) > width) {
        lines.push(current)
        current = ''
      }
      if (current) current += ' '
      for (const char of word) {
        if (current && widthOf(current + char) > width) {
          lines.push(current)
          current = ''
        }
        current += char
      }
    }
    if (current) lines.push(current)
    const step = size * 1.35
    for (const [i, part] of lines.entries()) {
      if (!ctx) text(part, x, top + i * step, size, strong)
      else {
        const scale = 3
        ctx.canvas.width = Math.ceil(width * scale)
        ctx.canvas.height = Math.ceil(step * scale)
        ctx.scale(scale, scale)
        ctx.font = style(size)
        ctx.fillStyle = '#18343a'
        ctx.fillText(part, 0, size, width)
        const image = await doc.embedPng(ctx.canvas.toDataURL('image/png'))
        page.drawImage(image, { x, y: 842 - top - (i + 1) * step, width, height: step })
      }
    }
    return lines.length * step
  }
  function rule(top: number) {
    box(40, top, 515, 1, line)
  }
  function label(value: string, x: number, top: number) {
    text(value, x, top, 9, true, muted)
  }

  box(0, 0, 595, 8, accent)
  let start = 40
  if (school.logo) {
    const logo = await doc.embedPng(school.logo)
    const fit = logo.scaleToFit(40, 40)
    page.drawImage(logo, { ...fit, x: 40, y: 842 - 35 - fit.height })
    start += 52
  }
  const schoolHeight = await field(school.name, start, 36, 555 - start, 17, true)
  let y = 36 + Math.max(schoolHeight, 40) + 13
  rule(y)
  y += 18
  text('Salary slip', 40, y, 26, true)
  text(slip.paidOn ? 'Paid' : 'Pending', 555, y + 6, 16, true, slip.paidOn ? accent : shade('#885614'), true)
  text(month, 40, y + 38, 14, true, accent)
  text(slip.id, 555, y + 39, 11, false, muted, true)
  y += 75
  label('EMPLOYEE', 40, y)
  label('EMPLOYEE ID', 433, y)
  text(slip.teacherId, 433, y + 17, 12, true)
  y += 17 + (await field(slip.paidName || slip.teacher.name, 40, y + 17, 365, 12, true)) + 12
  label('ACADEMIC SESSION', 40, y)
  y += 16 + (await field(session.name, 40, y + 16, 510, 11)) + 16
  box(40, y, 515, 30, shade('#eff4f5'))
  label('SALARY BREAKDOWN', 53, y + 10)
  text('AMOUNT', 542, y + 10, 9, true, muted, true)
  y += 30
  for (const [title, amount] of [
    ['Base salary', slip.baseMinor],
    ['Allowances', slip.allowancesMinor],
    ['Deductions', slip.deductionsMinor],
  ] as const) {
    text(title, 53, y + 10)
    text(
      (title === 'Deductions' && amount > 0 ? '-' : '') + displayAmount(amount),
      542,
      y + 10,
      11,
      false,
      dark,
      true,
    )
    y += 33
    rule(y)
  }
  box(40, y, 515, 43, accent)
  text('Net pay', 53, y + 13, 14, true, rgb(1, 1, 1))
  text(displayAmount(slip.netMinor), 542, y + 11, 17, true, rgb(1, 1, 1), true)
  y += 67
  if (slip.paidOn) {
    label('PAYMENT DATE', 40, y)
    label('PAYMENT METHOD', 294, y)
    text(displayDate(slip.paidOn), 40, y + 16, 12, true)
    text(salaryMethodLabel(slip) || 'Not recorded', 294, y + 16, 12, true)
    y += 46
    if (slip.reference) {
      label('PAYMENT REFERENCE', 40, y)
      y += 16 + (await field(slip.reference, 40, y + 16, 510, 11)) + 12
    }
  } else {
    text(
      'Payment is pending. Amounts may change before payment is recorded.',
      40,
      y,
      11,
      true,
      shade('#80520e'),
    )
    y += 32
  }
  rule(y)
  label(slip.paidOn ? 'ATTENDANCE AT PAYMENT' : 'RECORDED ATTENDANCE', 40, y + 16)
  const counts = slip.counts
  text(
    'Present   ' +
      counts.present +
      '          Absent   ' +
      counts.absent +
      '          Late   ' +
      counts.late +
      '          Excused   ' +
      counts.excused,
    40,
    y + 35,
    11,
  )
  rule(785)
  text('Confidential employee record', 40, 799, 10, false, muted)
  text('1 / 1', 555, 799, 10, false, muted, true)
  const bytes = await doc.save()
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
}
