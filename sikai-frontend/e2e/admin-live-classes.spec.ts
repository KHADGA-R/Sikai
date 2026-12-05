import { expect, test } from '@playwright/test';

test('admin publishes a class and the assigned instructor can start it', async ({page,context,request}) => {
  const login=await request.post('/api/auth/login',{data:{email:'admin@e2e.example',password:'E2eAdminPassword123!'}});
  expect(login.ok()).toBeTruthy();
  const adminToken=(await login.json()).token;
  const registration=await request.post('/api/auth/register',{data:{
    role:'instructor',name:'Sikai Platform Instructor',email:crypto.randomUUID()+'@scheduling.example',password:'ScheduleTest123!',
  }});
  expect(registration.status()).toBe(201);
  const instructorToken=(await registration.json()).token;
  const profile=await request.put('/api/live-classes/teacher',{
    headers:{Authorization:'Bearer '+instructorToken},data:{subject:'Music',bio:'Live lessons',languages:'English'},
  });
  expect(profile.ok()).toBeTruthy();
  const teacherId=(await profile.json()).id;
  await page.addInitScript(token => sessionStorage.setItem('sikai.api-token',token),adminToken);
  await page.goto('/admin');
  await page.locator('.admin-sidebar').getByRole('link',{name:'Live Classes',exact:true}).click();
  await page.getByRole('combobox',{name:'Assigned teacher',exact:true}).selectOption(teacherId);
  await expect(page.getByRole('combobox',{name:'Subject',exact:true})).toHaveValue('Music');
  await page.getByRole('combobox',{name:'Subject',exact:true}).selectOption('Languages');
  await page.getByLabel('Session title',{exact:true}).fill('Platform Nepali lesson');
  const start=await page.evaluate(() => {
    const date=new Date(Date.now()+3600_000);
    return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  });
  await page.getByLabel('Start date and time',{exact:true}).fill(start);
  await page.getByLabel('Meeting link (optional)',{exact:true}).fill('https://meet.example.test/platform');
  await page.getByRole('button',{name:'Publish class',exact:true}).click();
  const schedule=page.getByRole('region',{name:'Sikai class schedule'});
  await expect(schedule).toContainText('Platform Nepali lesson');
  await expect(schedule).toContainText('Taught by Sikai Platform Instructor');

  const teacher=await context.newPage();
  await teacher.addInitScript(token => sessionStorage.setItem('sikai.api-token',token),instructorToken);
  await teacher.goto('/live-classes');
  await teacher.locator('.live-tabs').getByRole('button',{name:'Set availability',exact:true}).click();
  const slot=teacher.locator('.availability-row').filter({hasText:'Platform Nepali lesson'});
  await expect(slot).toContainText('Organized by Sikai');
  await expect(slot.getByRole('link',{name:'Start live class'})).toHaveAttribute('href','https://meet.example.test/platform');
  await page.goto('/');
  const card=page.getByRole('region',{name:'Upcoming Live Classes'}).getByRole('article').filter({hasText:'Platform Nepali lesson'});
  await expect(card).toContainText('Organized by Sikai');
  await expect(card).toContainText('Taught by Sikai Platform Instructor');

  await page.goto('/admin');
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('banner').getByRole('link',{name:'Log in',exact:true})).toBeVisible();
  const revoked=await request.get('/api/auth/me',{headers:{Authorization:'Bearer '+adminToken}});
  expect(revoked.status()).toBe(401);
});
