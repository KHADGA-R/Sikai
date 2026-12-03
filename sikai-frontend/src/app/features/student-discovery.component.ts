import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { COURSE_CATEGORIES } from '../core/categories';
import { LanguageService } from '../core/language.service';
import { Course } from '../core/models';
import { LearnHubStore } from '../core/store.service';
import { CourseCardComponent } from './course-card.component';

interface Discovery { recent: Course[]; recommended: Course[]; interests: string[]; personalized: boolean; }

@Component({
  selector: 'app-student-discovery',
  standalone: true,
  imports: [CourseCardComponent, FormsModule],
  template: `
    @if(error()){<p class="error-note" role="alert">{{error()}}</p>}
    @if(data(); as results){
      <section aria-labelledby="recommended-heading">
        <header><h2 id="recommended-heading">{{language.translate(results.personalized ? 'Recommended for you' : 'Popular courses')}}</h2>
          <button class="button outline" type="button" (click)="editInterests()" [attr.aria-expanded]="editing()">{{language.translate('Edit interests')}}</button>
        </header>
        @if(editing()){
          <form class="panel" (ngSubmit)="saveInterests()">
            <fieldset class="interest-field">
              <legend>{{language.translate('Choose subjects you want to learn')}}</legend>
              @for(category of categories; track category.name){
                <label><input type="checkbox" [checked]="selected.includes(category.name)"
                  (change)="selectInterest(category.name, $any($event.target).checked)" /> {{language.translate(category.name)}}</label>
              }
            </fieldset>
            <button class="button primary" [disabled]="busy()">{{language.translate('Save interests')}}</button>
            <button class="button outline" type="button" [disabled]="busy()" (click)="editing.set(false)">{{language.translate('Cancel')}}</button>
          </form>
        }
        <div class="discovery-grid">
          @for(course of results.recommended; track course.id){
            <div>
              @if(results.personalized){<p class="reason">{{language.translate('Matches your interest in {subject}', {subject:language.translate(course.category)})}}</p>}
              <app-course-card [course]="course" [wished]="store.isWished(course.id)" (wishlistClick)="store.toggleWishlist($event)" />
            </div>
          } @empty {<p>{{language.translate('No courses to recommend right now.')}}</p>}
        </div>
      </section>
      @if(results.recent.length){
        <section aria-labelledby="recent-heading">
          <header><h2 id="recent-heading">{{language.translate('Recently viewed')}}</h2>
            <button class="button outline" type="button" [disabled]="busy()" (click)="clearHistory()">{{language.translate('Clear history')}}</button>
          </header>
          <div class="discovery-grid">
            @for(course of results.recent; track course.id){
              <app-course-card [course]="course" [wished]="store.isWished(course.id)" (wishlistClick)="store.toggleWishlist($event)" />
            }
          </div>
        </section>
      }
    }
  `,
  styles: [`
    section { margin:24px 0 32px; }
    header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
    h2 { margin:0; font-size:1.25rem; }
    .discovery-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:16px; }
    @media(max-width:1050px) { .discovery-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
    @media(max-width:760px) { .discovery-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
    @media(max-width:480px) { .discovery-grid { grid-template-columns:1fr; } }
    .discovery-grid app-course-card { display:block; }
    form { margin-bottom:16px; }
    form button + button { margin-inline-start:8px; }
    .interest-field { display:flex; flex-wrap:wrap; gap:8px 16px; margin:0 0 12px; padding:0; border:0; }
    .interest-field legend { margin-bottom:8px; }
    .reason { margin:0 0 6px; color:var(--ink); font-size:.875rem; }
  `],
})
export class StudentDiscoveryComponent implements OnInit {
  readonly language = inject(LanguageService);
  readonly store = inject(LearnHubStore);
  private readonly api = inject(ApiService);
  private readonly path = '/me/course-discovery';
  readonly data = signal<Discovery | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly editing = signal(false);
  readonly categories = COURSE_CATEGORIES;
  selected: string[] = [];

  ngOnInit(): void { void this.update(); }
  editInterests(): void {
    this.selected = [...(this.data()?.interests ?? [])];
    this.editing.update(value => !value);
  }
  selectInterest(category: string, checked: boolean): void {
    this.selected = checked ? [...this.selected, category] : this.selected.filter(item => item !== category);
  }
  async saveInterests(): Promise<void> {
    await this.update(async () => {
      await this.api.request('PUT', this.path + '/interests', {categories:this.selected});
      this.editing.set(false);
    });
  }
  async clearHistory(): Promise<void> {
    await this.update(() => this.api.request('DELETE', this.path + '/views'));
  }
  private async update(action?: () => Promise<unknown>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action?.();
      this.data.set(await this.api.request<Discovery>('GET', this.path));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : this.language.translate('Unable to load course suggestions.'));
    } finally {
      this.busy.set(false);
    }
  }
}
