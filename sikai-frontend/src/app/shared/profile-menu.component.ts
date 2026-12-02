import { Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { User } from '../core/auth.service';
import { LanguageService } from '../core/language.service';

@Component({
  selector: 'app-profile-menu',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div #menu (document:click)="closeOutside(menu,$event.target)" (focusout)="closeOutside(menu,$event.relatedTarget)"
      (keydown.escape)="dismiss($event,trigger)">
      <button #trigger class="profile-trigger" type="button" [attr.aria-label]="language.translate('Profile menu')"
        [attr.aria-expanded]="open()" aria-controls="profile-links" (click)="open.set(!open())">
        <span class="profile-avatar" aria-hidden="true">{{user().name.slice(0,2).toUpperCase()}}</span>
        <span class="profile-name">{{user().name}}</span><span class="profile-chevron" aria-hidden="true"></span>
      </button>
      <div id="profile-links" class="profile-panel" [hidden]="!open()">
        @if (user().role === 'student') {
          <a routerLink="/my-assignments" (click)="open.set(false)">{{ language.translate('My Assignments') }}</a>
        }
        <a routerLink="/account" (click)="open.set(false)">{{ language.translate('Account Settings') }}</a>
        <a routerLink="/orders" (click)="open.set(false)">{{ language.translate('Orders & Payments') }}</a>
        <a routerLink="/orders/refunds" (click)="open.set(false)">{{ language.translate('Request a refund') }}</a>
        <button type="button" (click)="open.set(false); signOut.emit()">{{ language.translate('Log out') }}</button>
      </div>
    </div>
  `,
  styles: [`
    :host { position:relative; display:block; flex-shrink:0; }
    .profile-trigger { display:flex; align-items:center; gap:8px; border:1px solid #ddd8e6; padding:4px 9px 4px 5px; border-radius:999px;
      min-height:42px; background:#fff; color:var(--ink); font-weight:650; }
    .profile-trigger:hover, .profile-trigger[aria-expanded=true] { background:#f6f3fa; }
    .profile-avatar { display:grid; place-items:center; flex:none; width:30px; height:30px; border-radius:50%; background:#eee8f9; font-size:.73rem; }
    .profile-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:105px; font-size:.83rem; }
    .profile-chevron { width:7px; height:7px; margin:0 2px 3px 0; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); }
    .profile-panel { position:absolute; z-index:35; top:calc(100% + 8px); inset-inline-end:0;
      width:min(228px,calc(100vw - 32px)); padding:5px; border:1px solid #e1dae9; border-radius:12px; background:#fff; box-shadow:0 12px 30px #17203c23; }
    .profile-panel a, .profile-panel button { display:flex; align-items:center; width:100%; min-height:42px; padding:8px 10px;
      border:0; border-radius:7px; background:transparent; text-align:start; color:var(--ink); font-size:.88rem; font-weight:600; }
    .profile-panel a:hover, .profile-panel button:hover { background:#f3eff8; }
    .profile-panel button { border-top:1px solid #ede8f2; border-radius:0 0 7px 7px; }
    @media(max-width:740px) { .profile-name { display:none; } }
  `],
})
export class ProfileMenuComponent {
  readonly language = inject(LanguageService);
  readonly user = input.required<User>();
  readonly signOut = output<void>();
  readonly open = signal(false);

  closeOutside(menu: HTMLElement, target: EventTarget | null): void {
    if (this.open() && (!(target instanceof Node) || !menu.contains(target))) this.open.set(false);
  }

  dismiss(event: Event, trigger: HTMLButtonElement): void {
    if (!this.open()) return;
    event.stopPropagation();
    trigger.focus();
    this.open.set(false);
  }
}
