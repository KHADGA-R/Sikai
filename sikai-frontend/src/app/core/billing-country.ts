import { Injectable, signal } from '@angular/core';

// Keep these markets in sync with PaymentService.COUNTRY_CODES.
export const billingCountries = 'AE AT AU BD BE BH CA CH CY CZ DE DK ES FI FR GB GR HK HR IE IL IN IT JO JP KR KW LK MT MV MY NL NO NP NZ OM PL PT QA RO SA SE SG SK TH TW US ZA'.split(' ');
const storageKey = 'sikai.billing-country';

@Injectable({providedIn:'root'})
export class BillingCountryService {
  private readonly selection = signal(this.initialCountry());
  readonly current = this.selection.asReadonly();

  set(country: string): void {
    if (!billingCountries.includes(country)) return;
    this.selection.set(country);
    try { localStorage.setItem(storageKey,country); } catch { /* The current choice still applies. */ }
  }

  private initialCountry(): string {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved && billingCountries.includes(saved)) return saved;
    } catch { /* Use the default when browser storage is unavailable. */ }
    return 'US';
  }
}
