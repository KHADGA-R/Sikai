import { expect, test } from '@playwright/test';

test('a paid session goes through checkout and holds one seat', async ({page,request}) => {
  const account=async (role: 'instructor' | 'student',name: string) => {
    const response=await request.post('/api/auth/register',{data:{
      role,name,email:`${role}-${crypto.randomUUID()}@paid-live.example`,password:'PaidLiveTest123!',
    }});
    expect(response.status()).toBe(201);
    return (await response.json()).token as string;
  };
  const teacher=await account('instructor','Paid Music Teacher');
  const headers={Authorization:'Bearer '+teacher};
  const profile=await request.put('/api/live-classes/teacher',{headers,data:{subject:'Music',bio:'Music lessons',languages:'English'}});
  expect(profile.ok()).toBeTruthy();
  const slot=await request.post('/api/live-classes/slots',{headers,data:{
    start:Date.now()+3600_000,minutes:45,capacity:1,meetingUrl:'',paidTitle:'Private music lesson',paidPrice:10,
  }});
  expect(slot.status()).toBe(201);
  const {id:teacherId}=await profile.json();
  const {id:slotId}=await slot.json();
  const student=await account('student','Paid Music Learner');
  await page.addInitScript(token => sessionStorage.setItem('sikai.api-token',token),student);
  await page.goto(`/live-classes?teacher=${teacherId}&slot=${slotId}`);
  await expect(page.getByRole('button',{name:/Private music lesson.*USD 10\.00/})).toBeVisible();
  await page.getByRole('button',{name:'Continue to payment'}).click();
  await expect(page.getByRole('heading',{name:'Live class checkout'})).toBeVisible();
  await expect(page.getByText(/Seat hold expires/)).toBeVisible();
  await expect(page.locator('app-checkout-summary')).toContainText('10.00');
  await expect(page.getByRole('heading',{name:'Your live class is booked'})).toHaveCount(0);
  const bookings=await request.get('/api/live-classes/bookings',{headers:{Authorization:'Bearer '+student}});
  expect(await bookings.json()).toEqual([]);
  const slots=await request.get('/api/live-classes/slots');
  expect((await slots.json()).find((entry:{id:string})=>entry.id===slotId)).toBeUndefined();
});

test('a teacher publishes a paid group session at a per-student price', async ({page,request}) => {
  const registration=await request.post('/api/auth/register',{data:{
    role:'instructor',name:'Group Music Teacher',email:`teacher-${crypto.randomUUID()}@paid-live.example`,password:'PaidLiveTest123!',
  }});
  expect(registration.status()).toBe(201);
  const {token}=await registration.json();
  const headers={Authorization:'Bearer '+token};
  const profile=await request.put('/api/live-classes/teacher',{headers,data:{subject:'Music',bio:'Group music lessons',languages:'English'}});
  expect(profile.ok()).toBeTruthy();
  await page.addInitScript(value => sessionStorage.setItem('sikai.api-token',value),token);
  await page.goto('/live-classes');
  await page.locator('.live-tabs').getByRole('button',{name:'Set availability',exact:true}).click();
  await page.getByRole('combobox',{name:'Class type',exact:true}).selectOption('paid-group');
  const subject=page.getByRole('combobox',{name:'Subject',exact:true});
  await expect(subject).toHaveValue('Music');
  await subject.selectOption('SEE Preparation');
  await page.getByLabel('Session title',{exact:true}).fill('Group music practice');
  await page.getByLabel('Price per student (USD)',{exact:true}).fill('12.50');
  await page.getByLabel('Student seats',{exact:true}).fill('3');
  const localStart=await page.evaluate(() => {
    const date=new Date(Date.now()+3_600_000);
    return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  });
  await page.getByLabel('Start date and time',{exact:true}).fill(localStart);
  await page.getByRole('button',{name:'Publish paid session',exact:true}).click();
  await expect(page.getByText('Paid session published.',{exact:true})).toBeVisible();
  await expect(page.locator('.availability-row').filter({hasText:'Group music practice'})).toContainText('Paid group session');
  const row=page.locator('.availability-row').filter({hasText:'Group music practice'});
  await row.getByRole('button',{name:'Edit schedule'}).click();
  const newStart=await page.evaluate(() => {
    const date=new Date(Date.now()+7_200_000);
    return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  });
  await row.getByLabel(/New date and time/).fill(newStart);
  await row.getByRole('button',{name:'Save session time'}).click();
  await expect(page.getByText('Session schedule updated.',{exact:true})).toBeVisible();
  const expectedStart=await page.evaluate(value => new Date(value).getTime(),newStart);
  const offerLoaded=page.waitForResponse(response => response.url().endsWith('/offer') && response.request().method()==='GET' && response.ok());
  await row.getByText('Edit class offer',{exact:true}).click();
  await offerLoaded;
  const [offerStart,offerEnd]=await page.evaluate(() => [-5,60].map(minutes => {
    const date=new Date(Date.now()+minutes*60_000);
    return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  }));
  await row.getByLabel('Offer price (USD)',{exact:true}).fill('10.00');
  await row.getByLabel('Offer starts',{exact:true}).fill(offerStart);
  await row.getByLabel('Offer ends',{exact:true}).fill(offerEnd);
  await row.getByRole('button',{name:'Save offer',exact:true}).click();
  await expect(row.getByText('Offer saved.',{exact:true})).toBeVisible();
  const slots=await request.get('/api/live-classes/slots');
  expect((await slots.json()).find((slot:{paidTitle?:string}) => slot.paidTitle==='Group music practice'))
    .toMatchObject({paidPrice:12.5,offerPrice:10,capacity:3,seatsRemaining:3,subject:'SEE Preparation',start:expectedStart,end:expectedStart+45*60_000});
  await page.goto('/');
  const card=page.getByRole('region',{name:'Upcoming Live Classes'}).getByRole('article').filter({hasText:'Group music practice'});
  await expect(card).toContainText('20% off');
  await expect(card.locator('del')).toContainText(/USD\s+12\.50/);
  await expect(card).toContainText(/USD\s+10\.00\s+per student/);
});
