package com.sikai;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api")
public class OrderSupportController {
    private final Db db;
    private final CheckoutOrders orders;
    private final RefundWorkflow refunds;

    public OrderSupportController(Db db,CheckoutOrders orders,RefundWorkflow refunds) {
        this.db=db;
        this.orders=orders;
        this.refunds=refunds;
    }

    record Review(@NotNull Boolean approved) {}

    @PostMapping("/admin/orders/refunds/{id}/review")
    public Object review(@PathVariable String id,@Valid @RequestBody Review input,@AuthenticationPrincipal AuthService.User admin) {
        return refunds.review(id,input.approved(),admin);
    }

    @PostMapping("/admin/orders/refunds/{id}/reconcile")
    public Object reconcile(@PathVariable String id) {
        return refunds.reconcile(id);
    }

    record Request(@NotNull @Pattern(regexp="refund|cancellation") String kind,
                   @NotBlank @Size(max=1200) String message) {
        @Override public String toString() { return "OrderSupportRequest[kind="+kind+"]"; }
    }

    @PostMapping("/checkout/orders/{id}/support-requests")
    @Transactional
    public Object request(@PathVariable String id,@Valid @RequestBody Request input,@AuthenticationPrincipal AuthService.User user) {
        db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE",user.id());
        var order=db.one("SELECT status FROM checkout_order WHERE id=? AND user_id=? FOR UPDATE",id,user.id());
        var prior=db.list("SELECT id FROM order_support_request WHERE order_id=? AND kind=?",id,input.kind());
        if (!prior.isEmpty()) return prior.get(0);
        boolean paid=db.exists("SELECT id FROM checkout_payment WHERE order_id=? AND status='completed'",id);
        boolean allowed=input.kind().equals("refund") ? paid && "completed".equals(order.get("status")) :
            "pending".equals(order.get("status"));
        Db.require(allowed,CONFLICT,"This request is unavailable for the current order status");
        String requestId=Db.id();
        db.update("INSERT INTO order_support_request(id,order_id,kind,message,created_at) VALUES(?,?,?,?,?)",
            requestId,id,input.kind(),input.message().trim(),System.currentTimeMillis());
        return Map.of("id",requestId);
    }

    @GetMapping("/admin/orders")
    @Transactional(readOnly=true)
    public Object lookup(@RequestParam(required=false) String number,@RequestParam(defaultValue="0") int page) {
        if (number!=null) {
            String digits=number.trim().toUpperCase(Locale.ROOT).replaceFirst("^SK[- ]?","").replaceAll("[- ]","");
            Db.require(digits.matches("[0-9]{1,18}"),BAD_REQUEST,"Enter a valid Sikai order number");
            return orders.supportOrder(Long.parseLong(digits));
        }
        Db.require(page>=0 && page<=10000,BAD_REQUEST,"Invalid page");
        var rows=db.list("""
            SELECT r.id,r.kind,r.status,r.created_at AS "createdAt",o.order_number FROM order_support_request r
            JOIN checkout_order o ON o.id=r.order_id ORDER BY r.created_at DESC,r.id LIMIT 26 OFFSET ?
            """,page*25);
        for (var row : rows) row.put("orderNumber",CheckoutOrders.formatNumber(((Number)row.remove("order_number")).longValue()));
        return Map.of("requests",rows.stream().limit(25).toList(),"hasMore",rows.size()>25);
    }
}
