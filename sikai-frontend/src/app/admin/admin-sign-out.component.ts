import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { LanguageService } from '../core/language.service';

@Component({
  selector: 'app-admin-sign-out',
  standalone: true,
  template: `
    <button class="button outline" type="button" [disabled]="signingOut()" (click)="signOut()">
      {{ language.translate('Log out') }}
    </button>
  `,
  styles: [`
    :host { display: inline-flex; }
    .button { padding: 8px 14px; white-space: nowrap; }
  `],
})
export class AdminSignOutComponent {
  readonly language = inject(LanguageService);
  readonly signingOut = signal(false);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  async signOut(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try {
      await this.auth.logout();
    } catch {
      // AuthService clears the local session even if revocation fails.
    }
    try {
      await this.router.navigateByUrl('/', {replaceUrl: true});
    } finally {
      this.signingOut.set(false);
    }
  }
}
