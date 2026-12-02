import { Component, computed, inject, input, output } from '@angular/core';
import { billingCountries } from '../core/billing-country';
import { LanguageService } from '../core/language.service';

@Component({
  selector: 'app-billing-country', standalone: true,
  template: `
    <label>{{ language.translate('Billing country') }}
      <select #select [disabled]="disabled()" (change)="countryChange.emit(select.value)">
        @if (disabled() && !supportedCountry()) {
          <option [value]="country()" selected>{{ country() }}</option>
        }
        @for(option of countries(); track option.code) {
          <option [value]="option.code" [selected]="option.code === country()">{{option.name}}</option>
        }
      </select>
    </label>
  `,
  styles: [`
    :host { display:block; margin:12px 0; }
    label { display:grid; gap:6px; font-weight:650; }
    select { width:100%; max-width:320px; padding:9px 12px; border:1px solid #d8d2e2; border-radius:8px; background:#fff; color:var(--ink); font:inherit; }
  `],
})
export class BillingCountryComponent {
  readonly language = inject(LanguageService);
  readonly country = input.required<string>();
  readonly disabled = input(false);
  readonly countryChange = output<string>();
  readonly supportedCountry = computed(() => billingCountries.includes(this.country()));
  readonly countries = computed(() => {
    const locale = this.language.locale();
    const display = new Intl.DisplayNames([locale], {type:'region'});
    return billingCountries.map(code => ({code,name:display.of(code) ?? code}))
      .sort((a,b) => a.name.localeCompare(b.name,locale));
  });
}
