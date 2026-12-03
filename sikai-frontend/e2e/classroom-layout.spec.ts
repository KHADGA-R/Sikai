import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test('students can follow the teacher, browse independently, and send participation requests', async ({page:student,context}) => {
  const teacher = await context.newPage();
  const now = Date.now();
  let focus = {view:'', slideId:'blank'};
  let revision = 1;
  let participation: {id:string; kind:string; studentName:string}[] = [];
  const setup = async (page: Page, instructor: boolean) => {
    await page.setViewportSize({width:1280,height:850});
    await page.addInitScript(() => sessionStorage.setItem('sikai.api-token','teacher-view-test'));
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = [];
      if (path === '/api/auth/me') body = {id:instructor?'teacher':'learner', role:instructor?'instructor':'student', name:'Participant'};
      if (path === '/api/me/progress') body = {};
      if (path === '/api/me/notifications') body = {items:[], unreadCount:0, total:0, hasMore:false};
      if (path.endsWith('/activities')) body = {active:false};
      if (path.endsWith('/teacher-view')) {
        expect(instructor).toBeTruthy();
        focus = route.request().postDataJSON();
        revision++;
        return route.fulfill({json:{}});
      }
      if (path.endsWith('/participation')) {
        expect(instructor).toBeFalsy();
        participation = [{id:'learner-request', kind:route.request().postDataJSON().kind, studentName:'Learner'}];
        revision++;
        return route.fulfill({json:{}});
      }
      if (path.endsWith('/participation/learner-request')) {
        expect(route.request().method()).toBe('DELETE');
        participation = [];
        revision++;
        return route.fulfill({json:{}});
      }
      if (path.endsWith('/whiteboard')) body = {
        revision, subject:'Maths', instructor, instructorId:'teacher', meetingUrl:'', sikaiVideo:true,
        start:now-60000, end:now+3600000, teacherView:focus.view, teacherSlideId:focus.slideId, participation,
        slides:[{id:'examples',title:'Examples',hasImage:false}], marks:[], notes:[],
      };
      return route.fulfill({json:body});
    });
    await page.goto('/live-classes/follow-test/whiteboard');
  };
  await setup(student,false);
  await setup(teacher,true);
  await expect(student.getByRole('button',{name:'Share my view',exact:true})).toHaveCount(0);
  await teacher.getByRole('button',{name:'Presentation',exact:true}).click();
  await teacher.getByRole('button',{name:'Share my view',exact:true}).click();
  const follow = student.getByRole('button',{name:'Follow teacher',exact:true});
  await expect(follow).toHaveAttribute('aria-pressed','true');
  const actions = student.getByRole('group',{name:'Classroom actions'});
  await expect(actions.getByRole('button',{name:'Follow teacher',exact:true})).toBeVisible();
  await expect(actions.getByRole('button',{name:'Raise hand',exact:true})).toHaveCSS('background-color','rgb(255, 242, 217)');
  await expect(actions.getByRole('button',{name:'Ask for help',exact:true})).toHaveCSS('background-color','rgb(234, 241, 255)');
  await expect(student.getByRole('button',{name:'Presentation',exact:true})).toHaveAttribute('aria-pressed','true');
  await student.getByRole('button',{name:'Whiteboard view',exact:true}).click();
  await expect(follow).toHaveAttribute('aria-pressed','false');
  await teacher.getByRole('button',{name:'Whiteboard view',exact:true}).click();
  await teacher.getByRole('button',{name:'Show slides',exact:true}).click();
  await teacher.getByRole('button',{name:'Examples',exact:true}).click();
  await teacher.getByRole('button',{name:'Activities',exact:true}).click();
  await expect.poll(() => focus).toEqual({view:'activities',slideId:'examples'});
  await expect(student.locator('.activity-panel')).toBeHidden();
  await follow.click();
  await expect(student.locator('.activity-panel')).toBeVisible();
  await student.getByRole('button',{name:'Back to whiteboard',exact:true}).click();
  await expect(follow).toHaveAttribute('aria-pressed','false');
  await student.getByRole('button',{name:'Show slides',exact:true}).click();
  await expect(student.getByRole('button',{name:'Examples',exact:true})).toHaveAttribute('aria-current','page');
  await teacher.getByRole('button',{name:'Stop sharing view',exact:true}).click();
  await expect(follow).toHaveCount(0);
  await student.getByRole('button',{name:'Raise hand',exact:true}).click();
  await expect(student.getByText('Hand raised',{exact:true})).toBeVisible();
  await teacher.getByText('Participation queue (1)',{exact:true}).click();
  await expect(teacher.locator('.participation-queue li')).toContainText('Learner · Hand raised');
  await teacher.getByRole('button',{name:'Mark Learner’s request handled',exact:true}).click();
  await expect(student.getByRole('button',{name:'Raise hand',exact:true})).toBeVisible();
  await student.getByRole('button',{name:'Ask for help',exact:true}).click();
  await expect(teacher.locator('.participation-queue li')).toContainText('Learner · Needs help');
  await student.getByRole('button',{name:'Cancel help request',exact:true}).click();
  await expect(teacher.getByText('Participation queue (0)',{exact:true})).toBeVisible();
});

test('presentation zoom and compact cameras work with either split panel order', async ({page}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.addInitScript(() => sessionStorage.setItem('sikai.api-token', 'classroom-layout-test'));
  const now = Date.now();
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    let result: unknown = [];
    if (url.pathname === '/api/auth/me') result = { id: 'learner', role: 'student', name: 'Learner' };
    else if (url.pathname.endsWith('/whiteboard')) result = {
      revision: 1, subject: 'Math', instructor: false, instructorId: 'teacher', meetingUrl: '',
      start: now - 60000, end: now + 3600000, sikaiVideo: true, slides: [], marks: [], notes: [],
    };
    else if (url.pathname.endsWith('/activities')) result = { active: false };
    else if (url.pathname === '/api/me/progress') result = {};
    else if (url.pathname === '/api/me/notifications') result = {items: [], unreadCount: 0, total: 0, hasMore: false};
    return route.fulfill({ json: result });
  });
  await page.goto('/live-classes/layout-test/whiteboard');
  await page.getByRole('button', {name: 'Presentation', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Join class', exact: true})).toBeVisible();
  await page.locator('.language-trigger').click();
  await page.getByRole('button', {name: 'नेपाली', exact: true}).click();
  await expect(page.getByRole('button', {name: 'क्यामेरा जाँच गर्नुहोस्', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'कक्षामा सहभागी हुनुहोस्', exact: true})).toBeVisible();
  await page.locator('.language-trigger').click();
  await page.getByRole('button', {name: 'English', exact: true}).click();
  // The layout test uses a screen track stub. The separate LiveKit test verifies real media.
  await page.locator('app-classroom-video').evaluate(element => {
    interface Person { id: string; name: string; microphone: boolean; local: boolean; audio: unknown[]; screen?: object; }
    interface VideoPanel {
      state: { set(value: string): void };
      participants: { set(value: Person[]): void };
    }
    const panel = (window as Window & { ng?: { getComponent(element: Element): VideoPanel } }).ng!.getComponent(element);
    panel.participants.set(Array.from({length: 6}, (_, index) => ({
      id: index === 0 ? 'teacher' : 'student-' + index, name: index === 0 ? 'Teacher' : 'Student ' + index,
      microphone: index === 0, local: index === 1, audio: [],
      ...(index === 0 ? { screen: { attach() {}, detach() {} } } : {}),
    })));
    panel.state.set('connected');
  });
  const controls = page.getByRole('group', {name: 'Presentation controls'});
  const videoToolbar = page.locator('.video-controls');
  await expect(videoToolbar.getByRole('button', {name: 'Audio only', exact: true})).toBeVisible();
  const backgroundTrigger = page.getByRole('button', {name: 'Background effects', exact: true});
  const cameraBackground = page.getByRole('dialog', {name: 'Background effects'});
  await backgroundTrigger.click();
  await expect(cameraBackground.getByText('Turn on your camera to use background effects.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cameraBackground).toBeHidden();
  await expect(page.getByRole('button', {name: 'Leave class', exact: true})).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(controls.getByRole('button', {name: 'Zoom in'})).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(controls.getByLabel('Presentation zoom')).toHaveCSS('color', 'rgb(255, 255, 255)');
  const zoom = controls.getByLabel('Presentation zoom');
  const viewport = page.getByRole('region', {name: 'Shared screen viewport'});
  await controls.getByRole('button', {name: 'Zoom in'}).click();
  await expect(zoom).toHaveText('125%');
  await expect.poll(() => viewport.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true);
  await page.getByRole('button', {name: 'Split view'}).click();
  await expect(zoom).toHaveText('125%');
  const sharedVideo = viewport.locator('video');
  await sharedVideo.evaluate(video => {
    Object.defineProperties(video, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 } });
  });
  await controls.getByRole('button', {name: 'Actual size', exact: true}).click();
  await expect.poll(() => sharedVideo.evaluate(video => Math.abs(video.getBoundingClientRect().width - 1920))).toBeLessThan(60);
  await controls.getByRole('button', {name: 'Fit', exact: true}).click();
  await expect(zoom).toHaveText('100%');
  await page.locator('app-classroom-video').evaluate(element => {
    const panel = (window as Window & { ng?: { getComponent(element: Element): {
      participants: { update(fn: (people: {id: string; spotlight?: string; camera?: object}[]) => typeof people): void }
    } } }).ng!.getComponent(element);
    panel.participants.update(people => people.map(person => person.id === 'teacher'
      ? {...person, spotlight: 'teacher', camera: {attach() {}, detach() {}}}
      : person));
  });
  await expect(page.getByRole('figure', {name: 'Class spotlight'})).toBeVisible();
  await expect(page.getByLabel('Teacher camera spotlight')).toBeVisible();
  await expect(page.getByRole('button', {name: /^(Spotlight |End spotlight)/})).toHaveCount(0);
  await page.locator('app-classroom-video').evaluate(element => {
    const panel = (window as Window & { ng?: { getComponent(element: Element): {
      canShare: { set(value: boolean): void }
      camera: { set(value: boolean): void }
      participants: { update(fn: (people: {id: string; local: boolean}[]) => typeof people): void }
    } } }).ng!.getComponent(element);
    panel.canShare.set(true);
    panel.camera.set(true);
    panel.participants.update(people => people.map(person => ({...person, local: person.id === 'teacher'})));
  });
  await expect(videoToolbar.getByRole('button', {name: 'Audio only', exact: true})).toBeVisible();
  await backgroundTrigger.click();
  await expect(cameraBackground.getByRole('button', {name: 'Off', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(cameraBackground.getByRole('button', {name: 'Blur', exact: true})).toBeEnabled();
  await expect(cameraBackground.locator('img')).toHaveCount(3);
  await cameraBackground.getByRole('button', {name: 'Close background effects'}).click();
  await expect(page.getByRole('button', {name: 'Spotlight Student 2', exact: true})).toBeDisabled();
  const teacherStar = page.getByRole('button', {name: 'Spotlight Teacher', exact: true});
  await expect(teacherStar).toBeEnabled();
  await expect(teacherStar).toHaveAttribute('aria-pressed', 'true');
  await expect(controls).toBeHidden();
  // Switching off the spotlighted camera restores the presentation.
  await page.locator('app-classroom-video').evaluate(element => {
    const panel = (window as Window & { ng?: { getComponent(element: Element): {
      participants: { update(fn: (people: {id: string; camera?: object}[]) => typeof people): void }
    } } }).ng!.getComponent(element);
    panel.participants.update(people => people.map(person => person.id === 'teacher' ? {...person, camera: undefined} : person));
  });
  await expect(page.getByRole('figure', {name: 'Class spotlight'})).toHaveCount(0);
  await expect(teacherStar).toBeDisabled();
  await expect(controls).toBeVisible();
  const tiles = page.locator('.video-grid > figure');
  await expect(tiles).toHaveCount(4);
  await page.getByRole('button', {name: '+2 more', exact: true}).click();
  await expect(tiles).toHaveCount(6);
  await page.getByRole('button', {name: 'Camera strip', exact: true}).click();
  await expect(tiles).toHaveCount(4);
  await page.getByRole('button', {name: 'Hide cameras', exact: true}).click();
  await expect(tiles.first()).toBeHidden();
  await page.getByRole('button', {name: 'Swap panels', exact: true}).click();
  const divider = page.getByRole('separator', {name: 'Resize whiteboard and presentation'});
  await expect(divider).toHaveAttribute('aria-valuetext', 'Whiteboard width 52%');
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuetext', 'Whiteboard width 49%');
  await expect(page.locator('.split-view.video-first')).toBeVisible();
  await page.reload();
  await page.getByRole('button', {name: 'Split view'}).click();
  await expect(page.locator('.split-view.video-first')).toBeVisible();
  await expect(divider).toHaveAttribute('aria-valuetext', 'Whiteboard width 49%');
  await page.setViewportSize({width: 720, height: 850});
  await expect(page.getByRole('button', {name: 'Split view'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Presentation', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Whiteboard view', exact: true})).toBeVisible();
});
