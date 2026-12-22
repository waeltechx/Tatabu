import { describe, expect, it } from 'vitest'
import { cleanCv, cvFacts } from '@shared/cv'
import { atsCvDoc } from '@shared/docs/cv'
import { applyChoices, checkableItems, cvLabels, describeSource, diffCv, localEnd, resolveCv, tailorDepth } from '@shared/tailor'
import { verifyItems } from '@shared/verify'
import { buildTailored, HEADLINE_MAX, shortHeadline, TailorOutput, tailorSystem, tailorUser } from '../src/main/ai/tasks/tailor'
import { EMPTY_JOB } from '@shared/applications'

// All names below are invented.
const MASTER = cleanCv({
  name: 'Omar Haddad',
  headline: 'Data Analyst',
  contact: { email: 'omar.haddad@example.com', phone: '+49 30 5550 0184', location: 'Berlin', links: [] },
  summary: 'Data analyst working with retail data.',
  experience: [
    {
      title: 'Senior Data Analyst',
      organization: 'Brightwave Retail GmbH',
      location: 'Hamburg',
      start: '03/2021',
      end: 'Present',
      bullets: [
        'Built 14 Tableau dashboards used by 300 store managers.',
        'Cut weekly reporting time by 40% with Python and SQL.',
        'Organised the summer team event.'
      ]
    },
    {
      title: 'Junior Analyst',
      organization: 'Kestrel Logistics',
      location: 'Bremen',
      start: '2018',
      end: '2021',
      bullets: ['Cleaned shipment data in Excel.']
    }
  ],
  education: [{ degree: 'M.Sc. Statistics', institution: 'University of Leipzig', start: '2016', end: '2018' }],
  skills: ['Excel', 'SQL', 'Python', 'Tableau', 'Photoshop'],
  languages: [{ name: 'English', level: 'C1' }],
  certificates: [{ name: 'Tableau Desktop Specialist', date: '2022' }],
  language: 'en'
})

const I = (text: string, sources: string[] = [], translations: Array<{ source: string; target: string }> = []) => ({
  text,
  sources,
  translations
})
const LABELS = {
  summary: '',
  experience: '',
  education: '',
  skills: '',
  languages: '',
  certificates: '',
  projects: '',
  contact: '',
  present: ''
}

const OUT: TailorOutput = {
  analysis: { requirements: [{ requirement: 'Tableau', priority: 'must', evidence: ['e1.b0'] }], angle: '' },
  sectionOrder: [],
  headline: I('Senior Data Analyst', ['e1.title']),
  summary: I('Data analyst with Tableau dashboards used by 300 store managers.', ['summary', 'e1.b0']),
  experience: [
    {
      id: 'e1',
      title: I('Senior Data Analyst', ['e1.title']),
      bullets: [
        I('Cut weekly reporting time by 40% using Python and SQL.', ['e1.b1']),
        I('Built 14 Tableau dashboards for 300 store managers.', ['e1.b0']),
        I('Migrated the warehouse to Snowflake, saving 25%.', ['e1.b1'])
      ]
    },
    { id: 'e9', title: I('Head of Data', []), bullets: [I('Invented role.', [])] }
  ],
  education: [{ id: 'ed1', degree: I('M.Sc. Statistics', ['ed1.degree']), details: [] }],
  skills: [
    I('SQL', ['skills.1']),
    I('Tableau', ['skills.3']),
    I('Python', ['skills.2']),
    I('Excel', ['skills.0']),
    I('Snowflake', [])
  ],
  languages: [I('English – C1', ['languages.0'])],
  certificates: [],
  projects: [],
  other: [],
  missing: ['Snowflake', 'dbt'],
  labels: LABELS
}

describe('tailoring', () => {
  const { cv, missing } = buildTailored(OUT, MASTER)

  it('keeps only roles that exist in the master CV and gives items stable ids', () => {
    expect(cv.experience.map((r) => r.id)).toEqual(['e1'])
    expect(cv.experience[0]!.bullets.map((b) => b.id)).toEqual(['e1.x0', 'e1.x1', 'e1.x2'])
    expect(missing).toEqual(['Snowflake', 'dbt'])
  })

  it('lists what changed: reworded, reordered and left out', () => {
    const changes = diffCv(MASTER, cv, true)
    const ids = changes.map((c) => c.id)
    expect(ids).toContain('headline')
    expect(ids).toContain('summary')
    expect(ids).toContain('order:skills')
    expect(ids).toContain('word:e1.x0')
    expect(ids).toContain('out:e1.b2')
    expect(ids).toContain('out:e2')
    expect(ids).toContain('out:c1')
    expect(changes.find((c) => c.id === 'out:skills')?.old).toBe('Photoshop')
    // Translated CVs don't list rewording (it is just translation) and can't undo the summary.
    const translated = diffCv(MASTER, cv, false)
    expect(translated.some((c) => c.kind === 'reworded')).toBe(false)
    expect(translated.find((c) => c.id === 'summary')?.revertible).toBe(false)
  })

  it('flags the planted claims and nothing true', () => {
    const changes = diffCv(MASTER, cv, true)
    const shown = applyChoices(MASTER, cv, changes, [], {})
    const warnings = verifyItems(checkableItems(shown, {}), cvFacts(MASTER), { language: 'en' })
    const tokens = warnings.map((w) => `${w.itemId}:${w.token}`).sort()
    expect(tokens).toEqual(['e1.x2:25', 'e1.x2:Snowflake', 'sk4:Snowflake'])
  })

  it('undoes rejected changes and keeps the user’s edits out of the check', () => {
    const changes = diffCv(MASTER, cv, true)
    const shown = applyChoices(
      MASTER,
      cv,
      changes,
      ['word:e1.x0', 'out:e1.b2', 'out:e2', 'order:skills', 'out:skills', 'summary'],
      {
        'e1.x2': 'Wrote the team handbook.'
      }
    )
    expect(shown.summary.text).toBe(MASTER.summary)
    expect(shown.experience.map((r) => r.id)).toEqual(['e1', 'e2'])
    const bullets = shown.experience[0]!.bullets.map((b) => b.text)
    expect(bullets[0]).toBe('Cut weekly reporting time by 40% with Python and SQL.')
    expect(bullets).toContain('Organised the summer team event.')
    expect(bullets).toContain('Wrote the team handbook.')
    expect(shown.skills.map((s) => s.text)).toEqual(['Excel', 'SQL', 'Python', 'Tableau', 'Snowflake', 'Photoshop'])
    const checked = checkableItems(shown, { 'e1.x2': 'Wrote the team handbook.' }).map((i) => i.id)
    expect(checked).not.toContain('e1.x2')
    expect(checked.some((id) => id.startsWith('m:'))).toBe(false)
  })

  it('accepts a faithful Arabic CV that keeps tool names in Latin', () => {
    const ar = buildTailored(
      {
        ...OUT,
        headline: I('محلل بيانات أول', ['e1.title'], [{ source: 'Senior Data Analyst', target: 'محلل بيانات أول' }]),
        summary: I('محلل بيانات بنى 14 لوحة في Tableau يستخدمها 300 مدير متجر.', ['e1.b0']),
        experience: [
          {
            id: 'e1',
            title: I('محلل بيانات أول', ['e1.title'], [{ source: 'Senior Data Analyst', target: 'محلل بيانات أول' }]),
            bullets: [I('خفّض وقت التقارير الأسبوعية بنسبة ٤٠٪ باستخدام Python وSQL.', ['e1.b1'])]
          }
        ],
        skills: [I('SQL', ['skills.1']), I('Python', ['skills.2'])],
        languages: [I('الإنجليزية – C1', ['languages.0'], [{ source: 'English', target: 'الإنجليزية' }])]
      },
      MASTER
    ).cv
    const warnings = verifyItems(checkableItems(ar, {}), cvFacts(MASTER), { language: 'ar' })
    expect(warnings).toEqual([])
  })
})

describe('the page', () => {
  const { cv } = buildTailored(OUT, MASTER)

  it('resolves organisations and dates from the master CV, in the CV’s language', () => {
    const labels = cvLabels('ar')
    expect(localEnd('Present', labels)).toBe('حتى الآن')
    const { cv: page, keys } = resolveCv(MASTER, cv, labels, 'ar')
    expect(page.experience[0]!.organization).toBe('Brightwave Retail GmbH')
    expect(page.experience[0]!.end).toBe('حتى الآن')
    expect(keys['e1.x1']).toBe('e1.b1')
    expect(cvLabels('fr', { summary: 'Profil' }).summary).toBe('Profil')
    expect(cvLabels('de', { summary: 'X' }).summary).toBe('Profil')
  })

  it('prints an ATS page with real text in reading order, in both directions', () => {
    const { cv: page } = resolveCv(MASTER, cv, cvLabels('en'), 'en')
    const doc = atsCvDoc({ cv: page, labels: cvLabels('en'), lang: 'en', dir: 'ltr', marks: new Set(['summary']) })
    const text = doc.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    const order = ['Omar Haddad', 'Summary', 'Experience', 'Senior Data Analyst', 'Brightwave', 'Education', 'Skills']
    let at = -1
    for (const word of order) {
      const i = text.indexOf(word, at + 1)
      expect(i, word).toBeGreaterThan(at)
      at = i
    }
    expect(doc.body).toContain('class="hl"')
    expect(doc.body).not.toMatch(/<table|<img|grid|float/)
    const rtl = atsCvDoc({ cv: page, labels: cvLabels('ar'), lang: 'ar', dir: 'rtl' })
    expect(rtl.dir).toBe('rtl')
    expect(rtl.body).toContain('الخبرة العملية')
    expect(rtl.body).not.toContain('class="hl"')
  })

  it('escapes text and names sources in words', () => {
    const page = { ...MASTER, summary: '<script>x</script>' }
    expect(atsCvDoc({ cv: page, labels: cvLabels('en'), lang: 'en', dir: 'ltr' }).body).not.toContain('<script>')
    expect(describeSource(MASTER, 'e1.b0')).toBe('Senior Data Analyst · Brightwave Retail GmbH')
    expect(describeSource(MASTER, 'skills.2')).toBe('skills')
  })
})

describe('the headline', () => {
  it('keeps to one line by dropping its last parts, never by cutting a word', () => {
    const long = 'Civil Engineer · M.Sc. Civil Engineering, Hydraulic Engineering · Water Resources and Rivers · Spillways and Weirs'
    expect(shortHeadline(long)).toBe('Civil Engineer · M.Sc. Civil Engineering, Hydraulic Engineering')
    expect(shortHeadline(long).length).toBeLessThanOrEqual(HEADLINE_MAX)
    expect(shortHeadline('Data Analyst | SQL')).toBe('Data Analyst | SQL')
    // One long part can't be shortened without changing what it says: the page wraps it instead.
    const single = 'Research Associate for Accessible Web Applications, Data Visualisation and Digital Services'
    expect(shortHeadline(single)).toBe(single)
  })

  it('has its limit in the prompt', () => {
    expect(tailorSystem('en', 'English')).toContain(`at most ${HEADLINE_MAX} characters`)
  })
})

describe('tailor prompts', () => {
  it('grounds the CV in keyed facts and keeps the highlight as emphasis only', () => {
    const user = tailorUser({
      job: { ...EMPTY_JOB, jobTitle: 'Lead Analyst', company: 'Nordlicht', requirements: ['SQL', 'Snowflake'] },
      facts: '[e1.b0] Built 14 Tableau dashboards',
      cvLanguage: 'en',
      code: 'ar',
      name: 'العربية',
      highlight: 'Lead with dashboards'
    })
    expect(user).toContain('TARGET LANGUAGE: Arabic')
    expect(user).toContain('[e1.b0] Built 14 Tableau dashboards')
    expect(user).toContain('emphasis only, not a fact')
    expect(tailorSystem('fr', 'Français')).toContain('professional Français')
    expect(tailorSystem('en', 'English')).toContain('list it under `missing`')
  })
})

describe('lenient answers', () => {
  it('accepts a minimal answer without labels or the rarer sections', () => {
    const parsed = TailorOutput.parse({
      headline: { text: 'Data Analyst', sources: ['headline'] },
      summary: { text: 'Data analyst.', sources: ['summary'] },
      experience: [{ id: 'e1', title: { text: 'Senior Data Analyst' }, bullets: [] }],
      skills: [{ text: 'SQL', sources: ['skills.1'] }]
    })
    expect(parsed.labels).toEqual({})
    expect(parsed.missing).toEqual([])
    const { cv } = buildTailored(parsed, MASTER)
    expect(cv.experience[0]!.title.sources).toEqual(['e1.title'])
  })
})

describe('a CV aimed at the job', () => {
  const WITH_CLUB = cleanCv({
    ...MASTER,
    other: [
      {
        title: 'Volunteering',
        lines: ['Board Member, Chess Club, Leipzig   10/2016 – 06/2018', 'Ran weekly beginner lessons for 20 students.']
      }
    ]
  })
  const club = WITH_CLUB.other[0]!.id

  it('brings back a heading line whose dates the model dropped', () => {
    const out = TailorOutput.parse({
      headline: I('Data Analyst'),
      summary: I('Analyst.'),
      experience: [],
      skills: [],
      other: [{ id: club, title: I('Volunteering', [`${club}.title`]), lines: [I('Taught weekly lessons to 20 students as a chess club board member.', [`${club}.l0`, `${club}.l1`])] }]
    })
    const lines = buildTailored(out, WITH_CLUB).cv.other[0]!.lines.map((l) => l.text)
    expect(lines[0]).toContain('10/2016 – 06/2018')
    expect(lines).toHaveLength(2)
    // A translated CV keeps the model's line: the original words would be in the wrong language.
    expect(buildTailored(out, WITH_CLUB, false).cv.other[0]!.lines).toHaveLength(1)
  })

  it('keeps a reworded description line, and a requirement listed as missing is never "matched"', () => {
    const out = TailorOutput.parse({
      analysis: {
        requirements: [
          { requirement: 'Python', evidence: ['e1.b1'] },
          { requirement: 'Knowledge of ADCP measurements', evidence: ['skills.2'] }
        ]
      },
      headline: I('Data Analyst'),
      summary: I('Analyst.'),
      experience: [],
      skills: [],
      other: [{ id: club, title: I('Volunteering', [`${club}.title`]), lines: [I('Taught weekly beginner lessons to 20 students.', [`${club}.l1`])] }],
      sectionOrder: ['education', 'nonsense', 'experience'],
      missing: ['Knowledge of ADCP measurements (only UVP is shown)']
    })
    const built = buildTailored(out, WITH_CLUB)
    expect(built.cv.other[0]!.lines.map((l) => l.text)).toEqual(['Taught weekly beginner lessons to 20 students.'])
    expect(built.matched.map((m) => m.requirement)).toEqual(['Python'])
    expect(built.cv.order).toEqual(['education', 'experience'])
    expect(diffCv(WITH_CLUB, built.cv, true).some((c) => c.id === 'order:sections')).toBe(true)
  })

  it('measures how far the CV moved, and prints sections in the chosen order', () => {
    const same = TailorOutput.parse({
      headline: I('Data Analyst'),
      summary: I(MASTER.summary, ['summary']),
      experience: [{ id: 'e1', title: I('Senior Data Analyst', ['e1.title']), bullets: [I(MASTER.experience[0]!.bullets[0]!, ['e1.b0'])] }],
      skills: []
    })
    expect(tailorDepth(MASTER, buildTailored(same, MASTER).cv)).toEqual({ summaryKept: 1, bulletsChanged: 0 })
    const moved = { ...buildTailored(same, MASTER).cv, order: ['education' as const] }
    const { cv } = resolveCv(MASTER, moved, cvLabels('en'), 'en')
    const html = atsCvDoc({ cv, labels: cvLabels('en'), lang: 'en', dir: 'ltr', order: moved.order }).body
    expect(html.indexOf('>Education<')).toBeLessThan(html.indexOf('>Experience<'))
  })
})
