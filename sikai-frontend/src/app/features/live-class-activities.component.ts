import { LanguageService } from '../core/language.service';
import { Component, DestroyRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { ThemeIconComponent } from '../shared/theme-icon.component';
import { Activity, AssignmentActivityPlayerComponent, Placement } from './assignment-activity-player.component';

interface LiveActivity extends Activity { title: string; instructions: string; }
interface Progress {
  studentId: string; studentName: string; state: 'waiting' | 'working' | 'finished';
  correct?: number; total?: number; elapsedMillis?: number; rank?: number;
}
interface CardReview { cardId: number; cardLabel: string; placedTarget: string | null; expectedTarget: string; correct: boolean; }
interface ClassSummary { submitted: number; allCorrect: number; mostMissed: { label: string; count: number }[]; }
interface Run {
  active: true;
  runId: string;
  assignmentId: string;
  round: number;
  activity: LiveActivity;
  closed: boolean;
  published: boolean;
  expired?: boolean;
  remainingMillis?: number;
  solution?: Placement[];
  progress?: Progress[];
  summary?: ClassSummary;
  summaryShared?: boolean;
  grade?: { score: number; maxPoints: number; feedback: string };
}
interface LibraryItem { id: string; title: string; courseTitle: string; published: boolean; }
interface MathTemplate { id: string; title: string; grade: number; instructions: string; minutes: number; topic: string; objective: string; }

@Component({
  selector: 'app-live-class-activities',
  standalone: true,
  imports: [AssignmentActivityPlayerComponent, ThemeIconComponent, RouterLink],
  template: `
      <aside class="panel activity-panel" [attr.aria-label]="language.translate('Class activities')" [hidden]="!open()">
        <div class="heading"><h2>{{ language.translate("Class activities") }}</h2>
          <button type="button" (click)="setOpen(false); viewDismissed.emit()">{{ language.translate("Back to whiteboard") }}</button>
        </div>
        @if (teacher()) {
          <div class="activity-actions" role="group" [attr.aria-label]="language.translate('Activity library')">
            <button type="button" [attr.aria-pressed]="!mathMode()" (click)="showLibrary(false)">{{ language.translate("My activities") }}</button>
            <button type="button" [attr.aria-pressed]="mathMode()" (click)="showLibrary(true)">{{ language.translate("Math K–10") }}</button>
          </div>
          @if (mathMode()) {
            <label>{{ language.translate("Grade") }}
              <select [attr.aria-label]="language.translate('Grade')" [value]="grade()" (change)="selectGrade($any($event.target).value)">
                @for (gradeNumber of grades; track gradeNumber) {
                  <option [value]="gradeNumber">{{gradeNumber === 0 ? 'Kindergarten' : 'Grade ' + gradeNumber}}</option>
                }
              </select>
            </label>
            @if (gradeTemplates().length > 1) {
              <label>{{ language.translate("Math activity") }}
                <select [attr.aria-label]="language.translate('Math activity')" [value]="choice()" (change)="selectMathTemplate($any($event.target).value)">
                  @for (group of mathTopics(); track group.topic) {
                    <optgroup [label]="group.topic">
                      @for (item of group.items; track item.id) {
                        <option [value]="item.id" [selected]="item.id === choice()">{{item.title}}</option>
                      }
                    </optgroup>
                  }
                </select>
              </label>
            }
            @if (mathLoading()) { <p role="status">{{ language.translate("Loading math activities…") }}</p> }
            @if (mathError()) {
              <p class="error-note" role="alert">{{mathError()}}</p><button type="button" (click)="loadMath()">{{ language.translate("Retry") }}</button>
            }
            @if (mathSelection(); as template) {
              <div class="math-template">
                <h3>{{template.title}}</h3>
                @if (template.objective) { <p><strong>{{ language.translate("Learning goal") }}</strong> · {{template.objective}}</p> }
                <p>{{template.instructions}}</p>
                <small>Suggested time · {{template.minutes}} minutes</small>
              </div>
              <button type="button" [disabled]="busy()" (click)="chooseCopyCourse()">{{ language.translate("Customize a copy") }}</button>
              @if (copyCourses(); as courses) {
                @if (courses.length) {
                  <label>{{ language.translate("Save a copy to") }}
                    <select [attr.aria-label]="language.translate('Course for template copy')" [value]="copyCourse()" (change)="copyCourse.set($any($event.target).value)">
                      <option value="">{{ language.translate("Choose a course") }}</option>
                      @for (course of courses; track course.id) { <option [value]="course.id">{{course.title}}</option> }
                    </select>
                  </label>
                  @if (copyCourse()) {
                    <a class="template-copy-link" [routerLink]="['/courses', copyCourse(), 'assignments', 'new-activity']"
                      [queryParams]="{ mathTemplate: template.id }" target="_blank" rel="opener">{{ language.translate("Open activity editor (new tab)") }}</a>
                  }
                } @else { <p>{{ language.translate("Publish a course to save a customized copy.") }}</p> }
              }
            }
          } @else {
          <label>{{ language.translate("Activity") }}
            <select [attr.aria-label]="language.translate('Choose activity')" [value]="choice()" (change)="select($any($event.target).value)">
              <option value="">{{ language.translate("Choose an activity") }}</option>
              @for (item of library(); track item.id) {
                <option [value]="item.id">{{ item.title }} · {{ item.courseTitle }}{{ item.published ? '' : ' (Unpublished)' }}</option>
              }
            </select>
          </label>
          <button type="button" [disabled]="libraryLoading()" (click)="loadLibrary()">
            {{ libraryLoading() ? 'Refreshing activities…' : 'Refresh activities' }}
          </button>
          }
          <label>{{ language.translate("Time limit (minutes)") }}
            <input type="number" [attr.aria-label]="language.translate('Time limit (minutes)')" min="1" max="120" step="1" [placeholder]="language.translate('No time limit')"
                   [value]="duration()" [disabled]="busy()" (input)="duration.set($any($event.target).value)" />
          </label>
          @if (!validDuration()) { <p class="error-note">{{ language.translate("Enter a whole number from 1 to 120 minutes.") }}</p> }
          @if (!mathMode() && libraryError()) { <p class="error-note" role="alert">{{ libraryError() }}</p> }
          @else if (!mathMode() && libraryLoaded() && !library().length) {
            <p>No activities found. Use this teacher account to publish a drag-and-drop activity in a published course.</p>
          }
          <div class="heading">
            <button type="button" [disabled]="busy() || !choice()" (click)="loadPreview()">{{ language.translate("Preview activity") }}</button>
            <div class="activity-actions">
              @if (selection(); as selected) {
                <button type="button" [disabled]="busy()" (click)="setPublication(selected)">
                  {{ selected.published ? language.translate("Unpublish activity") : language.translate("Republish activity") }}
                </button>
              }
              <button type="button" class="button primary" [disabled]="busy() || !(mathSelection() || selection()?.published) || !validDuration()" (click)="launch(choice())">
                {{ choice() && choice() === run()?.assignmentId ? language.translate("Run again") : language.translate("Launch for class") }}
              </button>
            </div>
          </div>
          @if (preview(); as sample) {
            <div class="heading"><h4>{{ language.translate("Preview") }}</h4><button type="button" (click)="preview.set(null)">{{ language.translate("Close preview") }}</button></div>
            @if (sample.instructions) { <p class="instructions">{{ sample.instructions }}</p> }
            <app-assignment-activity-player [activity]="sample" />
          }
        }
        @if (run(); as current) {
          @if (!teacher()) {
            <h3>{{ current.activity.title }}</h3>
            @if (current.activity.instructions.trim() && current.activity.instructions.trim() !== current.activity.title.trim()) {
              <p class="instructions">{{ current.activity.instructions }}</p>
            }
          }
          @if (activityClosed()) {
            @if (timeExpired()) { <p role="status">{{ language.translate("Time’s up.") }}</p> }
            @else if (!teacher()) { <p role="status">{{ language.translate("Activity closed") }}</p> }
          } @else if (remainingSeconds() != null) {
            <p class="activity-timer" [class.timer-low]="remainingSeconds()! <= 30" role="timer" [attr.aria-label]="language.translate('Time remaining')">
              <span>{{ language.translate("Time left") }}</span> <strong>{{ countdown() }}</strong>
            </p>
          }
          @if (teacher()) {
            @if ((current.published && choice() !== current.assignmentId) || !activityClosed() || !current.solution) {
              <div class="heading">
                @if (current.published && choice() !== current.assignmentId) {
                  <button type="button" [disabled]="busy() || !validDuration()" (click)="launch(current.assignmentId)">{{ language.translate("Run again") }}</button>
                }
                @if (!activityClosed()) {
                  <button type="button" [disabled]="busy()" (click)="close(false)">{{ language.translate("Close activity") }}</button>
                }
                @if (!current.solution) {
                  <button type="button" [disabled]="busy()" (click)="close(true)">{{ activityClosed() ? language.translate("Reveal answers") : 'Close and reveal answers' }}</button>
                }
              </div>
            }
            <div class="heading">
              <h4>{{ language.translate("Student progress") }} @if (choice() !== current.assignmentId) { <span>· {{ current.activity.title }}</span> }</h4>
              <label class="ranking-toggle"><input type="checkbox" [checked]="showRanking()"
                (change)="showRanking.set($any($event.target).checked)" /> {{ language.translate("Show private ranking") }}</label>
            </div>
            @if (showRanking()) { <p>{{ language.translate("Ranked by correct placements, then submission time.") }}</p> }
            @for (student of orderedProgress(); track student.studentId) {
              <div class="progress-row">
                <span>@if (showRanking() && student.rank != null) { <strong>#{{ student.rank }}</strong> } {{ student.studentName }}</span>
                @if (student.state === 'finished') {
                  <strong>{{ language.translate("Finished") }}</strong>
                  <span class="correctness" [class.needs-review]="student.correct !== student.total">
                    <app-theme-icon [name]="student.correct === student.total ? 'check' : 'close'" />
                    {{ student.correct === student.total ? 'Correct' : 'Needs review' }} · {{ student.correct }} of {{ student.total }} correct
                  </span>
                  @if (showRanking() && student.elapsedMillis != null) { <span>{{ elapsed(student.elapsedMillis) }}</span> }
                } @else {
                  <strong>{{ student.state === 'waiting' ? 'Not started' : 'Working' }}</strong>
                }
                <button type="button" [disabled]="student.state === 'waiting' || busy()" (click)="inspect(student)">{{ language.translate("View work") }}</button>
              </div>
            } @empty { <p>{{ language.translate("No confirmed students.") }}</p> }
            @if (inspection(); as work) {
              <div class="heading"><h4>{{ work.studentName }}’s work</h4><button type="button" (click)="inspection.set(null)">{{ language.translate("Close view") }}</button></div>
              <app-assignment-activity-player [activity]="current.activity" [readonlyMode]="true" [display]="work.placements"
                [reviewIncorrect]="work.incorrect" />
              @if (work.review.length) {
                <ul class="missed">
                  @for (card of work.review; track card.cardId) {
                    <li><strong>{{ card.cardLabel }}</strong> · Placed in {{ card.placedTarget ?? 'no target' }} · Expected {{ card.expectedTarget }}</li>
                  }
                </ul>
              }
            }
          } @else {
            @if (current.grade; as grade) {
              <p><strong>Grade {{ grade.score }} / {{ grade.maxPoints }}</strong></p>
              @if (grade.feedback) { <p class="instructions">{{ grade.feedback }}</p> }
            }
            @for (id of [current.runId]; track id) {
              <app-assignment-activity-player [activity]="current.activity" [closed]="activityClosed()"
                [resource]="path() + '/' + id + '/attempt'" />
            }
          }
          @if (current.summary; as summary) {
            <section class="summary" [attr.aria-label]="language.translate('Class summary')">
              <div class="heading"><h4>{{ language.translate("Class summary") }}</h4>
                @if (teacher() && activityClosed()) {
                  <button type="button" [disabled]="busy() || (!current.summaryShared && !summary.submitted)"
                    (click)="shareSummary(!current.summaryShared)">
                    {{ current.summaryShared ? language.translate("Hide class summary") : language.translate("Share class summary") }}
                  </button>
                }
              </div>
              @if (summary.submitted) {
                <p>{{ summary.allCorrect }} of {{ summary.submitted }} submissions had every card correct.</p>
                @if (summary.mostMissed.length) {
                  <strong>{{ language.translate("Most-missed targets") }}</strong>
                  <ul class="missed">
                    @for (target of summary.mostMissed; track target.label) {
                      <li>{{ target.label }} · {{ target.count }} {{ target.count === 1 ? 'missed placement' : 'missed placements' }}</li>
                    }
                  </ul>
                }
              } @else { <p>{{ language.translate("No submissions yet.") }}</p> }
            </section>
          }
          @if (current.solution; as solution) {
            <h4>{{ language.translate("Correct placements") }}</h4>
            <app-assignment-activity-player [activity]="current.activity" [readonlyMode]="true" [display]="solution" />
          }
        } @else if (!teacher()) { <p>{{ language.translate("When your teacher launches an activity, it will appear here.") }}</p> }
        @if (error()) { <p class="error-note" role="alert">{{ error() }}</p> }
      </aside>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .activity-panel { padding: 12px; }
    .heading, .progress-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; }
    h2 { font-size: 1.1rem; } h2,h3,h4 { margin: 0; }
    h3,h4 { margin-top: 12px; }
    label { display: grid; gap: 4px; margin: 8px 0; }
    .progress-row { padding: 5px 0; border-bottom: 1px solid #e4ede9; }
    .ranking-toggle { display: flex; align-items: center; gap: 5px; }
    .ranking-toggle input { width: auto; margin: 0; }
    .correctness { display: inline-flex; align-items: center; gap: 4px; color: var(--ink); font-size: .85rem; font-weight: 650; }
    .correctness.needs-review { color: var(--ink); }
    .correctness app-theme-icon { width: 16px; height: 16px; }
    .summary { margin-top: 12px; padding: 8px; border: 1px solid #dbe9e4; border-radius: 8px; }
    .missed { margin: 5px 0; padding-inline-start: 20px; }
    button { border: 1px solid #bbcfc8; border-radius: 6px; background: white; color: var(--ink); padding: 5px 7px; }
    .instructions { white-space: pre-wrap; overflow-wrap: anywhere; }
    .activity-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .activity-actions button[aria-pressed=true] { background: #e1f1ec; border-color: #88aa9d; font-weight: 700; }
    .math-template { border: 1px solid #dceae4; background: #f2f8f4; border-radius: 8px; padding: 10px; }
    .math-template h3, .math-template p { margin: 0 0 5px; }
    .template-copy-link { color: var(--ink); text-decoration: underline; }
    .activity-timer { display: inline-flex; gap: 8px; align-items: center; padding: 5px 9px; border-radius: 8px;
      color: var(--ink); background: #e7f4ee; font-variant-numeric: tabular-nums; }
    .activity-timer.timer-low { color: var(--ink); background: #fdf0ef; }
  `],
})
export class LiveClassActivitiesComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly destroy = inject(DestroyRef);
  readonly slotId = input.required<string>();
  readonly teacher = input.required<boolean>();
  readonly autoOpen = input(true);
  readonly viewDismissed = output<void>();
  readonly open = signal(false);
  readonly run = signal<Run | null>(null);
  readonly showRanking = signal(false);
  readonly orderedProgress = computed(() => {
    const students = this.run()?.progress ?? [];
    return this.showRanking() ? [...students].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)) : students;
  });
  readonly library = signal<LibraryItem[]>([]);
  readonly grades = Array.from({ length: 11 }, (_, grade) => grade);
  readonly grade = signal(0);
  readonly mathMode = signal(false);
  readonly mathTemplates = signal<MathTemplate[]>([]);
  readonly gradeTemplates = computed(() => this.mathTemplates().filter(item => item.grade === this.grade()));
  readonly mathTopics = computed(() => {
    const topics = new Map<string, MathTemplate[]>();
    for (const item of this.gradeTemplates()) {
      const topic = item.topic || 'Extra practice';
      if (!topics.has(topic)) topics.set(topic, []);
      topics.get(topic)!.push(item);
    }
    return Array.from(topics, ([topic, items]) => ({ topic, items }));
  });
  readonly mathLoading = signal(false);
  readonly mathError = signal('');
  readonly mathSelection = computed(() => this.mathMode() ? this.mathTemplates().find(item => item.id === this.choice()) : undefined);
  readonly copyCourses = signal<{id: number; title: string}[] | null>(null);
  readonly copyCourse = signal('');
  readonly selection = computed(() => this.library().find(item => item.id === this.choice()));
  readonly libraryLoaded = signal(false);
  readonly libraryLoading = signal(false);
  readonly libraryError = signal('');
  readonly choice = signal('');
  readonly duration = signal('');
  readonly validDuration = computed(() => {
    const value = Number(this.duration());
    return this.duration() === '' || Number.isInteger(value) && value >= 1 && value <= 120;
  });
  private readonly timerEnds = signal<number | null>(null);
  private readonly timerNow = signal(performance.now());
  readonly remainingSeconds = computed(() => {
    const end = this.timerEnds();
    return end == null ? null : Math.max(0, Math.ceil((end - this.timerNow()) / 1000));
  });
  readonly timeExpired = computed(() => this.run()?.expired || (!this.run()?.closed && this.remainingSeconds() === 0));
  readonly activityClosed = computed(() => !!this.run()?.closed || this.remainingSeconds() === 0);
  readonly countdown = computed(() => {
    const seconds = this.remainingSeconds() ?? 0;
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  });
  readonly busy = signal(false);
  readonly error = signal('');
  readonly inspection = signal<{ studentName: string; placements: Placement[]; review: CardReview[]; incorrect: number[] } | null>(null);
  readonly preview = signal<LiveActivity | null>(null);
  private pending = false;
  private stopped = false;
  private lastRunId?: string;

  constructor() {
    effect(() => {
      this.slotId();
      void this.refresh();
    });
    const interval = window.setInterval(() => { if (!document.hidden && !this.busy()) void this.refresh(); }, 2200);
    const clock = window.setInterval(() => { if (this.timerEnds() != null) this.timerNow.set(performance.now()); }, 250);
    const refreshOnFocus = () => { if (this.open() && this.teacher()) void this.loadLibrary(); };
    window.addEventListener('focus', refreshOnFocus);
    this.destroy.onDestroy(() => {
      this.stopped = true;
      window.clearInterval(interval);
      window.clearInterval(clock);
      window.removeEventListener('focus', refreshOnFocus);
    });
  }

  path(): string { return '/live-classes/slots/' + encodeURIComponent(this.slotId()) + '/activities'; }

  setOpen(open: boolean): void {
    this.open.set(open);
    if (open && this.teacher()) void this.loadLibrary();
  }

  select(id: string): void { this.choice.set(id); this.preview.set(null); }

  showLibrary(math: boolean): void {
    if (this.mathMode() === math) return;
    this.mathMode.set(math);
    this.select('');
    this.duration.set('');
    this.copyCourses.set(null);
    this.copyCourse.set('');
    if (math) void this.loadMath();
    else void this.loadLibrary();
  }

  selectGrade(value: string): void {
    this.grade.set(Number(value));
    this.selectMathTemplate(this.gradeTemplates()[0]?.id ?? '');
  }

  selectMathTemplate(id: string): void {
    const template = this.gradeTemplates().find(item => item.id === id);
    this.select(template?.id ?? '');
    this.duration.set(template ? String(template.minutes) : '');
  }

  async loadMath(): Promise<void> {
    if (this.mathLoading()) return;
    this.mathLoading.set(true);
    this.mathError.set('');
    try {
      if (!this.mathTemplates().length) {
        this.mathTemplates.set(await this.api.request<MathTemplate[]>('GET', this.path() + '/math'));
      }
      if (this.mathMode()) this.selectGrade(String(this.grade()));
    } catch (error) {
      this.mathError.set(error instanceof Error ? error.message : 'Unable to load math activities.');
    } finally { this.mathLoading.set(false); }
  }

  async chooseCopyCourse(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const courses = await this.api.request<{id: number; title: string; published: boolean}[]>('GET', '/instructor/courses');
      if (this.mathMode()) this.copyCourses.set(courses.filter(course => course.published));
    } catch (error) { this.showError(error); }
    finally { this.busy.set(false); }
  }

  async loadPreview(): Promise<void> {
    const id = this.choice();
    if (!id || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const sample = await this.api.request<LiveActivity>('GET', this.path() + '/library/' + encodeURIComponent(id));
      if (id === this.choice()) this.preview.set(sample);
    } catch (error) { this.showError(error); }
    finally { this.busy.set(false); }
  }

  async loadLibrary(): Promise<void> {
    if (!this.teacher() || this.libraryLoading() || this.stopped) return;
    this.libraryLoading.set(true);
    this.libraryError.set('');
    try {
      const items = await this.api.request<LibraryItem[]>('GET', this.path() + '/library');
      if (this.stopped) return;
      this.library.set(items);
      if (!this.mathMode() && !items.some(item => item.id === this.choice())) this.select('');
      this.libraryLoaded.set(true);
    } catch (error) {
      if (!this.stopped) this.libraryError.set(error instanceof Error ? error.message : 'Unable to refresh the activity list.');
    } finally { this.libraryLoading.set(false); }
  }

  private async refresh(): Promise<void> {
    if (this.pending || this.stopped) return;
    this.pending = true;
    try {
      const state = await this.api.request<Run | { active: false }>('GET', this.path());
      if (this.stopped) return;
      if (!state.active) {
        if (!this.teacher() && this.run()) this.open.set(false);
        this.run.set(null);
        this.timerEnds.set(null);
        return;
      }
      const now = performance.now();
      this.timerNow.set(now);
      this.timerEnds.set(state.remainingMillis == null ? null : now + state.remainingMillis);
      const previous = this.run();
      if (!this.teacher() && previous?.published && !state.published) this.open.set(false);
      if (previous?.runId === state.runId) {
        this.run.set({ ...state, activity: previous.activity, solution: previous.solution ?? state.solution });
      } else {
        if (state.activity.mode === 'label') {
          const { image } = await this.api.request<{ image: string }>('GET', this.path() + '/' + state.runId + '/picture');
          if (this.stopped) return;
          state.activity = { ...state.activity, image };
        }
        this.run.set(state);
        this.inspection.set(null);
      }
      if (this.lastRunId !== state.runId) {
        this.lastRunId = state.runId;
        if (!this.teacher() && state.published && this.autoOpen()) this.open.set(true);
      }
    } catch (error) { this.showError(error); }
    finally { this.pending = false; }
  }

  async launch(assignmentId: string): Promise<void> {
    if (!assignmentId || this.busy() || !this.validDuration()) return;
    if (this.run() && !this.activityClosed() && !window.confirm('End the current round and start a new one?')) return;
    await this.write('POST', this.path(), {
      assignmentId, durationMinutes: this.duration() === '' ? null : Number(this.duration()),
    });
  }

  async close(reveal: boolean): Promise<void> {
    const current = this.run();
    if (!current || this.busy()) return;
    await this.write('PATCH', this.path() + '/' + current.runId, { reveal });
  }

  async setPublication(selected: LibraryItem): Promise<void> {
    if (this.busy()) return;
    const published = !selected.published;
    if (!published && !window.confirm('Unpublish this activity and close any open rounds? Saved work and grades will be preserved.')) return;
    await this.write('PATCH', this.path() + '/library/' + encodeURIComponent(selected.id) + '/publication', { published });
    await this.loadLibrary();
  }

  async shareSummary(shared: boolean): Promise<void> {
    const current = this.run();
    if (!current || this.busy()) return;
    await this.write('PATCH', this.path() + '/' + current.runId + '/summary', { shared });
  }

  elapsed(milliseconds: number): string {
    const seconds = Math.floor(milliseconds / 1000);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  async inspect(student: Progress): Promise<void> {
    const current = this.run();
    if (!current || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const work = await this.api.request<{ placements: Placement[]; review?: CardReview[] }>('GET',
        this.path() + '/' + current.runId + '/students/' + encodeURIComponent(student.studentId));
      if (this.run()?.runId === current.runId) {
        const review = (work.review ?? []).filter(card => !card.correct);
        this.inspection.set({ studentName: student.studentName, placements: work.placements, review,
          incorrect: review.map(card => card.cardId) });
      }
    } catch (error) { this.showError(error); }
    finally { this.busy.set(false); }
  }

  private async write(method: string, path: string, body: unknown): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try { await this.api.request(method, path, body); this.preview.set(null); await this.refresh(); }
    catch (error) { this.showError(error); }
    finally { this.busy.set(false); }
  }

  private showError(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : 'Unable to open class activities.');
  }
}
