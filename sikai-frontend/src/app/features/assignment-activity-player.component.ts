import { LanguageService } from '../core/language.service';
import { Component, HostListener, OnDestroy, computed, effect, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';

export interface ActivityTile { id: number; label: string; }
export interface ActivityTarget extends ActivityTile { x?: number; y?: number; illustration?: string; }
export interface Activity {
  mode: 'match' | 'sort' | 'label';
  targets: ActivityTarget[];
  cards: ActivityTile[];
  graded?: boolean;
  image?: string;
  imageAlt?: string;
  grade?: number;
  unpublished?: boolean;
}
export interface Placement { cardId: number; targetId: number; }
interface AttemptState { placements: Placement[]; revision: number; finished: boolean; alreadySubmitted?: boolean; }

@Component({
  selector: 'app-assignment-activity-player',
  standalone: true,
  imports: [NgTemplateOutlet],
  host: { '[class.primary-math]': 'primaryMath()', '[class.kindergarten-math]': 'activity().grade === 0' },
  template: `
    @if (!readonlyMode() && !closed() && !finished()) { <p>{{ language.translate("Drag a card, or select a card and then select a target.") }}</p> }
    @if (loading()) { <p role="status">{{ language.translate("Loading saved placements…") }}</p> }
    @if (alreadySubmitted() && !finished()) { <p>{{ language.translate("Your earlier graded submission is saved. You can still finish this round.") }}</p> }
    <div class="panel bank" (dragover)="$event.preventDefault()" (drop)="drop($event, 0)">
      <div class="heading"><h2>{{ activity().grade === 0 ? language.translate("Pick a card") : language.translate("Card bank") }}</h2>
        @if (!locked()) { <button type="button" [disabled]="selected() == null" (click)="place(0)">{{ language.translate("Return selected card") }}</button> }
      </div>
      <div class="cards">
        @for (card of bank(); track card.id) {
          <button type="button" class="card" [class.shape-text]="isShapeText(card.label)" [disabled]="locked()" [draggable]="!locked()" [attr.aria-pressed]="selected() === card.id"
                  [attr.aria-label]="isShapeText(card.label) ? shapeNames[card.label] ?? card.label : null"
                  (dragstart)="beginDrag($event, card.id)" (click)="select(card.id)">
            <ng-container *ngTemplateOutlet="visualLabel; context: {$implicit: card.label}" />
          </button>
        } @empty { <span>{{ language.translate("All cards placed.") }}</span> }
      </div>
    </div>
    @if (activity().mode === 'label') {
      <figure class="picture-targets" [attr.tabindex]="primaryMath() ? 0 : null"
        [attr.aria-label]="primaryMath() ? 'Activity picture. Scroll horizontally if needed.' : null">
        <div class="picture">
          <img [src]="activity().image" [alt]="activity().imageAlt || ''" />
          @for (target of activity().targets; track target.id; let index = $index) {
            <article class="picture-pin target" [style.left.%]="(target.x ?? 0) * 100"
              [style.top.%]="(target.y ?? 0) * 100" (dragover)="$event.preventDefault()" (drop)="drop($event, target.id)">
              <ng-container *ngTemplateOutlet="targetControls; context: {target: target, pin: index + 1}" />
            </article>
          }
        </div>
      </figure>
    } @else {
      <div class="targets">
        @for (target of activity().targets; track target.id) {
          <article class="panel target" (dragover)="$event.preventDefault()" (drop)="drop($event, target.id)">
            <ng-container *ngTemplateOutlet="targetControls; context: {target: target, pin: null}" />
          </article>
        }
      </div>
    }
    <ng-template #targetControls let-target="target" let-pin="pin">
          @let shape = pin == null ? shapeNames[target.label] : undefined;
          <button type="button" class="target-label" [class.shape-text]="pin == null && isShapeText(target.label)"
                  [class.shape-target]="!!shape" [class.pattern-target]="pin == null && !shape && isShapeText(target.label)"
                  [class.illustrated-target]="pin == null && !!target.illustration"
                  [attr.aria-label]="'Place in ' + (shape ?? target.label)"
                  [title]="shape ?? target.label" [disabled]="locked() || selected() == null" (click)="place(target.id)">
            @if (pin == null && target.illustration) {
              <span class="target-illustration" aria-hidden="true">{{ target.illustration }}</span>
              <span class="illustrated-prompt">{{ target.label }}</span>
            } @else if (shape) {
              <span [class]="'shape-graphic ' + shape" aria-hidden="true"></span>
            } @else if (pin != null) { {{ pin }} }
            @else { <ng-container *ngTemplateOutlet="visualLabel; context: {$implicit: target.label}" /> }
          </button>
          <div class="cards">
            @for (card of cardsAt(target.id); track card.id) {
              <button type="button" class="card" [class.shape-text]="isShapeText(card.label)" [disabled]="locked()" [draggable]="!locked()"
                      [class.incorrect]="incorrect().includes(card.id) || reviewIncorrect().includes(card.id)"
                      [attr.aria-label]="reviewIncorrect().includes(card.id) ? card.label + ', incorrect placement'
                        : incorrect().includes(card.id) ? card.label + ', try another target'
                        : isShapeText(card.label) ? shapeNames[card.label] ?? card.label : null"
                      [attr.aria-pressed]="selected() === card.id"
                      (dragstart)="beginDrag($event, card.id)" (click)="select(card.id)">
                <ng-container *ngTemplateOutlet="visualLabel; context: {$implicit: card.label}" />
              </button>
            } @empty { @if (pin == null) { <span>{{ language.translate("Drop a card here") }}</span> } }
          </div>
    </ng-template>
    <ng-template #visualLabel let-label>
      @if (isShapeText(label)) {
        <span class="shape-sequence" aria-hidden="true">
          @for (token of shapeTokens(label); track $index) {
            @if (shapeNames[token]; as shape) {
              <span [class]="'shape-graphic ' + shape"></span>
            } @else if (token === '___') {
              <span class="shape-blank"></span>
            } @else { <span class="shape-operator">{{ token }}</span> }
          }
        </span>
      } @else { {{ label }} }
    </ng-template>
    <div class="heading"><p role="status">{{ announcement() }}</p>
      @if (!locked()) {
        <button type="button" [disabled]="!placedCount()" (click)="reset()">{{ language.translate("Start over") }}</button>
      }
      @if (resource() && !readonlyMode() && !closed() && !finished()) {
        @if (!activity().graded) {
          <button type="button" [disabled]="loading() || sending() || !placedCount()" (click)="submit(true, false)">{{ language.translate("Check answers") }}</button>
        }
        <button type="button" [disabled]="loading() || sending() || placedCount() !== activity().cards.length"
                (click)="submit(false, true)">{{ activity().graded && !alreadySubmitted() ? language.translate("Submit activity") : language.translate("Finish activity") }}</button>
      }
    </div>
    @if (resource() && !loading()) { <p role="status">{{ finished() ? language.translate("Activity finished") : language.translate(saveStatus()) }}</p> }
    @if (error()) {
      <p class="error-note" role="alert">{{ language.translate(error()) }}</p>
      @if (dirty && !locked()) { <button type="button" (click)="submit(false, false)">{{ language.translate("Retry save") }}</button> }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .bank, .target { padding: 12px; }
    .heading, .cards { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .heading { justify-content: space-between; margin: 6px 0; }
    h2, p { margin: 0 0 8px; }
    h2 { font-size: 1.05rem; }
    .targets { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 10px; margin-top: 10px; }
    .target { min-height: 115px; border-style: dashed; }
    .picture-targets { margin: 16px 0 0; padding: 16px 20px 30px; border: 1px solid #dce5e9; border-radius: 8px; }
    .picture { position: relative; }
    .picture img { width: 100%; height: auto; display: block; }
    .picture-pin { position: absolute; transform: translate(-50%, -50%); min-height: 0; padding: 0; display: flex; align-items: center; gap: 2px; }
    .picture-pin .target-label { width: 37px; height: 37px; min-height: 0; padding: 0; margin: 0; text-align: center;
      background: #18599b; border: 2px solid #fff; color: #fff; border-radius: 50%; box-shadow: 0 1px 4px #17364877; }
    .picture-pin .cards { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); width: max-content; max-width: min(120px, 32vw); }
    .picture-pin .card { min-height: 24px; padding: 3px 6px; overflow-wrap: anywhere; }
    button { border: 1px solid #aabdc7; border-radius: 7px; background: #fff; color: var(--ink); min-height: 40px; padding: 6px 10px; }
    .target-label { font-weight: 700; text-align: left; width: 100%; margin-bottom: 8px; background: #ecf6f2; }
    .target-label:disabled { opacity: 1; }
    .card { font-weight: 650; cursor: grab; }
    .card[aria-pressed=true] { background: #dce8ff; border-color: #2854a0; outline: 2px solid #2854a0; }
    .card.incorrect { border-color: #a14b16; background: #fff1df; }
    .card:disabled { opacity: 1; cursor: default; }
    span { font-size: .85rem; color: var(--ink); }
    .shape-text { font-size: 1.45rem; line-height: 1.45; }
    :host(.primary-math) .shape-text { font-size: clamp(1.75rem, 4vw, 2.25rem); }
    :host(.primary-math) .card, :host(.primary-math) .target-label { min-height: 48px; }
    :host(.primary-math) .card:not(.shape-text), :host(.primary-math) .target-label:not(.shape-text) { font-size: 1.1rem; }
    :host(.primary-math) .picture-targets { overflow-x: auto; padding: 6px 6px 36px; }
    :host(.primary-math) .picture { min-width: 520px; }
    :host(.primary-math) .picture-pin .target-label { width: 46px; height: 46px; min-height: 46px; }
    :host(.primary-math) .picture-pin .card { min-height: 34px; }
    .target-label.shape-target {
      display: grid;
      place-items: center;
      min-height: 112px;
      padding: 16px 8px;
    }
    .shape-graphic { display: block; width: 64px; height: 64px; background: #154c4a; }
    .shape-graphic.circle { border-radius: 50%; }
    .shape-graphic.triangle { clip-path: polygon(50% 0, 100% 100%, 0 100%); }
    .shape-graphic.rectangle { width: 88px; height: 54px; border: 5px solid #154c4a; background: transparent; }
    .shape-graphic.star { clip-path: polygon(50% 0%, 63% 34%, 100% 38%, 72% 62%, 79% 100%, 50% 80%, 21% 100%, 28% 62%, 0% 38%, 37% 34%); }
    .shape-sequence { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 7px; }
    .shape-sequence .shape-graphic { width: 26px; height: 26px; }
    .shape-sequence .rectangle { width: 34px; height: 23px; border-width: 3px; }
    .shape-blank { width: 28px; height: 25px; border-bottom: 3px solid #154c4a; }
    .shape-operator { font-size: 1.5rem; font-weight: 700; }
    .card.shape-text { min-width: 54px; min-height: 54px; }
    .target-label.pattern-target { min-height: 72px; }
    .target-label.illustrated-target { display: grid; justify-items: center; gap: 8px; padding: 12px; text-align: center; }
    .target-illustration { font: 1.75rem/1.4 "Segoe UI Emoji", "Apple Color Emoji", sans-serif; white-space: pre-wrap; }
    .illustrated-prompt { font-size: 1rem; color: inherit; }
    :host(.kindergarten-math) .card:not(.shape-text),
    :host(.kindergarten-math) .target-label:not(.shape-text) { font-size: 1.3rem; }
    :host(.kindergarten-math) .bank .card { min-height: 56px; padding-inline: 14px; }
    :host(.kindergarten-math) .targets { grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); }
    :host(.kindergarten-math) .targets .target-label { min-height: 68px; text-align: center; }
    :host(.kindergarten-math) .targets .shape-target { min-height: 112px; }
    :host(.kindergarten-math) .shape-text { font-size: 2rem; line-height: 1.45; }
    :host(.kindergarten-math) .picture { min-width: 640px; }
    :host(.kindergarten-math) .picture-pin .target-label { width: 52px; height: 52px; min-height: 52px; }
    :host(.kindergarten-math) .bank {
      background: #fff8e4;
      border: 2px solid #f0cf7a;
      border-radius: 16px;
    }
    :host(.kindergarten-math) .bank h2 { color: var(--ink); }
    :host(.kindergarten-math) .target:not(.picture-pin) {
      background: #fff;
      border: 2px dashed #a3c0d7;
      border-radius: 16px;
    }
    :host(.kindergarten-math) .targets .target-label {
      background: #eaf5ff;
      border-color: #a3c0d7;
      border-radius: 11px;
      color: var(--ink);
    }
    :host(.kindergarten-math) .card {
      border: 2px solid #bfacd3;
      border-radius: 11px;
      background: #fbf5ff;
      color: var(--ink);
    }
    :host(.kindergarten-math) .card[aria-pressed=true] {
      background: #e0edff;
      border-color: #2854a0;
    }
    :host(.kindergarten-math) .card.incorrect {
      background: #fff1df;
      border-color: #a14b16;
    }
    :host(.kindergarten-math) .shape-graphic.circle { background: #1274a8; }
    :host(.kindergarten-math) .shape-graphic.triangle { background: #d75516; }
    :host(.kindergarten-math) .shape-graphic.square { background: #7744a7; }
    :host(.kindergarten-math) .shape-graphic.rectangle { border-color: #208065; }
    :host(.kindergarten-math) .shape-graphic.star { background: #b36c08; }
    :host(.kindergarten-math) .shape-blank {
      min-height: 32px;
      width: 34px;
      border: 2px dashed #5c819d;
      border-radius: 8px;
      background: white;
    }
    :host(.kindergarten-math) .picture-targets {
      background: #f1f8ff;
      border: 2px solid #b5ccdf;
      border-radius: 16px;
    }
  `],
})
export class AssignmentActivityPlayerComponent implements OnDestroy {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly activity = input.required<Activity>();
  readonly shapeNames: Partial<Record<string, string>> = {
    '●': 'circle', '▲': 'triangle', '■': 'square', '▭': 'rectangle', '★': 'star',
  };
  readonly primaryMath = computed(() => {
    const grade = this.activity().grade;
    return grade !== undefined && grade >= 0 && grade <= 5;
  });

  isShapeText(text: string): boolean {
    return /^[●▲■▭★+_\s]+$/.test(text) && /[●▲■▭★]/.test(text);
  }

  shapeTokens(text: string): string[] { return text.trim().split(/\s+/); }
  readonly resource = input('');
  private readonly localKey = computed(() => {
    const path = this.resource(), user = this.auth.user();
    return path && user ? 'sikai.activity-draft.' + user.id + path : '';
  });
  readonly closed = input(false);
  readonly readonlyMode = input(false);
  readonly display = input<Placement[] | null>(null);
  readonly reviewIncorrect = input<number[]>([]);
  readonly loading = signal(false);
  readonly sending = signal(false);
  readonly finished = signal(false);
  readonly alreadySubmitted = signal(false);
  readonly incorrect = signal<number[]>([]);
  readonly error = signal('');
  readonly saveStatus = signal('');
  readonly locked = computed(() => this.loading() || this.sending() || this.finished() || this.closed() || this.readonlyMode());
  private timer?: number;
  private saving?: Promise<boolean>;
  private revision = 0;
  private stopped = false;
  dirty = false;
  readonly selected = signal<number | null>(null);
  readonly announcement = signal('');
  private readonly placements = signal(new Map<number, number>());
  private readonly cardOrder = signal<ActivityTile[]>([]);
  readonly placedCount = computed(() => this.placements().size);
  readonly bank = computed(() => this.cardsAt(0));

  constructor() {
    effect(() => {
      const cards = [...this.activity().cards];
      for (let index = cards.length - 1; index > 0; index--) {
        const other = Math.floor(Math.random() * (index + 1));
        [cards[index], cards[other]] = [cards[other], cards[index]];
      }
      this.cardOrder.set(cards);
      const display = this.display();
      const path = this.resource();
      if (display) this.restore(display);
      else if (path) void this.load(path);
      else this.restore([]);
    });
  }

  cardsAt(targetId: number): ActivityTile[] {
    return this.cardOrder().filter(card => (this.placements().get(card.id) ?? 0) === targetId);
  }

  select(cardId: number): void {
    if (this.locked()) return;
    this.selected.set(this.selected() === cardId ? null : cardId);
    const card = this.cardOrder().find(item => item.id === cardId);
    this.announcement.set(this.selected() !== null ? `${card?.label} selected. Choose a target.` : 'Selection cleared.');
  }

  beginDrag(event: DragEvent, cardId: number): void {
    if (this.locked()) return;
    event.dataTransfer?.setData('text/plain', String(cardId));
    this.selected.set(cardId);
  }

  drop(event: DragEvent, targetId: number): void {
    event.preventDefault();
    const cardId = Number(event.dataTransfer?.getData('text/plain'));
    if (cardId === this.selected()) this.place(targetId);
  }

  place(targetId: number): void {
    if (this.locked()) return;
    const cardId = this.selected();
    const card = this.cardOrder().find(item => item.id === cardId);
    const target = this.activity().targets.find(item => item.id === targetId);
    if (!card || (targetId !== 0 && !target)) return;
    this.placements.update(current => {
      const next = new Map(current);
      if (targetId === 0) next.delete(card.id);
      else {
        if (this.activity().mode !== 'sort') {
          const existing = this.cardsAt(targetId)[0];
          if (existing) next.delete(existing.id);
        }
        next.set(card.id, targetId);
      }
      return next;
    });
    this.selected.set(null);
    this.announcement.set(target ? `${card.label} placed in ${target.label}.` : `${card.label} returned to the card bank.`);
    this.changed();
  }

  reset(): void {
    if (this.locked()) return;
    this.restore([]);
    this.changed();
  }

  private restore(placements: Placement[]): void {
    this.selected.set(null);
    this.placements.set(new Map(placements.map(item => [item.cardId, item.targetId])));
    this.announcement.set('');
  }

  private async load(path: string): Promise<void> {
    window.clearTimeout(this.timer);
    this.dirty = false;
    this.saveStatus.set('');
    this.loading.set(true);
    try {
      const state = await this.api.request<AttemptState>('GET', path);
      if (this.stopped || path !== this.resource()) return;
      this.revision = state.revision;
      this.restore(state.placements);
      this.finished.set(state.finished);
      this.alreadySubmitted.set(state.alreadySubmitted ?? false);
      if (state.revision) this.saveStatus.set('Progress saved');
      const saved = this.readBackup();
      if (saved && !state.finished && !this.closed() && saved.revision === state.revision) {
        this.restore(saved.placements);
        this.dirty = true;
        this.saveStatus.set('Saved on this device');
        void this.submit(false,false);
      } else if (state.finished) {
        this.backup(this.localKey());
      }
    } catch (error) { this.showError(error); }
    finally { if (path === this.resource()) this.loading.set(false); }
  }

  private changed(): void {
    this.incorrect.set([]);
    if (!this.resource()) return;
    this.dirty = true;
    const stored = this.backup(this.localKey());
    this.saveStatus.set(!navigator.onLine && stored ? 'Saved on this device' : 'Saving progress…');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.submit(false, false), 300);
  }

  async submit(check: boolean, finish: boolean): Promise<void> {
    if (!this.resource() || this.readonlyMode() || this.finished() || this.closed() || this.sending()) return;
    const manual = check || finish;
    if (!manual && !this.dirty) return;
    if (!navigator.onLine) {
      const stored = this.backup(this.localKey());
      this.saveStatus.set(stored ? 'Saved on this device' : 'Offline. Keep this activity open.');
      if (manual) this.error.set('Reconnect to check or finish this activity.');
      return;
    }
    if (finish && this.activity().graded && !this.alreadySubmitted() && !window.confirm('Submit this activity to your teacher?')) return;
    window.clearTimeout(this.timer);
    if (manual) this.sending.set(true);
    try {
      while (this.saving) if (!await this.saving) return;
      if (this.closed() || this.finished() || (!manual && (!this.dirty || this.sending()))) return;
      const request = this.persist(check, finish);
      this.saving = request;
      try { await request; }
      finally { if (this.saving === request) this.saving = undefined; }
    } finally {
      if (manual) this.sending.set(false);
    }
  }

  private async persist(check: boolean, finish: boolean): Promise<boolean> {
    this.error.set('');
    const path = this.resource(), key = this.localKey();
    try {
      const snapshot = this.placements();
      const placements = Array.from(snapshot, ([cardId, targetId]) => ({ cardId, targetId }));
      const result = await this.api.request<{ revision: number; finished: boolean; incorrect: number[] }>('PUT', path, {
        revision: this.revision, placements, check, finish,
      });
      if (path !== this.resource()) return false;
      this.revision = result.revision;
      this.finished.set(result.finished);
      this.dirty = this.placements() !== snapshot;
      this.backup(key);
      this.saveStatus.set(this.dirty ? 'Saving progress…' : 'Progress saved');
      if (check) {
        this.incorrect.set(result.incorrect);
        this.announcement.set(result.incorrect.length ? 'Try another target for the marked cards.' : 'All placed cards are correct.');
      }
      return true;
    } catch (error) {
      if (path === this.resource()) {
        if (this.dirty && this.backup(key)) this.saveStatus.set('Saved on this device. Waiting to sync.');
        this.showError(error);
      }
      return false;
    }
  }

  @HostListener('window:online')
  syncDraft(): void { if (this.dirty) void this.submit(false,false); }

  private backup(key: string): boolean {
    if (!key || this.readonlyMode()) return false;
    try {
      if (this.dirty && !this.finished()) {
        const placements = Array.from(this.placements(), ([cardId, targetId]) => ({cardId,targetId}));
        localStorage.setItem(key,JSON.stringify({revision:this.revision,placements}));
      } else {
        localStorage.removeItem(key);
      }
      return true;
    } catch { return false; }
  }

  private readBackup(): { revision: number; placements: Placement[] } | null {
    const key = this.localKey();
    if (!key) return null;
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? 'null');
      return value && Array.isArray(value.placements) ? value : null;
    } catch { return null; }
  }

  private showError(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : 'Unable to save activity progress.');
  }

  ngOnDestroy(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    if (this.dirty && !this.sending() && !this.closed()) void this.submit(false, false);
  }
}
