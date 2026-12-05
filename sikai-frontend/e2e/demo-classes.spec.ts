import { expect, test } from '@playwright/test';

test('a student books a campaign demo and can rebook after cancelling', async ({page,request}) => {
  const password='DemoClassPassword123!';
  const account=async (role: 'student' | 'instructor',name: string) => {
    const email=`${role}-${crypto.randomUUID()}@demo.example`;
    const response=await request.post('/api/auth/register',{data:{email,password,role,name}});
    expect(response.status()).toBe(201);
    return {email,headers:{Authorization:'Bearer '+(await response.json()).token}};
  };
  const teacher=await account('instructor','Demo Music Teacher');
  const student=await account('student','Demo Learner');
  const live='/api/live-classes';
  const profile=await request.put(live+'/teacher',{headers:teacher.headers,
    data:{subject:'Music',languages:'English and Nepali',bio:'Learn music with me.'}});
  expect(profile.ok()).toBeTruthy();
  const {id:teacherId}=await profile.json();
  const start=Date.now()+60*60*1000;
  const publish=async (time: number,demo: boolean) => {
    const slot=await request.post(live+'/slots',{headers:teacher.headers,data:{
      start:time,minutes:demo?15:30,capacity:demo?4:1,meetingUrl:'',...(demo?{demoSubject:'Music',demoLevel:'Beginner'}:{}),
    }});
    expect(slot.status()).toBe(201);
    return (await slot.json()).id as string;
  };
  const first=await publish(start,true);
  const second=await publish(start+60*60*1000,false);
  const convert=`${live}/slots/${second}/demo`;
  const demo={subject:'Music',level:'Beginner'};
  expect((await request.patch(convert,{headers:student.headers,data:demo})).status()).toBe(403);
  expect((await request.patch(convert,{headers:teacher.headers,data:demo})).status()).toBe(200);
  await publish(start+120*60*1000,false);
  await page.goto('/?utm_campaign=music-launch');
  await page.getByRole('link',{name:'Book a free demo',exact:true}).click();
  await expect(page).toHaveURL(/\/demo-classes\?utm_campaign=music-launch$/);
  await expect(page.getByRole('heading',{name:'Book a free demo'})).toBeVisible();
  const demos=page.locator('.slot-list button');
  await expect(demos).toHaveCount(2);
  await expect(demos.first()).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Log in to book'}).click();
  await page.getByPlaceholder('Email',{exact:true}).fill(student.email);
  await page.getByPlaceholder('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Log In',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`/demo-classes.*${teacherId}.*${first}.*music-launch`));
  await page.getByRole('button',{name:'Confirm free demo'}).click();
  await expect(page.getByText('Your free demo is confirmed.')).toBeVisible();
  const bookings=await request.get(live+'/bookings',{headers:teacher.headers});
  expect((await bookings.json()).find((row: {slotId: string})=>row.slotId===first)?.demoCampaign).toBe('music-launch');
  const bookSecond=()=>request.post(live+'/bookings',{headers:student.headers,
    data:{slotId:second,goals:'',timezone:'UTC'}});
  expect((await bookSecond()).status()).toBe(409);
  await page.once('dialog',dialog=>dialog.accept()).getByRole('button',{name:'Cancel booking'}).click();
  await expect(page.getByText('Booking cancelled.')).toBeVisible();
  expect((await bookSecond()).status()).toBe(201);
});
