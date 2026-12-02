import { APIRequestContext, expect, test } from '@playwright/test';

async function account(request: APIRequestContext, role: string, name: string) {
  const response = await request.post('/api/auth/register', {data:{
    name, email:`${role}-${crypto.randomUUID()}@weekly.example`, password:'WeeklyTestPass123!', role,
  }});
  expect(response.status()).toBe(201);
  const session = await response.json();
  return {token:session.token as string, headers:{Authorization:'Bearer ' + session.token}};
}

test('publishes a week and returns a submission through the filtered review queue', async ({page,browser,request,baseURL}) => {
  const teacher = await account(request,'instructor','Weekly Teacher');
  const learner = await account(request,'student','Weekly Learner');
  const outsider = await account(request,'instructor','Other Teacher');
  const course = await request.post('/api/instructor/courses',{headers:teacher.headers,data:{
    title:'Weekly fractions',description:'Practice naming and comparing fractions.',category:'Languages',subcategory:'Nepali',
    price:0,level:'BEGINNER',durationHours:1,emoji:'N',accent:'teal',published:true,
  }});
  expect(course.status()).toBe(201);
  const courseId = (await course.json()).id;
  const path = '/api/courses/' + courseId;
  expect((await request.put('/api/me/enrollments/' + courseId,{headers:learner.headers})).ok()).toBeTruthy();
  const activity = await request.post(path + '/assignments/activities',{headers:teacher.headers,data:{
    assignment:{title:'Match the fractions',instructions:'Match each fraction to its name.',kind:'classwork',maxPoints:2},
    activity:{mode:'match',targets:[{id:1,label:'One half'},{id:2,label:'One quarter'}],
      cards:[{id:1,label:'1/2',targetId:1},{id:2,label:'1/4',targetId:2}]},
  }});
  expect(activity.ok()).toBeTruthy();
  const activityId = (await activity.json()).id;
  const schedule = '/api/live-classes';
  expect((await request.put(schedule + '/teacher',{headers:teacher.headers,
    data:{subject:'Languages',bio:'Practice naming fractions',languages:'English'}})).ok()).toBeTruthy();
  const slot = await request.post(schedule + '/slots',{headers:teacher.headers,
    data:{start:Date.now()+180_000,minutes:30,meetingUrl:'',capacity:2}});
  expect(slot.status()).toBe(201);
  const slotId = (await slot.json()).id;
  expect((await request.post(schedule + '/bookings',{headers:learner.headers,
    data:{slotId,goals:'',timezone:'UTC'}})).status()).toBe(201);
  await page.addInitScript(token => sessionStorage.setItem('sikai.api-token',token),teacher.token);
  await page.goto('/courses/' + courseId + '/weekly-plan');
  await page.getByRole('button',{name:'Add week'}).click();
  await page.getByLabel('Learning objective').fill('Recognize one half and one quarter.');
  await page.locator('select[name="slot"]').selectOption({index:1});
  await page.getByRole('checkbox',{name:/Match the fractions/}).check();
  await page.getByRole('button',{name:'Save draft'}).click();
  await expect(page.getByText('Weekly plan draft saved.')).toBeVisible();
  const student = await browser.newPage({baseURL});
  try {
    await student.addInitScript(token => sessionStorage.setItem('sikai.api-token',token),learner.token);
    await student.goto('/learn/' + courseId);
    await student.getByRole('link',{name:'Weekly plan'}).click();
    await expect(student.getByText('No weeks have been published yet.')).toBeVisible();
    await page.getByRole('button',{name:'Edit week'}).click();
    await page.getByRole('button',{name:'Publish week'}).click();
    await expect(page.getByText('Weekly plan published.')).toBeVisible();
    await student.reload();
    await expect(student.getByText('Recognize one half and one quarter.')).toBeVisible();
    await expect(student.getByRole('link',{name:'Open class booking'})).toHaveAttribute('href',
      '/live-classes?view=bookings&focusSlot=' + slotId);
    await expect(student.getByRole('link',{name:'Open activity'})).toHaveAttribute('href',`/courses/${courseId}/assignments/${activityId}/activity`);
    const submission = await request.put(path + '/assignments/' + activityId + '/activity/attempt',{
      headers:learner.headers,data:{revision:0,finish:true,placements:[{cardId:1,targetId:2},{cardId:2,targetId:1}]},
    });
    expect(submission.ok()).toBeTruthy();
    const live = schedule + '/slots/' + slotId + '/activities';
    for (const targets of [[2,1],[1,2]]) {
      const round = await request.post(live,{headers:teacher.headers,data:{assignmentId:activityId}});
      expect(round.ok()).toBeTruthy();
      const answer = await request.put(`${live}/${(await round.json()).runId}/attempt`,{
        headers:learner.headers,data:{revision:0,finish:true,placements:targets.map((targetId,i)=>({cardId:i+1,targetId}))},
      });
      expect(answer.ok()).toBeTruthy();
    }
    await page.getByRole('button',{name:'Commonly missed questions'}).click();
    await expect(page.getByRole('row',{name:'1/2 1 1'})).toHaveCount(2);
    await expect(page.getByRole('heading',{name:/Match the fractions.*Round 2/})).toBeVisible();
    await expect(page.getByRole('row',{name:'1/2 0 1'})).toBeVisible();
    await page.getByRole('link',{name:'Review this week'}).click();
    await expect(page.getByLabel('Week',{exact:true})).not.toHaveValue('');
    await expect(page.getByText('Weekly Learner')).toBeVisible();
    const queueUrl = new URL(page.url());
    const weekId = queueUrl.searchParams.get('week');
    expect((await request.get(`${path}/weekly-plan/${weekId}/insights`,{headers:learner.headers})).status()).toBe(403);
    expect((await request.get(`/api/instructor/review-queue?courseId=${courseId}`,{headers:outsider.headers})).status()).toBe(403);
    await page.getByRole('link',{name:'Open review'}).click();
    await expect(page.getByRole('heading',{name:'Weekly Learner'})).toBeVisible();
    await page.getByLabel('Score out of 2').fill('1');
    await page.getByLabel('Teacher feedback').fill('Review the fraction names.');
    await page.getByLabel('Mistake tag (optional)').fill('Swapped the fractions');
    await page.getByRole('button',{name:'Return grade'}).click();
    await expect(page.getByText('Review saved.')).toBeVisible();
    await page.getByRole('link',{name:'Review next submission'}).click();
    await expect(page.getByText('No submissions match these filters.')).toBeVisible();
    await page.getByLabel('Status').selectOption('reviewed');
    await expect(page.getByText('Weekly Learner')).toBeVisible();
    await page.getByRole('link',{name:'Weekly plan'}).click();
    await page.getByRole('button',{name:'Commonly missed questions'}).click();
    await expect(page.getByText('Swapped the fractions (1)')).toBeVisible();
  } finally { await student.close(); }
});
