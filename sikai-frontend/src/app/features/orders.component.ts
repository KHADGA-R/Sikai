import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { LanguageService } from '../core/language.service';
import { RedirectPayment, redirectToPayment } from '../core/payment-redirect';
import { BrandLogoComponent } from '../shared/brand-logo.component';
import { LiveOrderSession } from '../core/live-classes';

type SupportKind = 'refund' | 'cancellation';

interface OrderPayment {
  id: string; provider: string; status: string; amount: number; currency: string;
  billingCountry: string | null; paymentReference: string | null;
}
interface Order {
  id: string; orderNumber: string; createdAt: number; completedAt: number | null; status: string;
  subtotal: number; discountAmount: number; couponCode: string | null;
  amount: number; currency: string; payment: OrderPayment | null;
  liveSession?: LiveOrderSession | null;
  items: { courseId: number; title: string; amount: number; enrolled: boolean }[];
  supportRequests: { kind: SupportKind; status: string; refundReference?: string | null; refundedAt?: number | null }[];
}

@Component({
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, FormsModule, NgTemplateOutlet, BrandLogoComponent],
  templateUrl: './orders.component.html',
  styleUrl: './orders.component.css',
})
export class OrdersComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute).snapshot;
  readonly receiptId = this.route.paramMap.get('orderId');
  readonly refundsOnly = this.route.data['refundsOnly'] === true;
  readonly receipt = signal<Order | null>(null);
  readonly orders = signal<Order[]>([]);
  readonly loading = signal(false);
  readonly busy = signal('');
  readonly error = signal('');
  readonly notice = signal('');
  readonly hasMore = signal(false);
  readonly total = signal(0);
  readonly attention = signal<Order[]>([]);
  readonly moreAttention = signal(false);
  readonly page = signal(0);
  readonly details = signal<Record<string, (OrderPayment & {createdAt: number})[]>>({});
  search = '';
  status = 'all';
  readonly copied = signal('');
  readonly supportOrder = signal('');
  supportMessage = '';

  constructor() { void this.load(); }

  async load(page = this.page()): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      if (this.receiptId) {
        this.receipt.set(await this.api.request<Order>('GET', `/checkout/orders/${encodeURIComponent(this.receiptId)}/receipt`));
      } else {
        const params = new URLSearchParams({page: String(page), paidOnly: String(this.refundsOnly), search: this.search, status: this.status});
        const path = '/checkout/orders';
        type History = {orders: Order[]; hasMore: boolean; total: number; attention: Order[]; moreAttention: boolean};
        let result = await this.api.request<History>('GET', `${path}?${params}`);
        if (!result.orders.length && page > 0) {
          page = Math.max(0, Math.ceil(result.total / 10) - 1);
          params.set('page', String(page));
          result = await this.api.request<History>('GET', `${path}?${params}`);
        }
        this.orders.set(result.orders);
        this.page.set(page);
        this.total.set(result.total);
        this.attention.set(result.attention);
        this.moreAttention.set(result.moreAttention);
        this.hasMore.set(result.hasMore);
      }
    } catch (error) { this.showError(error); }
    finally { this.loading.set(false); }
  }

  viewInProgress(): void {
    this.search = '';
    this.status = 'in-progress';
    void this.load(0);
  }

  async loadDetails(order: Order, event: Event): Promise<void> {
    if (!(event.target as HTMLDetailsElement).open) return;
    try {
      const result = await this.api.request<{paymentAttempts: (OrderPayment & {createdAt: number})[]}>('GET',
        `/checkout/orders/${encodeURIComponent(order.id)}/details`);
      this.details.update(current => ({...current, [order.id]: result.paymentAttempts}));
    } catch (error) { this.showError(error); }
  }

  async recover(order: Order, resume: boolean): Promise<void> {
    if (!this.inProgress(order) || !order.payment || this.busy()) return;
    this.busy.set(order.id);
    this.error.set('');
    this.notice.set('');
    try {
      const result = await this.api.request<RedirectPayment & {orderId: string}>('POST',
        `/checkout/payments/${encodeURIComponent(order.payment.id)}/${resume ? 'resume' : 'verify'}`);
      if (result.orderId !== order.id) throw new Error('This payment belongs to a different checkout.');
      if (resume && result.status === 'pending' && result.redirect) {
        redirectToPayment(result);
        return;
      }
      await this.load();
      this.notice.set(result.status === 'completed' ? order.liveSession ? 'Payment verified. Check the booking status below.' : 'Payment verified. Your courses are ready.'
        : result.status === 'failed' ? 'This payment ended. Review checkout to try again.' : 'Payment is still in progress.');
    } catch (error) { this.showError(error); }
    finally { this.busy.set(''); }
  }

  inProgress(order: Order): boolean {
    return order.status !== 'completed' && (order.payment?.status === 'creating' || order.payment?.status === 'pending');
  }

  statusLabel(order: Order, showRefund = false): string {
    if (showRefund && this.supportRequest(order,'refund')?.status === 'refunded') return 'Refunded';
    if (order.status === 'completed') return this.paid(order) ? 'Paid' : 'Enrollment confirmed';
    if (this.inProgress(order)) return 'Payment in progress';
    return order.payment?.status === 'failed' ? 'Payment ended' : 'Checkout started';
  }

  bookingLabel(session: LiveOrderSession): string {
    return ({confirmed:'Booking confirmed',cancelled:'Booking cancelled',pending:'Booking pending',
      needs_attention:'Payment received. Booking needs review.'})[session.bookingStatus];
  }

  paid(order: Order): boolean { return order.payment?.status === 'completed'; }

  paymentStatusLabel(status: string): string {
    return ({completed:'Paid',pending:'Payment in progress',creating:'Payment in progress',failed:'Payment ended'} as Record<string,string>)[status] ?? status;
  }

  providerLabel(provider: string): string {
    return ({esewa:'eSewa',khalti:'Khalti',paypal:'PayPal',stripe:'Credit or debit card'} as Record<string,string>)[provider] ?? provider;
  }

  async copyNumber(order: Order): Promise<void> {
    this.error.set('');
    try {
      await navigator.clipboard.writeText(order.orderNumber);
      this.copied.set(order.id);
    } catch {
      this.error.set('Clipboard unavailable. Select and copy the order number.');
    }
  }

  requestKind(order: Order): SupportKind | null {
    if (this.refundsOnly) return this.paid(order) ? 'refund' : null;
    return order.status === 'pending' ? 'cancellation' : null;
  }

  supportRequest(order: Order, kind: SupportKind) {
    return order.supportRequests?.find(request => request.kind === kind);
  }

  refundStatus(status: string): string {
    return ({requested:'Refund requested',processing:'Refund processing',declined:'Refund declined',
      needs_attention:'Refund needs review',refunded:'Refunded'} as Record<string,string>)[status] ?? 'Refund requested';
  }

  openSupport(order: Order): void {
    this.supportMessage = '';
    this.supportOrder.set(order.id);
  }

  async sendSupportRequest(order: Order): Promise<void> {
    const kind = this.requestKind(order);
    const message = this.supportMessage.trim();
    if (!kind || !message || this.busy()) return;
    this.busy.set(order.id);
    this.error.set('');
    this.notice.set('');
    try {
      await this.api.request('POST',`/checkout/orders/${encodeURIComponent(order.id)}/support-requests`,{kind,message});
      this.supportOrder.set('');
      const updated = {...order,supportRequests:[...(order.supportRequests ?? []),{kind,status:'requested'}]};
      this.receipt.update(current => current?.id === order.id ? updated : current);
      this.orders.update(rows => rows.map(row => row.id === order.id ? updated : row));
    } catch (error) { this.showError(error); }
    finally { this.busy.set(''); }
  }

  print(): void { window.print(); }

  private showError(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : 'Unable to load your orders.');
  }
}
