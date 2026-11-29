import { CurrencyPipe } from '@angular/common';
import { Component, input } from '@angular/core';

@Component({
  selector: 'app-checkout-summary',
  imports: [CurrencyPipe],
  template: `
    <dl aria-label="Order totals">
      @if (subtotal() != null) { <div><dt>Catalog subtotal</dt><dd>{{subtotal() | currency:'USD'}}</dd></div> }
      @if (discount()) { <div><dt>Discount @if (coupon()) { ({{coupon()}}) }</dt><dd>−{{discount() | currency:'USD'}}</dd></div> }
      <div class="total"><dt>Total</dt><dd>{{total() | currency:currency():'code'}}</dd></div>
    </dl>
  `,
  styles: `
    dl { border-top:1px solid var(--line); padding-top:12px; margin:0 0 24px; }
    dl > div { display:flex; justify-content:space-between; gap:12px; padding:10px 0; }
    dd { margin:0; font-weight:700; }
    .total { font-size:1.3rem; font-weight:800; }
  `,
})
export class CheckoutSummaryComponent {
  readonly subtotal = input<number | null>(null);
  readonly discount = input(0);
  readonly coupon = input<string | null>(null);
  readonly total = input.required<number | null>();
  readonly currency = input('USD');
}
