const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('../../../sikai-frontend/node_modules/playwright');

const root = __dirname;
const bands = [
  { age: '5–7', code: '5-7', id: '762956b7-426d-4262-990f-d432dd465f07', minutes: 45,
    timing: [5, 5, 10, 10, 10, 5], vocabulary: '250–400', output: '1–2 minutes', writing: '2–5 short sentences with support',
    model: 'Use pictures or objects and model the examples aloud. Ask learners to point, echo, then say one word independently.',
    literacy: 'Trace or copy a target symbol or word. Offer letter tiles, pointing, or an oral response as alternatives.',
    practice: ['Use puppets or a teacher-drawn picture. Let the learner point or act, then say the answer.',
      'Run a short show-and-tell or a picture hunt. Repeat the same exchange once with a new object or picture.'],
    check: 'Ask the learner to point to or say one item on their own. Record what they could do and one prompt they still need.',
    homework: 'Choose one picture or object, name it aloud, and draw or trace one related word.',
    worksheet: ['Point to one example. Say it twice. Draw it or trace one letter.', 'Show or draw your answer. Say one sentence using the model.'] },
  { age: '8–10', code: '8-10', id: '762956b7-426d-4262-990f-d432dd465f10', minutes: 50,
    timing: [5, 5, 10, 10, 15, 5], vocabulary: '400–700', output: '2–4 minutes', writing: '5–10 connected sentences by year end',
    model: 'Display the examples on the whiteboard, read them together, then swap one word and read the changed example.',
    literacy: 'Read two familiar items and write two new examples. Use a word bank or sentence frame for support.',
    practice: ['Use a matching or sorting challenge with word cards. Ask partners to explain one placement aloud.',
      'Rehearse a short paired exchange. Switch roles and change one detail, then share one exchange with the class.'],
    check: 'Ask for one oral example and one written or read-back example. Give feedback on meaning and one form.',
    homework: 'Read the word bank aloud, then write two or three examples or practice a short dialogue with someone.',
    worksheet: ['Match or label two examples. Write one more example on your own.', 'Write a short exchange or two connected sentences. Read them to a partner.'] },
  { age: '11–14', code: '11-14', id: '762956b7-426d-4262-990f-d432dd465f14', minutes: 60,
    timing: [5, 5, 15, 15, 15, 5], vocabulary: '600–1,000', output: '3–5 minutes', writing: '80–150 words on a familiar topic by year end',
    model: 'Read the examples independently first, then compare how meaning, spelling, or tone changes with one substitution.',
    literacy: 'Annotate two examples, write your own, and have a partner review it for clarity and accurate word choice.',
    practice: ['Give partners different clues or roles. Require one reason for a choice and one follow-up question.',
      'Run a short interview, role-play, or report. Switch roles, add an unscripted detail, and revise after feedback.'],
    check: 'Ask for an independent response with a reason or detail, then note one strength and one revision.',
    homework: 'Write a short reflection or dialogue and rehearse its spoken version. Early beginners may use a sentence frame.',
    worksheet: ['Record two observations. Explain one distinction or choice in Nepali with support as needed.', 'Draft an exchange or short paragraph. Underline a detail you added independently.'] },
];

const stages = ['Warm-up', 'Review', 'Model', 'Read and write', 'Interactive practice', 'Exit check'];
const escape = value => value.replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const grammar = [
  'Introductions with मेरो नाम and म … हुँ', 'Possessives मेरा, मेरो and मेरी in context',
  'Demonstratives यो, त्यो, यहाँ and त्यहाँ', 'Preferences with मलाई … मन पर्छ',
  'Present tense for routines', 'Question words and respectful address', 'Adjectives and plurals',
  'Past and future time cues', 'Connectors र, तर and किनभने', 'Honorifics in respectful speech',
  'Word classes and postpositions मा, बाट and सम्म', 'Review and independent communication',
];

(async () => {
  const syllabus = JSON.parse(await fs.readFile(path.join(root, 'syllabus.json'), 'utf8'));
  if (syllabus.length !== 12 || syllabus.some(unit => unit.weeks.length !== 4)) throw new Error('Syllabus must contain 48 weeks.');
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage();
    const bundle = [];
    for (const band of bands) {
      const title = 'Nepali Language & Heritage · Ages ' + band.age;
      const handbook = [
        '# ' + title,
        'Editable teacher guide. Based on the supplied Nepali Curriculum master syllabus, pages 2–18.',
        '## Program',
        `48 teaching weeks, 2 live classes per week, ${band.minutes} minutes per class. Allow four flexible break weeks. Suggested class size 6–8. Placement uses age and proficiency. Vocabulary goal ${band.vocabulary}; final presentation ${band.output}; writing goal ${band.writing}. These are year-end goals to adapt to each learner.`,
        '## Placement and feedback',
        'Before class, ask for a greeting, one everyday word, recognition of a letter, and an age-appropriate spoken or written response. Start at the learner’s level. Track four levels: Emerging, Developing, Independent, Confident. Record growth and specific evidence.',
        'Every class ends with an exit check. Assign weekly home practice. Each month, collect a vocabulary check, speaking sample and project. Review progress in weeks 12, 24, 36 and 48.',
        'Final score out of 100: speaking 30, listening 20, reading 20, writing 20, grammar and culture 10. Offer live or offline alternatives for recordings and use fictional examples when students prefer privacy.',
      ];
      const topics = [];
      for (const [index, unit] of syllabus.entries()) {
        const month = String(index + 1).padStart(2, '0');
        const moduleTitle = `Month ${month} · ${unit.name} · ${unit.ne}`;
        const resource = `nepali-${band.code}-month-${month}.pdf`;
        const objective = `${unit.goal} Grammar: ${grammar[index]}. Project: ${unit.project}`;
        handbook.push('## ' + moduleTitle, objective, '**Model** ' + unit.model);
        const lessons = [];
        const sheets = [];
        for (const [offset, week] of unit.weeks.entries()) {
          const weekNumber = index * 4 + offset + 1;
          const [first, second, words, firstGoal, secondGoal] = week;
          for (const [classIndex, topic] of [first, second].entries()) {
            const goal = [firstGoal, secondGoal][classIndex];
            const lessonTitle = `Week ${String(weekNumber).padStart(2, '0')} · Class ${classIndex + 1} · ${topic}`;
            const activities = [
              'Open with नमस्ते. Use one gesture or question about today’s topic.',
              classIndex === 0 ? 'Recall one useful word from the previous week or ask what learners already know.' : 'Retrieve one example from the first class this week.',
              band.model + ' Focus on ' + topic + '.',
              band.literacy,
              goal + ' ' + band.practice[classIndex],
              band.check,
            ];
            const lines = [
              'Learning goal: ' + goal, 'Word bank: ' + words, 'Monthly language model: ' + unit.model,
              'Grammar focus: ' + grammar[index] + '.',
              ...activities.map((activity, i) => `${stages[i]} (${band.timing[i]} min): ${activity}`),
              'Student practice: Open this module workbook to page ' + (offset * 2 + classIndex + 1) + '.',
              classIndex === 1 ? 'Home practice: ' + band.homework : 'Look ahead: ' + second + '.',
            ];
            if (offset === 3 && classIndex === 1) lines.push('Monthly project: ' + unit.project);
            const description = lines.join('\n\n');
            lessons.push({id: `lesson-${weekNumber}-${classIndex + 1}`, title: lessonTitle, kind:'pdf',
              duration: band.minutes * 60, chapters: [], description, fileName: resource, resource});
            handbook.push('### ' + lessonTitle, description);
            sheets.push(`<article><header>SIKAI · AGES ${band.age} · MONTH ${month}</header>
              <h1>${escape(lessonTitle)}</h1><p lang="ne" class="ne">${escape(unit.ne)}</p>
              <h2>Today’s goal</h2><p>${escape(goal)}</p>
              <h2>Say and read</h2><p lang="ne" class="ne">${escape(words)}</p>
              <h2>Try this model</h2><p lang="ne" class="ne">${escape(unit.model)}</p>
              <h2>Your turn</h2><p>${escape(band.worksheet[classIndex])}</p>
              <div class="writing"></div><div class="writing"></div><div class="writing"></div>
              ${offset === 3 && classIndex === 1 ? '<h2>Monthly project</h2><p>' + escape(unit.project) + '</p>' : ''}
              <footer>Week ${weekNumber} · Class ${classIndex + 1}</footer></article>`);
          }
        }
        await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>
          @page{size:A4;margin:18mm}body{font:14px "Segoe UI",sans-serif;color:#142943;margin:0}
          article{break-after:page}article:last-child{break-after:auto}
          header{background:#004c45;color:white;padding:12px 16px;letter-spacing:.1em;font-weight:700}
          h1{font-size:25px;margin:18px 0 8px}h2{font-size:15px;margin:19px 0 4px;color:#004c45}
          p{margin:4px 0 8px}.ne{font-family:"Nirmala UI",Mangal,sans-serif;font-size:${band.code === '5-7' ? 24 : 20}px}
          .writing{height:30px;border-bottom:1px solid #abbfc0}footer{font-size:11px;margin-top:22px;color:#40566b}
          </style>${sheets.join('')}</html>`);
        await page.pdf({ path: path.join(root, resource), printBackground: true, preferCSSPageSize: true });
        topics.push({id:`month-${month}`, title: moduleTitle, objective, lessons});
      }
      await fs.writeFile(path.join(root, `Teacher guide - Ages ${band.code}.md`), handbook.join('\n\n') + '\n');
      bundle.push({id:band.id, title, description:`A one-year beginner Nepali language and heritage course for ages ${band.age}. 48 weeks, two ${band.minutes}-minute classes per week, and 12 themed modules.`,
        category:'Languages', subcategory:'Nepali', level:'BEGINNER', price:0, durationHours:96*band.minutes/60,
        emoji:'📚', accent:'teal', language:'Nepali and English', published:false,
        audience:`Learners ages ${band.age}. Placement and support are adjusted to current ability.`,
        prerequisites:'No prior Nepali required.', outcomes:`Use Nepali in familiar situations, read and write at an age-appropriate level, and give a ${band.output} final presentation.`,
        updatedAt:Date.now(), topics});
      console.log(`Prepared ${title}: ${topics.length} modules, ${topics.flatMap(t => t.lessons).length} live lesson plans.`);
    }
    await fs.writeFile(path.join(root, 'course-drafts.json'), JSON.stringify(bundle, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
