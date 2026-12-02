import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { LanguageService } from '../core/language.service';

interface Preferences { courseUpdates: boolean }

@Component({
  standalone: true,
  imports: [FormsModule],
  template: `
    <section class="container section page-min account-page">
      <h1>{{ t('Account Settings') }}</h1>
      @if (error()) { <p class="error-note" role="alert">{{ t(error()) }}</p> }
      @if (notice()) { <p class="success-note" role="status">{{ t(notice()) }}</p> }
      <div class="account-sections">
        <form class="panel" #profile="ngForm" (ngSubmit)="saveProfile()">
          <h2>{{ t('Profile') }}</h2>
          <label>{{ t('Display name') }} <input name="displayName" [(ngModel)]="name" autocomplete="name" required minlength="2" maxlength="80" /></label>
          <label>{{ t('Sign-in email') }} <input type="email" [value]="auth.user()?.email ?? ''" readonly /></label>
          <button class="button primary" type="submit" [disabled]="!!busy() || profile.invalid || name.trim() === auth.user()?.name">{{ t('Save profile') }}</button>
        </form>
        <form class="panel" #passwordForm="ngForm" (ngSubmit)="savePassword()">
          <h2>{{ t('Change password') }}</h2>
          <label>{{ t('Current password') }} <input type="password" name="currentPassword" [(ngModel)]="currentPassword" autocomplete="current-password" required maxlength="128" /></label>
          <label>{{ t('New password') }} <input type="password" name="newPassword" [(ngModel)]="newPassword" autocomplete="new-password" required minlength="8" maxlength="128" /></label>
          <label>{{ t('Confirm new password') }} <input type="password" name="confirmation" [(ngModel)]="confirmation" autocomplete="new-password" required maxlength="128" /></label>
          @if (confirmation && confirmation !== newPassword) { <p class="field-error">{{ t('Passwords do not match.') }}</p> }
          <button class="button primary" type="submit" [disabled]="!!busy() || passwordForm.invalid || confirmation !== newPassword">{{ t('Update password') }}</button>
        </form>
        <section class="panel preferences">
          <h2>{{ t('Notification preferences') }}</h2>
          @if (courseUpdates() !== null) {
            <label class="checkbox">
              <input type="checkbox" [checked]="courseUpdates()" [disabled]="!!busy()" (change)="savePreferences($any($event.target).checked)" />
              {{ t('Course updates in the notification bell') }}
            </label>
          } @else if (preferencesFailed()) {
            <button class="button outline" type="button" [disabled]="!!busy()" (click)="loadPreferences()">{{ t('Retry') }}</button>
          } @else { <p role="status">{{ t('Loading preferences…') }}</p> }
        </section>
      </div>
    </section>
  `,
  styles: [`
    .account-page { max-width:960px; }
    .account-page h1 { margin-top:0; }
    .account-sections { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; align-items:start; }
    .panel { display:grid; justify-items:start; gap:13px; padding:clamp(14px,3vw,24px); }
    .panel h2 { margin:0; font-size:1.15rem; }
    .panel label { display:grid; gap:5px; width:100%; font-size:.9rem; font-weight:600; }
    .panel .checkbox { display:flex; align-items:center; gap:9px; }
    .checkbox input { width:auto; }
    input[readonly] { background:#f5f4f7; }
    .preferences { grid-column:1 / -1; }
    @media(max-width:660px) { .account-sections { grid-template-columns:1fr; } }
  `],
})
export class AccountSettingsComponent {
  readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly courseUpdates = signal<boolean | null>(null);
  readonly preferencesFailed = signal(false);
  name = this.auth.user()?.name ?? '';
  currentPassword = '';
  newPassword = '';
  confirmation = '';

  constructor() { void this.loadPreferences(); }

  t(label: string): string { return this.language.translate(label); }

  async loadPreferences(): Promise<void> {
    this.preferencesFailed.set(false);
    await this.run(async () => {
      const result = await this.api.request<Preferences>('GET','/auth/me/preferences');
      this.courseUpdates.set(result.courseUpdates);
    });
    if (this.courseUpdates() === null) this.preferencesFailed.set(true);
  }

  async saveProfile(): Promise<void> {
    await this.run(async () => {
      await this.auth.updateName(this.name.trim());
      this.name = this.auth.user()?.name ?? this.name;
    },'Profile saved.');
  }

  async savePassword(): Promise<void> {
    if (this.confirmation !== this.newPassword) return;
    await this.run(async () => {
      await this.api.request('PUT','/auth/me/password',{currentPassword:this.currentPassword,newPassword:this.newPassword});
      this.currentPassword = this.newPassword = this.confirmation = '';
    },'Password updated. Other devices were signed out.');
  }

  async savePreferences(courseUpdates: boolean): Promise<void> {
    const previous = this.courseUpdates();
    await this.run(async () => {
      this.courseUpdates.set(courseUpdates);
      try {
        await this.api.request<Preferences>('PUT','/auth/me/preferences',{courseUpdates});
      } catch (error) {
        this.courseUpdates.set(previous);
        throw error;
      }
    },'Preferences saved.');
  }

  private async run(action: () => Promise<void>, success = ''): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try { await action(); this.notice.set(success); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'Unable to save account settings.'); }
    finally { this.busy.set(false); }
  }
}
