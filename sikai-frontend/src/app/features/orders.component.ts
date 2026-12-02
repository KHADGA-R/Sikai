import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { LanguageService } from '../core/language.service';
import { RedirectPayment, redirectToPayment } from '../core/payment-redirect';

interface OrderPayment {
  id: string; provider: string; status: string; amount: number; currency: string;
  billingCountry: string | null; paymentReference: string | null;
}
interface Order {
  id: string; createdAt: number; completedAt: number | null; status: string;
  subtotal: number; discountAmount: number; couponCode: string | null;
  amount: number; currency: string; payment: OrderPayment | null;
  items: { courseId: number; title: string; amount: number; enrolled: boolean }[];
}

@Component({
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe],
  templateUrl: './orders.component.html',
  styleUrl: './orders.component.css',
})
export class OrdersComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  readonly receiptId = inject(ActivatedRoute).snapshot.paramMap.get('orderId');
  readonly receipt = signal<Order | null>(null);
  readonly orders = signal<Order[]>([]);
  readonly loading = signal(false);
  readonly busy = signal('');
  readonly error = signal('');
  readonly notice = signal('');
  readonly hasMore = signal(false);
  private page = 0;

  constructor() { void this.load(); }

  async load(more = false): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      if (this.receiptId) {
        this.receipt.set(await this.api.request<Order>('GET', `/checkout/orders/${encodeURIComponent(this.receiptId)}/receipt`));
      } else {
        const page = more ? this.page + 1 : 0;
        const result = await this.api.request<{orders: Order[]; hasMore: boolean}>('GET', `/checkout/orders?page=${page}`);
        this.orders.set(more ? [...new Map([...this.orders(), ...result.orders].map(order => [order.id,order])).values()] : result.orders);
        this.page = page;
        this.hasMore.set(result.hasMore);
      }
    } catch (error) { this.showError(error); }
    finally { this.loading.set(false); }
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
      this.notice.set(result.status === 'completed' ? 'Payment verified. Your courses are ready.'
        : result.status === 'failed' ? 'This payment ended. Review checkout to try again.' : 'Payment is still in progress.');
    } catch (error) { this.showError(error); }
    finally { this.busy.set(''); }
  }

  inProgress(order: Order): boolean {
    return order.status !== 'completed' && (order.payment?.status === 'creating' || order.payment?.status === 'pending');
  }

  statusLabel(order: Order): string {
    if (order.status === 'completed') return this.paid(order) ? 'Paid' : 'Enrollment confirmed';
    if (this.inProgress(order)) return 'Payment in progress';
    return order.payment?.status === 'failed' ? 'Payment ended' : 'Checkout started';
  }

  paid(order: Order): boolean { return order.payment?.status === 'completed'; }

  providerLabel(provider: string): string {
    return ({esewa:'eSewa',khalti:'Khalti',paypal:'PayPal'} as Record<string,string>)[provider] ?? provider;
  }

  print(): void { window.print(); }

  private showError(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : 'Unable to load your orders.');
  }
}
