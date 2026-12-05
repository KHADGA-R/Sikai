import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { LiveOrderSession } from '../core/live-classes';
import { AdminSignOutComponent } from './admin-sign-out.component';

interface SupportRequest { id: string; orderNumber: string; kind: string; status: string; createdAt: number }
interface RequestDetails extends Omit<SupportRequest,'orderNumber'> {
  message: string; refundReference: string | null; refundedAt: number | null;
}
interface SupportOrder {
  orderNumber: string; buyerEmail: string; status: string;
  liveSession?: LiveOrderSession | null;
  payment: {status: string; provider: string; amount: number; currency: string; paymentReference: string | null} | null;
  items: {title: string; courseId: number}[];
  supportRequests: RequestDetails[];
}

@Component({
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink, AdminSignOutComponent],
  template: `
    <section class="container section support-page">
      <div class="section-heading"><a class="back" routerLink="/admin">← Admin portal</a><app-admin-sign-out /></div>
      <h1>Order support</h1>
      <form class="panel lookup" (submit)="$event.preventDefault(); find(orderNumber.value)">
        <label>Order number <input #orderNumber placeholder="SK-0000-1001" maxlength="30" required /></label>
        <button type="submit" class="button primary" [disabled]="busy()">Find order</button>
      </form>
      @if(error()) { <p class="error-note" role="alert">{{error()}}</p> }
      @if(notice()) { <p class="success-note" role="status">{{notice()}}</p> }
      @if(result(); as order) {
        <article class="panel result">
          <h2>{{order.orderNumber}}</h2>
          <dl>
            <div><dt>Buyer email</dt><dd>{{order.buyerEmail}}</dd></div>
            <div><dt>Order status</dt><dd>{{order.status}}</dd></div>
            @if(order.liveSession; as session) {
              <div><dt>Live session</dt><dd>{{session.title}} · {{session.start | date:'medium'}}</dd></div>
              <div><dt>Booking status</dt><dd>{{statusLabel(session.bookingStatus)}}</dd></div>
            }
            @if(order.payment; as payment) {
              <div><dt>Payment</dt><dd>{{payment.status}} · {{payment.provider}} · {{payment.currency}} {{payment.amount | currency:payment.currency:''}}</dd></div>
              @if(payment.paymentReference) { <div><dt>Payment reference</dt><dd>{{payment.paymentReference}}</dd></div> }
            }
          </dl>
          <ul>@for(item of order.items; track item.courseId) { <li>{{item.title}}</li> }</ul>
          @for(request of order.supportRequests; track request.kind) {
            <section class="message">
              <h3>{{label(request.kind)}} · {{statusLabel(request.status)}}</h3>
              <time>{{request.createdAt | date:'medium'}}</time><p>{{request.message}}</p>
              @if(request.kind === 'refund') {
                @if(request.refundReference) {
                  <p>Provider confirmation reference {{request.refundReference}} · {{request.refundedAt | date:'medium'}}</p>
                } @else if(request.status === 'requested') {
                  <div class="pages">
                    <button class="button primary" type="button" [disabled]="busy()" (click)="review(order,request,true)">Approve refund</button>
                    <button class="button outline" type="button" [disabled]="busy()" (click)="review(order,request,false)">Decline</button>
                  </div>
                } @else if(request.status === 'processing' || request.status === 'needs_attention') {
                  @if(canCheckEsewa(order)) {
                    <p>Use the original transaction in the eSewa merchant dashboard to issue the full refund. Then check its status here.</p>
                    <div class="pages">
                      <a class="button outline" href="https://merchant.esewa.com.np/home" target="_blank" rel="noopener">Open eSewa merchant dashboard</a>
                      <button class="button primary" type="button" [disabled]="busy()" (click)="reconcile(order,request)">Check eSewa refund status</button>
                    </div>
                  } @else if(order.payment?.provider === 'stripe') {
                    <p>Issue the full refund from the original payment in Stripe, then check its status here.</p>
                    <div class="pages">
                      <a class="button outline" href="https://dashboard.stripe.com/payments" target="_blank" rel="noopener">Open Stripe Dashboard</a>
                      <button class="button primary" type="button" [disabled]="busy()" (click)="reconcile(order,request)">Check Stripe refund status</button>
                    </div>
                  } @else {
                    <p>Review this order with the original payment provider.</p>
                  }
                }
              }
            </section>
          }
        </article>
      }
      <h2>Refund and cancellation requests</h2>
      @for(request of requests(); track request.id) {
        <article class="panel request">
          <div><strong>{{label(request.kind)}} · {{statusLabel(request.status)}}</strong><small>{{request.createdAt | date:'medium'}}</small></div>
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
  readonly notice = signal('');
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

  statusLabel(status: string): string {
    return ({requested:'Requested',processing:'Processing',declined:'Declined',needs_attention:'Needs attention',refunded:'Refunded'} as Record<string,string>)[status] ?? status;
  }

  canCheckEsewa(order: SupportOrder): boolean {
    return order.payment?.provider === 'esewa' && order.payment.currency === 'NPR' && order.items.length === 1;
  }

  async review(order: SupportOrder, request: RequestDetails, approved: boolean): Promise<void> {
    if (!window.confirm(approved ? 'Approve this refund request?' : 'Decline this refund request?')) return;
    await this.update(order,request,'review',{approved});
  }

  async reconcile(order: SupportOrder, request: RequestDetails): Promise<void> {
    await this.update(order,request,'reconcile');
  }

  private async update(order: SupportOrder, request: RequestDetails, action: string, body?: object): Promise<void> {
    await this.run(async () => {
      const {status} = await this.api.request<{status: string}>('POST',`/admin/orders/refunds/${encodeURIComponent(request.id)}/${action}`,body);
      this.requests.update(rows => rows.map(row => row.id === request.id ? {...row,status} : row));
      this.result.set(await this.api.request<SupportOrder>('GET','/admin/orders?number=' + encodeURIComponent(order.orderNumber)));
      this.notice.set(action === 'reconcile' && status === 'processing' ? 'eSewa still shows the original charge as paid.' : this.statusLabel(status));
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try { await action(); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'Unable to load order support.'); }
    finally { this.busy.set(false); }
  }
}
