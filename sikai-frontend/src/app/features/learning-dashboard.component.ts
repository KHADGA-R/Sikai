import { LanguageService } from '../core/language.service';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { LearnHubStore } from '../core/store.service';

import { lessonProgress } from '../core/learning-progress';
import { formatTime } from '../core/instructor-content';
import { CourseArtworkComponent } from './course-artwork.component';
import { ApiService } from '../core/api.service';
import { OwnedCertificate } from '../core/certificate';
import { AchievementShareComponent } from '../shared/achievement-share.component';
import { AuthService } from '../core/auth.service';
import { LiveClassesService } from '../core/live-classes.service';
import { LiveSlot, nextStudentClass, safeMeetingUrl, studentClassCanJoin, studentClassStatus } from '../core/live-classes';

import { StudentDiscoveryComponent } from './student-discovery.component';

interface DueAssignment { id: string; courseId: number; title: string; dueAt: number | null; submittedAt: number | null; }

@Component({ standalone: true, imports: [RouterLink, DatePipe, CourseArtworkComponent, AchievementShareComponent, StudentDiscoveryComponent], template: `
<section class="container section page-min">
  <div class="section-heading"><h1>{{ language.translate("My Learning") }}</h1></div>
  <nav class="course-section-nav" aria-label="My Learning sections">
    @for (tab of tabs; track tab.id) {
      <a routerLink="/my-learning" [queryParams]="tab.id === 'home' ? {} : {view: tab.id}"
         [attr.aria-current]="view() === tab.id ? 'page' : null">{{language.translate(tab.title)}}</a>
    }
  </nav>
  @if (view() === 'home') {
    <div class="next-actions">
      @if (nextLesson(); as next) {
        <article class="panel"><h2>{{ language.translate("Continue lesson") }}</h2><p>{{next.course.title}} · {{next.lesson.title}}</p>
          @if (next.seconds >= 1) {<p>{{ language.translate('Resume at {time}', {time:formatTime(next.seconds)}) }}</p>}
          @if (next.unlocks) {
            <p>{{ language.translate('Pass this lesson’s quiz with at least {score}% to unlock {lesson}.', {score:next.lesson.quizPassPercent ?? 90, lesson:next.unlocks}) }}</p>
          }
          <a class="button primary" [routerLink]="['/learn', next.course.id]" [queryParams]="{lesson: next.lesson.id}">{{ language.translate("Continue lesson") }}</a></article>
      }
      @if (nextClass(); as booking) {
        <article class="panel upcoming-action">
          <h2>{{ language.translate(booking.start > now() ? "Next live class" : "Current live class") }}</h2>
          @if(booking.paidTitle || booking.cohortTitle || booking.sessionTitle){<strong>{{booking.paidTitle || booking.cohortTitle || booking.sessionTitle}}</strong>}
          <p>{{booking.start | date:'medium':undefined:language.locale()}} · {{language.translate(classStatus())}}</p>
          @if (joinWindow()) {
            @if (meetingUrl(); as url) {
              <a class="button primary" [href]="url" target="_blank" rel="noopener noreferrer"
                (click)="openBoardAfterMeetingClick($event, booking)">{{ language.translate(classJoinLabel()) }}</a>
            } @else {
              <button type="button" class="button primary" [disabled]="joining()" (click)="join(booking)">{{ language.translate(classJoinLabel()) }}</button>
            }
          } @else {
            <a class="button primary" routerLink="/live-classes" [queryParams]="{view:'bookings',focusSlot:booking.id}">{{ language.translate("View booking") }}</a>
          }
          @if (joinError()) { <p role="alert">{{joinError()}}</p> }
        </article>
      } @else if (auth.user()?.role === 'student') {
        <article class="panel upcoming-action">
          <h2>{{ language.translate("Next live class") }}</h2>
          @if (live.error()) { <p>{{ language.translate("Unable to load your live classes.") }}</p> }
          @else if (live.loading()) { <p role="status">{{ language.translate("Checking your bookings…") }}</p> }
          @else { <p>{{ language.translate("No upcoming confirmed classes.") }}</p> }
          <a class="button outline" routerLink="/live-classes" [queryParams]="{view:'bookings'}">{{ language.translate("View my classes") }}</a>
        </article>
      }
      @if (nextAssignment(); as assignment) {
        <article class="panel upcoming-action"><h2>{{ language.translate("Next assignment due") }}</h2><p>{{assignment.title}} · {{assignment.dueAt | date:'medium':undefined:language.locale()}}</p>
          <a class="button outline" routerLink="/my-assignments" [queryParams]="{course: assignment.courseId}"
            [fragment]="'assignment-' + assignment.id">{{ language.translate("View assignment") }}</a></article>
      } @else if (auth.user()?.role === 'student') {
        <article class="panel upcoming-action">
          <h2>{{ language.translate("Next assignment due") }}</h2>
          @if (assignmentError()) { <p role="alert">{{assignmentError()}} <button type="button" (click)="reloadAssignments()">{{ language.translate("Retry") }}</button></p> }
          @else if (assignmentsLoading()) { <p role="status">{{ language.translate("Checking your assignments…") }}</p> }
          @else { <p>{{ language.translate("No upcoming assignments due.") }}</p> }
          <a class="button outline" routerLink="/my-assignments">{{ language.translate("View my assignments") }}</a>
        </article>
      }
    </div>
    @if(auth.user()?.role === 'student'){<app-student-discovery />}
  }
  <div class="dashboard-stats"><div><span>{{ language.translate("Enrolled courses") }}</span><strong>{{rows().length}}</strong></div><div><span>{{ language.translate("Lessons completed") }}</span><strong>{{completedLessons()}}</strong></div><div><span>{{ language.translate("Courses completed") }}</span><strong>{{finished().length}}</strong></div></div>
  @if(view() === 'certificates') {
    <div class="achievement-grid">@for(badge of badges(); track badge.title){<article class="panel achievement" [class.earned]="badge.earned"><div class="badge-symbol" aria-hidden="true">{{badge.earned ? '★' : '◇'}}</div><span class="badge-state">{{badge.earned ? 'Earned' : 'Not earned yet'}}</span><h2>{{badge.title}}</h2><p>{{badge.description}}</p><small>{{badge.current}} / {{badge.target}}</small>@if(badge.earned){<app-achievement-share [text]="'I earned the ' + badge.title + ' achievement on Sikai!'" />}</article>}</div>
    <section class="panel certificate-list">
      <h2>Course certificates</h2>
      @if(certificateError()) {
        <p role="alert">{{certificateError()}} <button class="text-button" type="button" (click)="loadCertificates()">{{ language.translate("Retry") }}</button></p>
      }
      @if(certificatesLoading()) { <p role="status">Loading certificates…</p> }
      @for(cert of certificates(); track cert.id) {
        <p><a [routerLink]="['/certificates/earn', cert.courseId]">{{cert.courseTitle}} certificate</a></p>
      }
      @for(row of eligible(); track row.course.id) {
        <p><a [routerLink]="['/certificates/earn', row.course.id]">Get certificate for {{row.course.title}}</a></p>
      }
      @if(!certificatesLoading() && !certificateError() && !certificates().length && !eligible().length) {
        <p>Complete every lesson in a course to earn a certificate.</p>
      }
    </section>
  } @else {
    @if(view() === 'progress' && rows().length){<div class="panel overall-progress"><h2>Overall progress</h2><div class="progress-line" role="progressbar" aria-label="Overall lesson progress" [attr.aria-valuenow]="overallPercent()" aria-valuemin="0" aria-valuemax="100"><span [style.width.%]="overallPercent()"></span></div><p>{{overallPercent()}}% complete across your enrolled courses</p></div>}
    <div class="learning-grid">@for(row of visibleRows(); track row.course.id){<article class="learning-card"><div class="mini-art"><app-course-artwork [courseId]="row.course.id" [title]="row.course.title" [coverAssetId]="row.course.coverAssetId" /></div><div class="learning-info"><span class="eyebrow purple">{{row.finished ? 'COMPLETED' : row.completed ? 'IN PROGRESS' : 'NOT STARTED'}}</span><h3>{{row.course.title}}</h3><p>by {{row.course.instructor}}</p><div class="progress-line" role="progressbar" [attr.aria-label]="row.course.title + ' progress'" [attr.aria-valuenow]="row.percent" aria-valuemin="0" aria-valuemax="100"><span [style.width.%]="row.percent"></span></div><div class="progress-label">{{row.percent}}% complete · {{row.completed}} of {{row.total}} lessons</div><a class="button primary" [routerLink]="['/learn',row.course.id]">{{row.finished ? 'Review course' : 'Continue learning'}}</a>@if(row.finished){<a class="button outline certificate-link" [routerLink]="['/certificates/earn', row.course.id]">Course certificate</a>}</div></article>} @empty {<div class="empty full"><h2>{{view() === 'completed' ? 'No completed courses yet' : 'Your next chapter starts here'}}</h2><p>{{view() === 'completed' ? 'Complete every lesson in a course to see it here.' : 'Enroll in a course to start tracking your progress.'}}</p><a class="button primary" [routerLink]="rows().length ? '/my-learning' : '/'">{{rows().length ? 'Continue learning' : language.translate("Explore courses")}}</a></div>}</div>
  }
</section>`, styles: [`
  .next-actions { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr)); gap:14px; margin:16px 0 24px; }
  .next-actions h2 { font-size:1rem; }
  .next-actions .panel { display:flex; flex-direction:column; align-items:flex-start; }
  .next-actions p { flex:1; font-size:var(--content-text-size); line-height:var(--content-line-height); }
  .upcoming-action h2, .upcoming-action p { color:var(--ink); }
  .upcoming-action p { font-weight:600; }
  .overall-progress{margin-bottom:24px}.overall-progress p{font-size:var(--content-text-size);color:var(--ink)}.achievement-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px}.achievement{text-align:center;background:#faf8f3}.achievement.earned{background:#fffdf7;border-color:#d5b568}.badge-symbol{font-size:44px;color:var(--ink)}.earned .badge-symbol{color:var(--ink)}.badge-state{display:block;font-size:11px;color:var(--ink);margin:10px 0 18px}.earned .badge-state{color:var(--ink);font-weight:700}.achievement h2{font-size:18px}.achievement p{min-height:42px}.achievement small{color:var(--ink)}.certificate-list{margin-top:24px}.certificate-list a{text-decoration:underline}.certificate-link{margin:8px 0 0}@media(max-width:900px){.achievement-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:480px){.achievement-grid{grid-template-columns:1fr}}
`] })
export class LearningDashboardComponent {
  readonly language = inject(LanguageService);
  private readonly store = inject(LearnHubStore);
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly live = inject(LiveClassesService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  readonly tabs = [
    {id:'home',title:'Overview'}, {id:'progress',title:'Progress'},
    {id:'completed',title:'Completed'}, {id:'certificates',title:'Achievements & certificates'},
  ];
  readonly view = computed(() => this.tabs.find(tab => tab.id === this.params().get('view'))?.id ?? 'home');
  readonly now = signal(Date.now());
  readonly assignments = signal<DueAssignment[]>([]);
  readonly assignmentsLoading = signal(false);
  readonly joining = signal(false);
  readonly joinError = signal('');
  readonly assignmentError = signal('');
  private readonly assignmentRefresh = signal(0);
  readonly nextAssignment = computed(() => this.assignments()
    .filter(item => item.dueAt !== null && item.submittedAt == null && item.dueAt >= this.now())
    .sort((a,b) => a.dueAt! - b.dueAt!)[0]);
  readonly nextClassBooking = computed(() => nextStudentClass(this.live.state(), this.auth.user()?.id, this.now()));
  readonly nextClass = computed(() => this.nextClassBooking()?.slot);
  readonly classStatus = computed(() => {
    const next = this.nextClassBooking();
    return next ? studentClassStatus(next.slot,next.booking,this.now()) : '';
  });
  readonly classJoinLabel = computed(() => this.nextClassBooking()?.booking.joinedAt ? 'Rejoin class' : 'Join live class');
  readonly joinWindow = computed(() => {
    const next = this.nextClassBooking();
    return !!next && studentClassCanJoin(next.slot,next.booking,this.now());
  });
  readonly meetingUrl = computed(() => {
    const url = this.nextClass()?.meetingUrl ?? '';
    return safeMeetingUrl(url) ? url : '';
  });
  readonly nextLesson = computed(() => {
    const courses = this.store.myCourses();
    const suggestion = (course: typeof courses[number], lessonId: number, seconds = 0) => {
      const lessons = this.store.lessons(course.id);
      const index = lessons.findIndex(item => item.id === lessonId && !item.locked);
      if (index < 0) return undefined;
      const lesson = lessons[index];
      return { course, lesson, seconds, unlocks: lesson.hasQuiz && lessons[index + 1]?.locked ? lessons[index + 1].title : '' };
    };
    for (const resume of this.store.resumes()) {
      const course = courses.find(item => item.id === resume.courseId);
      if (!course) continue;
      const completed = this.store.completed(course.id);
      const next = this.store.lessons(course.id).find(item => !item.locked && !completed.includes(item.id));
      const saved = completed.includes(resume.lessonId)
        ? next && suggestion(course, next.id)
        : suggestion(course, resume.lessonId, resume.seconds);
      if (saved) return saved;
    }
    for (const course of courses) {
      const complete = this.store.completed(course.id);
      const lesson = this.store.lessons(course.id).find(item => !item.locked && !complete.includes(item.id));
      if (lesson) return suggestion(course, lesson.id);
    }
    return undefined;
  });
  readonly formatTime = formatTime;
  readonly rows = computed(() => this.store.myCourses().map(course => ({ course, ...lessonProgress(this.store.lessons(course.id), this.store.completed(course.id)) })));
  readonly finished = computed(() => this.rows().filter(row => row.finished));
  readonly certificates = signal<OwnedCertificate[]>([]);
  readonly certificatesLoading = signal(false);
  readonly certificateError = signal('');
  readonly eligible = computed(() => {
    const issued = new Set(this.certificates().map(cert => cert.courseId));
    return this.finished().filter(row => !issued.has(row.course.id));
  });
  readonly visibleRows = computed(() => this.view() === 'completed' ? this.finished() : this.rows());
  readonly completedLessons = computed(() => this.rows().reduce((sum, row) => sum + row.completed, 0));
  readonly overallPercent = computed(() => { const total = this.rows().reduce((sum, row) => sum + row.total, 0); return total ? Math.round(this.completedLessons() / total * 100) : 0; });
  readonly badges = computed(() => [
    { title: 'First Step', description: 'Enroll in your first course.', current: Math.min(this.rows().length, 1), target: 1, earned: this.rows().length > 0 },
    { title: 'First Lesson', description: 'Complete your first lesson.', current: Math.min(this.completedLessons(), 1), target: 1, earned: this.completedLessons() > 0 },
    { title: 'Course Finisher', description: 'Complete every lesson in one course.', current: Math.min(this.finished().length, 1), target: 1, earned: this.finished().length > 0 },
    { title: 'Curious Mind', description: 'Complete 10 lessons across your courses.', current: Math.min(this.completedLessons(), 10), target: 10, earned: this.completedLessons() >= 10 },
    { title: 'Dedicated Learner', description: 'Complete three courses.', current: Math.min(this.finished().length, 3), target: 3, earned: this.finished().length >= 3 },
    { title: 'Lifelong Learner', description: 'Complete five courses.', current: Math.min(this.finished().length, 5), target: 5, earned: this.finished().length >= 5 }
  ]);

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => { if (this.view() === 'certificates') void this.loadCertificates(); });
    effect(onCleanup => {
      this.assignmentRefresh();
      const user = this.auth.user();
      this.assignments.set([]);
      this.assignmentError.set('');
      this.assignmentsLoading.set(false);
      if (user?.role !== 'student' || this.view() !== 'home') return;
      this.assignmentsLoading.set(true);
      let active = true;
      onCleanup(() => active = false);
      this.api.request<DueAssignment[]>('GET', '/my-assignments').then(items => {
        if (active) this.assignments.set(items);
      }).catch(error => { if (active) this.assignmentError.set(error.message); })
        .finally(() => { if (active) this.assignmentsLoading.set(false); });
    });
  }

  reloadAssignments(): void { this.assignmentRefresh.update(count => count + 1); }

  openBoardAfterMeetingClick(event: MouseEvent, slot: LiveSlot): void {
    this.live.openBoardAfterMeetingClick(event, slot, this.now());
  }

  async join(slot: LiveSlot): Promise<void> {
    if (slot.id !== this.nextClass()?.id || !this.joinWindow() || this.joining()) return;
    this.joining.set(true);
    this.joinError.set('');
    try {
      await this.live.openClassroom(slot);
    } catch (error) {
      this.joinError.set(error instanceof Error ? error.message : 'Unable to open the classroom.');
    } finally { this.joining.set(false); }
  }

  async loadCertificates(): Promise<void> {
    this.certificatesLoading.set(true);
    this.certificateError.set('');
    try {
      this.certificates.set(await this.api.request<OwnedCertificate[]>('GET', '/me/certificates'));
    } catch (error) {
      this.certificateError.set((error as Error).message);
    } finally {
      this.certificatesLoading.set(false);
    }
  }
}
