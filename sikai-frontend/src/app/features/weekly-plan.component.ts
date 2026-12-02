import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { LanguageService } from '../core/language.service';

interface Assignment { id: string; title: string; activity: boolean }
interface Item extends Assignment { dueAt: number | null; worksheet: boolean; submitted: boolean; activityPublished: boolean }
interface Week {
  id: string; startsOn: string; objective: string; published: boolean;
  slotId: string | null; sessionStart: number | null; sessionEnd: number | null; sessionTeacher: string | null; booked: boolean;
  lessonId: number | null; lessonTitle: string | null; lessonCompleted: boolean; items: Item[];
}
interface PlanData {
  courseTitle: string; teacher: boolean; weeks: Week[];
  sessions?: { id: string; startAt: number }[]; lessons?: { id: number; title: string }[]; assignments?: Assignment[];
}
interface Draft {
  id: string | null; startsOn: string; objective: string; published: boolean;
  slotId: string | null; lessonId: number | null; assignmentIds: string[];
}
interface Insights {
  summaries: { title: string; round: number | null; startedAt: number; prompts: {label: string; missed: number; attempted: number}[] }[];
  tags: {label: string; count: number}[];
}

@Component({
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './weekly-plan.component.html',
  styleUrl: './weekly-plan.component.css',
})
export class WeeklyPlanComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, {initialValue: this.route.snapshot.paramMap});
  readonly courseId = computed(() => Number(this.params().get('id')));
  readonly plan = signal<PlanData | null>(null);
  readonly open = signal('');
  readonly insightWeek = signal('');
  readonly insights = signal<Insights | null>(null);
  readonly insightLoading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  draft: Draft | null = null;

  constructor() {
    effect(() => {
      const id = this.courseId();
      this.plan.set(null);
      this.error.set('');
      this.notice.set('');
      this.insightWeek.set('');
      this.draft = null;
      void this.load(id);
    });
  }

  private path(id: number): string { return `/courses/${id}/weekly-plan`; }

  private async load(id: number, preferred = ''): Promise<void> {
    const plan = await this.api.request<PlanData>('GET', this.path(id)).catch(error => {
      if (id === this.courseId()) this.showError(error);
      return null;
    });
    if (!plan || id !== this.courseId()) return;
    this.plan.set(plan);
    const today = this.localDate(new Date());
    const current = plan.weeks.filter(week => week.startsOn <= today).at(-1);
    const upcoming = plan.weeks.find(week => week.startsOn > today);
    const initial = current && this.isCurrentWeek(current) ? current : upcoming ?? current;
    this.open.set(preferred || initial?.id || '');
  }

  edit(week?: Week): void {
    this.error.set('');
    this.notice.set('');
    this.draft = week ? {
      id: week.id, startsOn: week.startsOn, objective: week.objective, published: week.published,
      slotId: week.slotId, lessonId: week.lessonId, assignmentIds: week.items.map(item => item.id),
    } : {id: null, startsOn: this.localDate(new Date()), objective: '', published: false, slotId: null, lessonId: null, assignmentIds: []};
  }

  toggleItem(id: string, selected: boolean): void {
    if (!this.draft) return;
    this.draft.assignmentIds = selected ? [...this.draft.assignmentIds,id] : this.draft.assignmentIds.filter(item => item !== id);
  }

  async save(published: boolean): Promise<void> {
    if (!this.draft || this.busy() || !this.draft.startsOn || !this.draft.objective.trim()) return;
    const course = this.courseId();
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const result = await this.api.request<{id: string}>('PUT',this.path(course),{...this.draft,published});
      if (course !== this.courseId()) return;
      this.draft = null;
      this.insightWeek.set('');
      await this.load(course,result.id);
      if (course === this.courseId() && !this.error()) this.notice.set(published ? 'Weekly plan published.' : 'Weekly plan draft saved.');
    } catch (error) { if (course === this.courseId()) this.showError(error); }
    finally { this.busy.set(false); }
  }

  async showInsights(week: Week): Promise<void> {
    if (this.insightWeek() === week.id) { this.insightWeek.set(''); return; }
    const course = this.courseId();
    this.insightWeek.set(week.id);
    this.insights.set(null);
    this.insightLoading.set(true);
    this.error.set('');
    try {
      const data = await this.api.request<Insights>('GET',`${this.path(course)}/${week.id}/insights`);
      if (this.insightWeek() === week.id && course === this.courseId()) this.insights.set(data);
    } catch (error) {
      if (this.insightWeek() === week.id && course === this.courseId()) { this.showError(error); this.insightWeek.set(''); }
    } finally {
      if (this.insightWeek() === week.id) this.insightLoading.set(false);
    }
  }

  sessionQuery(week: Week, teacher: boolean): Record<string, string | null> {
    if (teacher) return {view:'teach'};
    return week.booked ? {view:'bookings',focusSlot:week.slotId} : {teacher:week.sessionTeacher,slot:week.slotId};
  }

  nextAction(week: Week): string {
    const now = Date.now();
    const upcomingSession = week.slotId && (week.sessionEnd ?? 0) > now;
    if (upcomingSession && (week.sessionStart ?? 0) <= now + 300_000) return 'session';
    const work = week.items.find(item => !item.submitted && item.dueAt != null &&
      (!upcomingSession || item.dueAt <= (week.sessionStart ?? 0)));
    if (work) return work.id;
    if (upcomingSession) return 'session';
    return week.items.find(item => !item.submitted)?.id ?? (week.lessonId && !week.lessonCompleted ? 'lesson' : '');
  }

  isCurrentWeek(week: Week): boolean {
    const end = new Date(week.startsOn + 'T12:00:00');
    end.setDate(end.getDate() + 7);
    const today = this.localDate(new Date());
    return week.startsOn <= today && today < this.localDate(end);
  }

  private localDate(date: Date): string {
    const month = String(date.getMonth()+1).padStart(2,'0');
    const day = String(date.getDate()).padStart(2,'0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  private showError(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : 'Unable to load the weekly plan.');
  }
}
