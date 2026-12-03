import { expect, test } from '@playwright/test';

test.use({timezoneId:'America/Los_Angeles'});

test('homepage cards show paid, demo and series sessions and open the selected time', async ({page,request}) => {
  const createTeacher=async (subject: string) => {
    const registration=await request.post('/api/auth/register',{data:{
      role:'instructor',name:`${subject} Teacher`,email:`teacher-${crypto.randomUUID()}@discovery.example`,password:'DiscoveryTest123!',
    }});
    expect(registration.status()).toBe(201);
    const headers={Authorization:'Bearer '+(await registration.json()).token};
    const profile=await request.put('/api/live-classes/teacher',{headers,data:{subject,bio:'Live classes',languages:'English'}});
    expect(profile.ok()).toBeTruthy();
    return {headers,id:(await profile.json()).id};
  };
  const music=await createTeacher('Music');
  const dance=await createTeacher('Dance & Performing Arts');
  const begin=Date.now()+1_800_000;
  const paid=await request.post('/api/live-classes/slots',{headers:music.headers,data:{
    start:begin,minutes:45,capacity:3,meetingUrl:'',paidTitle:'Madal rhythm practice',paidPrice:12.5,
    sessionSubject:'K–12 Maths',
  }});
  expect(paid.status()).toBe(201);
  const {id:paidId}=await paid.json();
  const demo=await request.post('/api/live-classes/slots',{headers:dance.headers,data:{
    start:begin+3_600_000,minutes:15,capacity:1,meetingUrl:'',demoSubject:'Dance & Performing Arts',demoLevel:'Beginner',
    sessionTitle:'Try folk dance',
  }});
  expect(demo.status()).toBe(201);
  const {id:demoId}=await demo.json();
  const series=await request.post('/api/live-classes/cohorts',{headers:music.headers,data:{
    title:'Weekly music practice',timezone:'UTC',sessions:3,
    first:{start:begin+2*24*60*60_000,minutes:30,meetingUrl:'',capacity:5,sessionSubject:'Arts & Crafts'},
  }});
  expect(series.status()).toBe(201);
  const {id:cohortId}=await series.json();
  const slots=await request.get('/api/live-classes/slots');
  expect(slots.ok()).toBeTruthy();
  const seriesSlots=(await slots.json()).filter((slot:{cohortId?:string}) => slot.cohortId===cohortId);
  expect(seriesSlots.map((slot:{subject:string}) => slot.subject)).toEqual(Array(3).fill('Arts & Crafts'));
  await page.goto('/');
  const discovery=page.getByRole('region',{name:'Upcoming Live Classes'});
  const card=(title:string) => discovery.getByRole('article').filter({has:page.getByRole('heading',{name:title,exact:true})});
  const paidCard=card('Madal rhythm practice');
  await expect(paidCard).toContainText('Group class');
  await expect(paidCard).toContainText('K–12 Maths');
  await expect(paidCard.locator('.live-low-seats')).toHaveText('3 seats left');
  await expect(paidCard.locator('.live-starting-soon')).toHaveText(/^Starts in \d+m$/);
  await expect(paidCard).toContainText('USD 12.50 per student');
  const localTime=await page.evaluate(start => new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit'}).format(start),begin);
  await expect(paidCard.locator('time')).toContainText(localTime);
  await expect(paidCard.getByRole('link',{name:/Book class/})).toHaveAttribute('href',new RegExp(`teacher=${music.id}&slot=${paidId}`));
  await expect(card('Weekly music practice')).toContainText('Weekly series');
  await expect(card('Weekly music practice')).toContainText('Arts & Crafts');
  await expect(card('Weekly music practice')).toContainText('5 seats left');
  await expect(card('Weekly music practice').locator('.live-low-seats, .live-starting-soon')).toHaveCount(0);
  await expect(card('Try folk dance')).toContainText('One-to-one session');
  await card('Weekly music practice').getByRole('link',{name:/Book series/}).click();
  await expect(page.getByRole('button',{name:/Weekly music practice/})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.series-dates li')).toHaveCount(3);
  await expect(page.getByRole('button',{name:'Log in to book'})).toBeVisible();
  await page.goto('/');
  await page.locator('#learning-categories').getByRole('link',{name:/K–12 Maths/}).click();
  await expect(page.getByRole('combobox',{name:'Filter category',exact:true})).toHaveValue('K–12 Maths');
  await expect(page.getByRole('heading',{name:'K–12 Maths Courses',exact:true})).toBeVisible();
  await expect(paidCard).toBeVisible();
  await expect(discovery.getByRole('article')).toHaveCount(1);
  await page.locator('#learning-categories').getByRole('link',{name:/Music/}).click();
  await expect(page.getByRole('heading',{name:'Music Courses',exact:true})).toBeVisible();
  await expect(discovery.getByRole('link',{name:'View all live classes'})).toHaveAttribute('href', /subject=Music/);
  await page.getByRole('combobox',{name:'Filter category',exact:true}).selectOption('All');
  await expect(page.getByRole('heading',{name:'All Courses',exact:true})).toBeVisible();
  await expect(card('Try folk dance')).toBeVisible();
  await discovery.getByRole('combobox',{name:'Filter live classes by subject'}).selectOption('K–12 Maths');
  await expect(discovery.getByRole('article')).toHaveCount(1);
  await paidCard.getByRole('link',{name:/Book class/}).click();
  await expect(page.getByRole('button',{name:/Madal rhythm practice/})).toHaveAttribute('aria-pressed','true');
  await page.goto('/');
  await discovery.getByRole('combobox',{name:'Filter live classes by subject'}).selectOption('Dance & Performing Arts');
  await expect(discovery.getByRole('article')).toHaveCount(1);
  await card('Try folk dance').getByRole('link',{name:/Book free demo/}).click();
  await expect(page).toHaveURL(new RegExp(`/demo-classes.*teacher=${dance.id}&slot=${demoId}`));
  await expect(page.getByRole('button',{name:/Try folk dance/})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'Log in to book'})).toBeVisible();
});
