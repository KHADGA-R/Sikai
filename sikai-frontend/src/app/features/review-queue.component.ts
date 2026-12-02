import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { LanguageService } from '../core/language.service';

interface Submission {
  assignmentId: string; assignmentTitle: string; courseId: number; courseTitle: string;
  studentId: string; studentName: string; submittedAt: number; reviewed: boolean;
}
interface Queue {
  courses: {id: number; title: string}[]; weeks: {id: string; startsOn: string}[];
  submissions: Submission[]; hasMore: boolean;
}

@Component({
  standalone: true,
  imports: [DatePipe, RouterLink],
  template: `
    <section class="container section review-queue">
      <a class="back" routerLink="/instructor/courses">{{ language.translate('Back to My Courses') }}</a>
      <h1>{{ language.translate('Review queue') }}</h1>
      @if (course()) { <a [routerLink]="['/courses',course(),'weekly-plan']">{{ language.translate('Weekly plan') }}</a> }
      @if (error()) { <p class="error-note" role="alert">{{ language.translate(error()) }}</p> }
      @if (queue(); as data) {
        <div class="panel queue-filters">
          <label>{{ language.translate('Course') }}
            <select [attr.aria-label]="language.translate('Course')" [value]="course()" (change)="filter({course:$any($event.target).value || null,week:null})">
              <option value="">{{ language.translate('All courses') }}</option>
              @for (entry of data.courses; track entry.id) {
                <option [value]="entry.id" [selected]="course() === entry.id.toString()">{{entry.title}}</option>
              }
            </select>
          </label>
          <label>{{ language.translate('Week') }}
            <select [attr.aria-label]="language.translate('Week')" [value]="week()" [disabled]="!course()" (change)="filter({week:$any($event.target).value || null})">
              <option value="">{{ language.translate('All weeks') }}</option>
              @for (entry of data.weeks; track entry.id) {
                <option [value]="entry.id" [selected]="week() === entry.id">{{entry.startsOn | date:'mediumDate':undefined:language.locale()}}</option>
              }
            </select>
          </label>
          <label>{{ language.translate('Status') }}
            <select [attr.aria-label]="language.translate('Status')" [value]="status()" (change)="filter({status:$any($event.target).value})">
              @for (entry of statuses; track entry.id) {
                <option [value]="entry.id" [selected]="status() === entry.id">{{ language.translate(entry.label) }}</option>
              }
            </select>
          </label>
        </div>
        @for (row of data.submissions; track row.assignmentId + ':' + row.studentId) {
          <article class="panel queue-row">
            <div><strong>{{row.studentName}}</strong><p>{{row.assignmentTitle}} · {{row.courseTitle}}</p>
              <small>{{row.submittedAt | date:'medium':undefined:language.locale()}} · {{ language.translate(row.reviewed ? 'Reviewed' : 'Needs review') }}</small>
            </div>
            <a class="button outline" [routerLink]="reviewPath(row)" [queryParams]="reviewParams(row)">{{ language.translate('Open review') }}</a>
          </article>
        } @empty {
          <p>{{ language.translate('No submissions match these filters.') }}</p>
        }
        <div class="queue-nav">
          @if (page()>0) { <button class="button outline" type="button" (click)="filter({page:page()-1},false)">{{ language.translate('Previous page') }}</button> }
          @if (data.hasMore) { <button class="button outline" type="button" (click)="filter({page:page()+1},false)">{{ language.translate('Next page') }}</button> }
        </div>
      } @else if (!error()) { <p role="status">{{ language.translate('Loading review queue…') }}</p> }
    </section>
  `,
  styles: [`
    .review-queue { max-width: 960px; }
    h1 { margin: 0 0 10px; }
    .queue-filters { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(180px,100%),1fr)); gap: 12px; margin-block: 14px; padding: 14px; }
    label { display: grid; gap: 5px; font-weight: 650; }
    .queue-row, .queue-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .queue-row { justify-content: space-between; margin-bottom: 8px; padding: 14px; }
    .queue-row p { margin: 4px 0; font-size: var(--content-text-size); line-height: var(--content-line-height); }
  `],
})
export class ReviewQueueComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  readonly course = computed(() => this.query().get('course') ?? '');
  readonly week = computed(() => this.query().get('week') ?? '');
  readonly status = computed(() => this.query().get('status') ?? 'pending');
  readonly page = computed(() => Math.max(0,Number(this.query().get('page')) || 0));
  readonly queue = signal<Queue | null>(null);
  readonly error = signal('');
  readonly statuses = [{id:'pending',label:'Needs review'},{id:'reviewed',label:'Reviewed'},{id:'all',label:'All submissions'}];
  private requestId = 0;

  constructor() {
    effect(() => {
      const params = new URLSearchParams({status:this.status(),page:String(this.page())});
      if (this.course()) params.set('courseId',this.course());
      if (this.week()) params.set('weekId',this.week());
      void this.load(params,this.query().get('next') === '1');
    });
  }

  filter(params: Record<string,string | number | null>, reset = true): void {
    void this.router.navigate([], {relativeTo:this.route,queryParams:{...(reset ? {page:null} : {}),...params,next:null},queryParamsHandling:'merge'});
  }

  reviewPath(row: Submission): (string | number)[] {
    return ['/courses',row.courseId,'assignments',row.assignmentId,'submissions'];
  }

  reviewParams(row: Submission): Record<string,string | number | null> {
    return {reviewStudent:row.studentId,queueCourse:this.course() || null,queueWeek:this.week() || null,
      queueStatus:this.status(),queuePage:this.page()};
  }

  private async load(params: URLSearchParams, next: boolean): Promise<void> {
    const request = ++this.requestId;
    this.queue.set(null);
    this.error.set('');
    try {
      const data = await this.api.request<Queue>('GET','/instructor/review-queue?' + params.toString());
      if (request !== this.requestId) return;
      if (next && data.submissions[0]) {
        const row = data.submissions[0];
        await this.router.navigate(this.reviewPath(row),{queryParams:this.reviewParams(row),replaceUrl:true});
      } else {
        this.queue.set(data);
      }
    } catch (error) {
      if (request === this.requestId) this.error.set(error instanceof Error ? error.message : 'Unable to load the review queue.');
    }
  }
}
