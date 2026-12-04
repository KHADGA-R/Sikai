import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { LanguageService } from '../core/language.service';
import { Course, currentCoursePrice } from '../core/models';

@Component({
  selector: 'app-course-price',
  standalone: true,
  imports: [CurrencyPipe, DatePipe],
  template: `
    @let item = course();
    @let payable = price(item);
    <span class="course-prices">
      <strong>@if(item.isFree){ {{language.translate('Free')}} } @else { USD&nbsp;{{payable | currency:'USD':''}} }</strong>
      @if(perStudent()){<span class="per-student">{{' ' + language.translate('per student')}}</span>}
      @if(payable < item.price){
        <del><span class="sr-only">{{language.translate('Regular price')}} </span>USD&nbsp;{{item.price | currency:'USD':''}}</del>
        @let discount = percentOff(item.price, payable);
        @if(discount > 0){<small>{{language.translate('{percent}% off', {percent:discount})}}</small>}
      }
    </span>
    @if(payable < item.price && endingSoon(item.offerEndsAt)){
      <small class="offer-expiry">{{language.translate('Offer ends {time}', {time:(item.offerEndsAt | date:'MMM d, h:mm a') ?? ''})}}</small>
    }
  `,
  styles: [`
    :host { display:block; }
    .course-prices { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 8px; }
    del { color:#444d60; font-size:.8em; }
    .per-student { font-size:.85em; font-weight:500; }
    .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
    .course-prices small { background:#e4f4ef; color:#00483e; border-radius:5px; padding:2px 5px; font-weight:700; }
    .offer-expiry { display:block; color:#713c10; margin-top:4px; }
  `],
})
export class CoursePriceComponent {
  readonly course = input.required<Pick<Course,'price' | 'isFree' | 'offerPrice' | 'offerEndsAt'>>();
  readonly perStudent = input(false);
  readonly language = inject(LanguageService);
  readonly price = currentCoursePrice;
  percentOff(regular: number, payable: number): number {
    return Math.min(99, Math.round((1 - payable / regular) * 100));
  }
  endingSoon(end: number | null | undefined): boolean {
    return end != null && end - Date.now() <= 48 * 60 * 60_000;
  }
}
