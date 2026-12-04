import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { LanguageService } from '../core/language.service';

interface Offer { price: number | null; startsAt: number | null; endsAt: number | null; }

@Component({
  selector: 'app-course-offer-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    <details class="panel" (toggle)="opened.set($any($event.target).open)">
      <summary>{{language.translate(liveSlotId() ? 'Edit class offer' : 'Scheduled course offer')}}</summary>
      <form (ngSubmit)="save()">
        <label>{{language.translate('Offer price (USD)')}}<input type="number" name="price" min="0.01" step="0.01" [(ngModel)]="price" [disabled]="busy()" required /></label>
        <label>{{language.translate('Offer starts')}}<input type="datetime-local" name="starts" [(ngModel)]="starts" [disabled]="busy()" required /></label>
        <label>{{language.translate('Offer ends')}}<input type="datetime-local" name="ends" [(ngModel)]="ends" [disabled]="busy()" required /></label>
        <button class="button primary" [disabled]="busy() || !price || !starts || !ends">{{language.translate('Save offer')}}</button>
        @if(savedPrice !== null){<button type="button" class="button outline" [disabled]="busy()" (click)="save(true)">{{language.translate('Remove offer')}}</button>}
        @if(message()){<p role="status">{{message()}}</p>}
        @if(error()){<p class="error-note" role="alert">{{error()}}</p>}
      </form>
    </details>
  `,
  styles: [`
    :host { display:block; margin-block:16px; }
    summary { cursor:pointer; font-weight:700; }
    form { display:flex; flex-wrap:wrap; align-items:end; gap:12px; margin-top:12px; }
    form label { display:grid; gap:6px; }
    form p { flex-basis:100%; margin:0; }
  `],
})
export class CourseOfferEditorComponent {
  readonly courseId = input<string>();
  readonly liveSlotId = input<string>();
  readonly changed = output<void>();
  readonly opened = signal(false);
  private readonly path = computed(() => this.liveSlotId()
    ? '/live-classes/slots/' + encodeURIComponent(this.liveSlotId()!) + '/offer'
    : '/instructor/courses/' + this.courseId() + '/offer');
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  price: number | null = null;
  savedPrice: number | null = null;
  starts = '';
  ends = '';

  constructor() {
    effect(onCleanup => {
      if (!this.opened()) return;
      const path = this.path();
      let current = true;
      onCleanup(() => { current = false; });
      this.busy.set(true);
      this.error.set('');
      this.message.set('');
      void this.api.request<Offer>('GET', path)
        .then(offer => { if (current) this.show(offer); })
        .catch(error => { if (current) this.error.set(error.message); })
        .finally(() => { if (current) this.busy.set(false); });
    });
  }

  async save(remove = false): Promise<void> {
    const path = this.path();
    if (this.busy()) return;
    const offer: Offer = remove ? {price:null, startsAt:null, endsAt:null}
      : {price:this.price, startsAt:new Date(this.starts).getTime(), endsAt:new Date(this.ends).getTime()};
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.api.request('PUT', path, offer);
      if (path !== this.path()) return;
      this.show(offer);
      this.changed.emit();
      this.message.set(this.language.translate(remove ? 'Offer removed.' : 'Offer saved.'));
    } catch (error) {
      if (path === this.path() && error instanceof Error) this.error.set(error.message);
    } finally {
      if (path === this.path()) this.busy.set(false);
    }
  }

  private show(offer: Offer): void {
    this.price = this.savedPrice = offer.price;
    this.starts = this.localInput(offer.startsAt);
    this.ends = this.localInput(offer.endsAt);
  }
  private localInput(time: number | null): string {
    return time == null ? '' : new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }
}
