import { LanguageService } from '../core/language.service';
import { CurrencyPipe } from '@angular/common';
import { Component, input, inject } from '@angular/core';

@Component({
  selector: 'app-checkout-summary',
  imports: [CurrencyPipe],
  template: `
    <dl [attr.aria-label]="language.translate('Order totals')">
      @if (subtotal() != null) { <div><dt>{{ language.translate("Catalog subtotal") }}</dt><dd>{{subtotal() | currency:'USD'}}</dd></div> }
      @if (discount()) { <div><dt>{{ language.translate(discountLabel()) }} @if (coupon()) { ({{coupon()}}) }</dt><dd>−{{discount() | currency:'USD'}}</dd></div> }
      <div class="total"><dt>{{ language.translate("Total") }}</dt><dd>{{total() | currency:currency():'code'}}</dd></div>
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
  readonly language = inject(LanguageService);
  readonly subtotal = input<number | null>(null);
  readonly discount = input(0);
  readonly discountLabel = input('Discount');
  readonly coupon = input<string | null>(null);
  readonly total = input.required<number | null>();
  readonly currency = input('USD');
}
