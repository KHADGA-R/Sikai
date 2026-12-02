import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';

interface SupportRequest { id: string; orderNumber: string; kind: string; createdAt: number }
interface SupportOrder {
  orderNumber: string; buyerEmail: string; status: string;
  payment: {status: string; provider: string; amount: number; currency: string; paymentReference: string | null} | null;
  items: {title: string; courseId: number}[];
  supportRequests: {kind: string; message: string; createdAt: number}[];
}

@Component({
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink],
  template: `
    <section class="container section support-page">
      <a class="back" routerLink="/admin">← Admin portal</a>
      <h1>Order support</h1>
      <form class="panel lookup" (submit)="$event.preventDefault(); find(orderNumber.value)">
        <label>Order number <input #orderNumber placeholder="SK-0000-1001" maxlength="30" required /></label>
        <button type="submit" class="button primary" [disabled]="busy()">Find order</button>
      </form>
      @if(error()) { <p class="error-note" role="alert">{{error()}}</p> }
      @if(result(); as order) {
        <article class="panel result">
          <h2>{{order.orderNumber}}</h2>
          <dl>
            <div><dt>Buyer email</dt><dd>{{order.buyerEmail}}</dd></div>
            <div><dt>Order status</dt><dd>{{order.status}}</dd></div>
            @if(order.payment; as payment) {
              <div><dt>Payment</dt><dd>{{payment.status}} · {{payment.provider}} · {{payment.currency}} {{payment.amount | currency:payment.currency:''}}</dd></div>
              @if(payment.paymentReference) { <div><dt>Payment reference</dt><dd>{{payment.paymentReference}}</dd></div> }
            }
          </dl>
          <ul>@for(item of order.items; track item.courseId) { <li>{{item.title}}</li> }</ul>
          @for(request of order.supportRequests; track request.kind) {
            <section class="message"><h3>{{label(request.kind)}}</h3><time>{{request.createdAt | date:'medium'}}</time><p>{{request.message}}</p></section>
          }
        </article>
      }
      <h2>Refund and cancellation requests</h2>
      @for(request of requests(); track request.id) {
        <article class="panel request">
          <div><strong>{{label(request.kind)}}</strong><small>{{request.createdAt | date:'medium'}}</small></div>
          <button class="button outline" type="button" [disabled]="busy()" (click)="orderNumber.value = request.orderNumber; find(request.orderNumber)">{{request.orderNumber}}</button>
        </article>
      } @empty { @if(!busy()){ <p>No requests found.</p> } }
      <div class="pages">
        @if(page()>0){ <button class="button outline" type="button" [disabled]="busy()" (click)="load(page()-1)">Previous page</button> }
        @if(hasMore()){ <button class="button outline" type="button" [disabled]="busy()" (click)="load(page()+1)">Next page</button> }
      </div>
    </section>
  `,
  styles: [`
    .support-page { max-width:850px; }
    .lookup { display:flex; flex-wrap:wrap; align-items:end; gap:12px; }
    label { display:grid; gap:6px; flex:1 1 230px; font-weight:650; }
    .result { margin-top:16px; }
    .result dl div { display:flex; flex-wrap:wrap; gap:8px; margin:6px 0; }
    dt { font-weight:600; }
    dd { margin:0; overflow-wrap:anywhere; }
    .message { padding:12px; border-radius:8px; background:#f6f4f9; margin:8px 0; }
    .message h3,.message p { margin:0 0 4px; }
    .message p { white-space:pre-wrap; overflow-wrap:anywhere; }
    .request { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:8px; padding:12px; }
    small { display:block; margin-top:4px; }
    .pages { display:flex; flex-wrap:wrap; gap:8px; }
  `],
})
export class OrderSupportComponent {
  private readonly api = inject(ApiService);
  readonly requests = signal<SupportRequest[]>([]);
  readonly result = signal<SupportOrder | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly page = signal(0);
  readonly hasMore = signal(false);

  constructor() { void this.load(0); }

  async load(page: number): Promise<void> {
    await this.run(async () => {
      const result = await this.api.request<{requests: SupportRequest[]; hasMore: boolean}>('GET',`/admin/orders?page=${page}`);
      this.requests.set(result.requests);
      this.hasMore.set(result.hasMore);
      this.page.set(page);
    });
  }

  async find(number: string): Promise<void> {
    if (!number.trim()) return;
    await this.run(async () => {
      this.result.set(null);
      this.result.set(await this.api.request<SupportOrder>('GET','/admin/orders?number=' + encodeURIComponent(number.trim())));
    });
  }

  label(kind: string): string { return kind === 'refund' ? 'Refund request' : 'Cancellation request'; }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try { await action(); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'Unable to load order support.'); }
    finally { this.busy.set(false); }
  }
}
