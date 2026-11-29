import { Component, input, output } from '@angular/core';

@Component({
  selector: 'app-checkout-payment-status',
  template: `
    <section role="status">
      <strong>Payment in progress</strong>
      <p>{{message() || 'Check your payment status or continue to your payment provider.'}}</p>
      <div>
        <button type="button" class="button outline" [disabled]="busy()" (click)="verify.emit()">Check payment status</button>
        <button type="button" class="button outline" [disabled]="busy()" (click)="resume.emit()">Continue payment</button>
      </div>
    </section>
  `,
  styles: `
    section { padding:20px; background:#f6f3fb; border-radius:12px; margin-bottom:22px; }
    p { color:var(--muted); margin:8px 0 0; font-size:.875rem; line-height:1.6; }
    div { display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; }
    button { font-size:.75rem; padding:10px 12px; }
    button:disabled { opacity:.55; cursor:not-allowed; }
  `,
})
export class CheckoutPaymentStatusComponent {
  readonly message = input('');
  readonly busy = input(false);
  readonly verify = output<void>();
  readonly resume = output<void>();
}
