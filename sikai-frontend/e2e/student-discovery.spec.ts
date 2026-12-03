import { expect, test } from '@playwright/test';

test('signed-in student sees recent courses and recommendations with the active offer price', async ({page,request}) => {
  const register = async (role: string) => {
    const response = await request.post('/api/auth/register', {data:{
      role, name:'Discovery ' + role, email:crypto.randomUUID()+'@discovery.test', password:'DiscoveryTest123!',
    }});
    expect(response.status()).toBe(201);
    return (await response.json()).token as string;
  };
  const teacher = await register('instructor');
  const headers = {Authorization:'Bearer ' + teacher};
  const course = await request.post('/api/instructor/courses', {headers,data:{
    title:'Conversational Nepali Discovery', description:'Learn greetings and conversation.', price:100, category:'Languages',
    subcategory:'Nepali', level:'BEGINNER', durationHours:2, emoji:'N', accent:'teal', published:true,
  }});
  expect(course.status()).toBe(201);
  const {id} = await course.json();
  const now = Date.now();
  expect((await request.put(`/api/instructor/courses/${id}/offer`, {headers,data:{price:50,startsAt:now-60_000,endsAt:now+3_600_000}})).ok()).toBeTruthy();
  const student = await register('student');
  await page.addInitScript(token => sessionStorage.setItem('sikai.api-token',token), student);
  const savedView = page.waitForResponse(response => response.url().endsWith(`/course-discovery/views/${id}`) && response.ok());
  await page.goto('/courses/'+id);
  await savedView;
  await page.goto('/');
  const recent = page.getByRole('region',{name:'Recently viewed'});
  await expect(recent.getByRole('link',{name:'Conversational Nepali Discovery'}).first()).toBeVisible();
  await expect(recent.getByText('50% off',{exact:true})).toBeVisible();
  await expect(recent.locator('del')).toContainText(/USD\s+100\.00/);
  const recommendations = page.getByRole('region',{name:'Recommended for you'});
  await recommendations.getByRole('button',{name:'Edit interests'}).click();
  await recommendations.getByRole('checkbox',{name:'Languages',exact:true}).check();
  await recommendations.getByRole('button',{name:'Save interests'}).click();
  await expect(recommendations.getByText('Matches your interest in Languages').first()).toBeVisible();
  await recent.getByRole('button',{name:'Clear history'}).click();
  await expect(recent).toHaveCount(0);
  await expect(recommendations).toBeVisible();
});
